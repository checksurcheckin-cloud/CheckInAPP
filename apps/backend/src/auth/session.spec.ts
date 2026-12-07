import { issuedBeforeRevocation, loadActiveSession } from './session';

describe('issuedBeforeRevocation', () => {
  const revokedAt = new Date('2026-12-08T10:00:00.500Z');
  const seconds = Math.floor(revokedAt.getTime() / 1000);

  it('keeps every token when sessions were never revoked', () => {
    expect(issuedBeforeRevocation(123, null)).toBe(false);
  });

  it('refuses a token issued before the revocation', () => {
    expect(issuedBeforeRevocation(seconds - 1, revokedAt)).toBe(true);
  });

  it('keeps a token issued after it (new login with the new password)', () => {
    expect(issuedBeforeRevocation(seconds, revokedAt)).toBe(false);
    expect(issuedBeforeRevocation(seconds + 60, revokedAt)).toBe(false);
  });
});

describe('loadActiveSession', () => {
  const user = { id: 'u1', companyId: 'c1', role: 'manager', status: 'active', sessionsRevokedAt: null };
  const payload = { sub: 'u1', companyId: 'c1', role: 'admin', iat: 1_800_000_000 };
  const prismaWith = (row: unknown) => ({ user: { findUnique: jest.fn().mockResolvedValue(row) } }) as never;

  it('takes the role from the database, not from the token', async () => {
    await expect(loadActiveSession(prismaWith(user), payload)).resolves.toEqual({ userId: 'u1', companyId: 'c1', role: 'manager' });
  });

  it('refuses a disabled or deleted account at once', async () => {
    await expect(loadActiveSession(prismaWith({ ...user, status: 'disabled' }), payload)).resolves.toBeNull();
    await expect(loadActiveSession(prismaWith(null), payload)).resolves.toBeNull();
  });

  it('refuses a token whose company does not match the account', async () => {
    await expect(loadActiveSession(prismaWith(user), { ...payload, companyId: 'other' })).resolves.toBeNull();
  });

  it('refuses a token issued before the sessions were revoked', async () => {
    const revoked = { ...user, sessionsRevokedAt: new Date((payload.iat + 10) * 1000) };
    await expect(loadActiveSession(prismaWith(revoked), payload)).resolves.toBeNull();
  });
});
