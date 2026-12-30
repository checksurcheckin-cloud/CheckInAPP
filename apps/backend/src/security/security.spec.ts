import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FixedWindowLimiter } from './rate-limiter';
import { ACCOUNT_LIMIT, RATE_LIMITS, RateLimitGuard, ensureAccountWithinLimit, resetRateLimits } from './rate-limit.guard';
import { isAllowedOrigin } from './cors';
import { LoginAttempts } from './login-attempts';
import { assertJwtSecrets, jwtSecretProblems } from './jwt-secrets';

describe('FixedWindowLimiter', () => {
  it('allows up to the limit, then refuses until the window ends', () => {
    const limiter = new FixedWindowLimiter(3, 60_000);
    const t0 = 1_000_000;
    expect([1, 2, 3].map(() => limiter.hit('ip', t0).allowed)).toEqual([true, true, true]);
    const refused = limiter.hit('ip', t0 + 1000);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBe(59);
    expect(limiter.hit('other-ip', t0).allowed).toBe(true);
    expect(limiter.hit('ip', t0 + 60_001).allowed).toBe(true);
  });
});

describe('RateLimitGuard', () => {
  const context = (ip: string, handler: () => void, setHeader = jest.fn()) =>
    ({
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => ({ ip }), getResponse: () => ({ setHeader }) }),
    }) as unknown as ExecutionContext;

  beforeEach(() => resetRateLimits());

  it('limits each IP separately and answers 429 with Retry-After', () => {
    const reflector = { get: () => RATE_LIMITS.register } as unknown as Reflector;
    const guard = new RateLimitGuard(reflector);
    const handler = () => {};
    for (let i = 0; i < RATE_LIMITS.register.limit; i++) expect(guard.canActivate(context('1.1.1.1', handler))).toBe(true);
    const setHeader = jest.fn();
    expect(() => guard.canActivate(context('1.1.1.1', handler, setHeader))).toThrow(HttpException);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
    expect(guard.canActivate(context('2.2.2.2', handler))).toBe(true);
  });

  it('counts the AI analysis per company, not per IP', () => {
    const guard = new RateLimitGuard({ get: () => RATE_LIMITS.payCodesAi } as unknown as Reflector);
    const from = (companyId: string, ip: string) =>
      ({
        getHandler: () => () => {},
        switchToHttp: () => ({
          getRequest: () => ({ ip, user: { companyId } }),
          getResponse: () => ({ setHeader: jest.fn() }),
        }),
      }) as unknown as ExecutionContext;
    for (let i = 0; i < RATE_LIMITS.payCodesAi.limit; i++) guard.canActivate(from('company-a', `1.1.1.${i}`));
    expect(() => guard.canActivate(from('company-a', '9.9.9.9'))).toThrow(HttpException);
    expect(guard.canActivate(from('company-b', '9.9.9.9'))).toBe(true);
  });

  it('limits a signed-in account without affecting the others', () => {
    for (let i = 0; i < ACCOUNT_LIMIT.limit; i++) ensureAccountWithinLimit('user-1');
    expect(() => ensureAccountWithinLimit('user-1')).toThrow(HttpException);
    expect(() => ensureAccountWithinLimit('user-2')).not.toThrow();
  });

  it('lets routes without a limit through', () => {
    const guard = new RateLimitGuard({ get: () => undefined } as unknown as Reflector);
    expect(guard.canActivate(context('1.1.1.1', () => {}))).toBe(true);
  });
});

describe('isAllowedOrigin', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('allows apps without an Origin header (mobile, tablet)', () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
  });

  it('allows the configured web domains only', () => {
    process.env.CORS_ORIGINS = 'https://manager.checkin.be, https://console.checkin.be/';
    expect(isAllowedOrigin('https://manager.checkin.be')).toBe(true);
    expect(isAllowedOrigin('https://console.checkin.be')).toBe(true);
    expect(isAllowedOrigin('https://evil.example.com')).toBe(false);
    expect(isAllowedOrigin('https://manager.checkin.be.evil.com')).toBe(false);
  });

  it('allows localhost unless switched off', () => {
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:5174')).toBe(true);
    expect(isAllowedOrigin('http://localhost.evil.com')).toBe(false);
    process.env.CORS_ALLOW_LOCALHOST = 'false';
    expect(isAllowedOrigin('http://localhost:5173')).toBe(false);
  });
});

describe('LoginAttempts', () => {
  it('locks an account after 10 failures, whatever the case of the email', () => {
    const attempts = new LoginAttempts();
    for (let i = 0; i < 10; i++) {
      attempts.ensureNotLocked('lea@example.be');
      attempts.recordFailure(i % 2 ? 'LEA@example.be' : 'lea@example.be');
    }
    expect(() => attempts.ensureNotLocked('Lea@Example.be')).toThrow(HttpException);
    expect(() => attempts.ensureNotLocked('other@example.be')).not.toThrow();
  });

  it('forgets failures after a successful login', () => {
    const attempts = new LoginAttempts();
    for (let i = 0; i < 9; i++) attempts.recordFailure('lea@example.be');
    attempts.recordSuccess('lea@example.be');
    attempts.recordFailure('lea@example.be');
    expect(() => attempts.ensureNotLocked('lea@example.be')).not.toThrow();
  });
});

describe('jwtSecretProblems', () => {
  const ok = { JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'r', JWT_DEVICE_SECRET: 'd' };

  it('accepts three distinct secrets', () => {
    expect(jwtSecretProblems(ok)).toEqual([]);
  });

  it('refuses a missing refresh secret (it would fall back to the access secret)', () => {
    expect(jwtSecretProblems({ ...ok, JWT_REFRESH_SECRET: undefined })).toEqual(['JWT_REFRESH_SECRET manquant']);
  });

  it('refuses a refresh secret equal to the access secret', () => {
    expect(jwtSecretProblems({ ...ok, JWT_REFRESH_SECRET: 'a' })).toEqual(['JWT_ACCESS_SECRET et JWT_REFRESH_SECRET identiques']);
    expect(() => assertJwtSecrets({ ...ok, JWT_REFRESH_SECRET: 'a' })).toThrow(/identiques/);
  });
});
