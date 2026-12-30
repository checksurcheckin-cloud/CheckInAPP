import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { FixedWindowLimiter, retryMessage } from './rate-limiter';

interface RateLimitOptions {
  // Nom du compteur : les routes qui partagent un nom partagent la limite.
  name: string;
  limit: number;
  windowMs: number;
  // Compté par adresse IP (défaut), ou par entreprise — la route doit alors
  // être protégée par JwtAuthGuard au niveau du contrôleur (exécuté avant).
  per?: 'ip' | 'company';
}

const RATE_LIMIT_KEY = 'rate-limit';
const MINUTE = 60_000;

// Limites par adresse IP sur les routes publiques (pas encore de compte
// connecté pour limiter autrement). Assez larges pour un magasin dont tous
// les employés se connectent depuis le même wifi.
export const RATE_LIMITS = {
  login: { name: 'login', limit: 50, windowMs: 15 * MINUTE },
  register: { name: 'register', limit: 5, windowMs: 60 * MINUTE },
  forgotPassword: { name: 'forgot-password', limit: 10, windowMs: 15 * MINUTE },
  setPassword: { name: 'set-password', limit: 30, windowMs: 15 * MINUTE },
  platformLogin: { name: 'platform-login', limit: 10, windowMs: 15 * MINUTE },
  deviceAuth: { name: 'device-auth', limit: 60, windowMs: 15 * MINUTE },
  // Chaque analyse est un appel payant à l'IA.
  payCodesAi: { name: 'pay-codes-ai', limit: 20, windowMs: 60 * MINUTE, per: 'company' },
} satisfies Record<string, RateLimitOptions>;

// Limite large par compte connecté, toutes routes confondues : invisible en
// usage normal, elle arrête une app qui boucle ou un compte détourné. Les
// tablettes n'en ont pas : un pointage ne doit jamais être refusé pour ça.
export const ACCOUNT_LIMIT: RateLimitOptions = { name: 'account', limit: 600, windowMs: MINUTE };

// Appelé par JwtStrategy une fois la signature du jeton vérifiée, avant toute
// lecture en base : une requête refusée ne coûte presque rien.
export function ensureAccountWithinLimit(userId: string) {
  const result = limiterFor(ACCOUNT_LIMIT).hit(userId);
  if (!result.allowed) {
    throw new HttpException(
      'Trop de requêtes en peu de temps. Réessayez dans une minute.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);

const limiters = new Map<string, FixedWindowLimiter>();
function limiterFor(options: RateLimitOptions) {
  let limiter = limiters.get(options.name);
  if (!limiter) {
    limiter = new FixedWindowLimiter(options.limit, options.windowMs);
    limiters.set(options.name, limiter);
  }
  return limiter;
}

// Pour les tests : repart de compteurs vides.
export function resetRateLimits() {
  limiters.clear();
}

// `req.ip` est la vraie adresse du client grâce à `trust proxy` (main.ts) :
// derrière le proxy de Railway, sans ce réglage, toutes les requêtes
// sembleraient venir de la même adresse.
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.get<RateLimitOptions | undefined>(RATE_LIMIT_KEY, context.getHandler());
    if (!options) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: { companyId?: string } }>();
    const key = options.per === 'company' ? req.user?.companyId : req.ip;
    const result = limiterFor(options).hit(key ?? 'unknown');
    if (result.allowed) return true;
    http.getResponse<Response>().setHeader('Retry-After', String(result.retryAfterSeconds));
    throw new HttpException(retryMessage(result.retryAfterSeconds), HttpStatus.TOO_MANY_REQUESTS);
  }
}
