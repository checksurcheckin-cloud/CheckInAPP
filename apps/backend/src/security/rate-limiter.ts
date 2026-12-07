// Compteurs en mémoire du processus, par fenêtre fixe — même choix que le
// blocage du PIN (UsersService) : suffisant avec une seule instance du
// backend, à remplacer par un stockage partagé (Redis) avec plusieurs.
export interface LimitResult {
  allowed: boolean;
  // Secondes avant de pouvoir réessayer (si refusé).
  retryAfterSeconds: number;
}

export class FixedWindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  // Compte un passage et dit s'il est encore permis.
  hit(key: string, now = Date.now()): LimitResult {
    this.sweep(now);
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    entry.count += 1;
    if (entry.count > this.limit) {
      return { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  // Déjà au-delà de la limite, sans compter un passage de plus.
  isBlocked(key: string, now = Date.now()): LimitResult {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now || entry.count < this.limit) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  // Les fenêtres expirées sont purgées au plus une fois par minute, pour que
  // la mémoire ne grossisse pas avec chaque adresse IP vue.
  private sweep(now: number) {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
  }
}

export function retryMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Trop de tentatives. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.`;
}
