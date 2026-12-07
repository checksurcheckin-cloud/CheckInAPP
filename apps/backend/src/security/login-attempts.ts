import { HttpException, HttpStatus } from '@nestjs/common';
import { FixedWindowLimiter, retryMessage } from './rate-limiter';

// Échecs de connexion par compte (adresse email), toutes adresses IP
// confondues : 10 mots de passe faux en 15 minutes bloquent ce compte 15
// minutes. Complète la limite par IP (RateLimitGuard), qui ne suffit pas
// contre des essais répartis sur plusieurs adresses.
const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60_000;

export class LoginAttempts {
  private readonly failures = new FixedWindowLimiter(MAX_FAILURES, WINDOW_MS);

  private key(email: string) {
    return email.trim().toLowerCase();
  }

  // À appeler AVANT de vérifier le mot de passe (un compte bloqué ne coûte
  // même plus un calcul bcrypt).
  ensureNotLocked(email: string) {
    const state = this.failures.isBlocked(this.key(email));
    if (!state.allowed) {
      throw new HttpException(retryMessage(state.retryAfterSeconds), HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  recordFailure(email: string) {
    this.failures.hit(this.key(email));
  }

  recordSuccess(email: string) {
    this.failures.reset(this.key(email));
  }
}
