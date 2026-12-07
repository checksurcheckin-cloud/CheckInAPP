import { ConflictException, ForbiddenException, HttpException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

describe('AuthService.login', () => {
  let prisma: { user: { findUnique: jest.Mock } };
  let service: AuthService;
  const jwt = { sign: jest.fn().mockReturnValue('token') };

  beforeAll(() => {
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
  });

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'u1',
          companyId: 'c1',
          role: 'employee',
          status: 'active',
          email: 'lea@example.be',
          passwordHash: await bcrypt.hash('bonmotdepasse', 4),
        }),
      },
    };
    service = new AuthService(prisma as never, jwt as never);
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    await expect(service.login({ email: 'lea@example.be', password: 'faux' })).rejects.toThrow(
      new UnauthorizedException('Email ou mot de passe incorrect'),
    );
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.login({ email: 'nobody@example.be', password: 'faux' })).rejects.toThrow(
      new UnauthorizedException('Email ou mot de passe incorrect'),
    );
  });

  it('locks the account after 10 wrong passwords, even with the right one', async () => {
    for (let i = 0; i < 10; i++) {
      await expect(service.login({ email: 'lea@example.be', password: 'faux' })).rejects.toThrow(UnauthorizedException);
    }
    prisma.user.findUnique.mockClear();
    const locked = service.login({ email: 'lea@example.be', password: 'bonmotdepasse' });
    await expect(locked).rejects.toThrow(HttpException);
    await expect(locked).rejects.toMatchObject({ status: 429 });
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('signs in with the right password and clears earlier failures', async () => {
    for (let i = 0; i < 9; i++) {
      await expect(service.login({ email: 'lea@example.be', password: 'faux' })).rejects.toThrow(UnauthorizedException);
    }
    await expect(service.login({ email: 'lea@example.be', password: 'bonmotdepasse' })).resolves.toHaveProperty('accessToken');
    await expect(service.login({ email: 'lea@example.be', password: 'faux' })).rejects.toThrow(UnauthorizedException);
    await expect(service.login({ email: 'lea@example.be', password: 'bonmotdepasse' })).resolves.toHaveProperty('accessToken');
  });
});

describe('AuthService.refresh', () => {
  beforeAll(() => {
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
  });

  it('refuses a refresh token issued before a password change', async () => {
    const issuedAt = 1_800_000_000;
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'u1',
          companyId: 'c1',
          role: 'employee',
          status: 'active',
          sessionsRevokedAt: new Date((issuedAt + 60) * 1000),
        }),
      },
    };
    const jwt = { verify: jest.fn().mockReturnValue({ sub: 'u1', companyId: 'c1', role: 'employee', iat: issuedAt }), sign: jest.fn() };
    const service = new AuthService(prisma as never, jwt as never);

    await expect(service.refresh('old-refresh-token')).rejects.toThrow(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });
});

describe('AuthService.register', () => {
  const dto = { companyName: 'Café Neuf', email: 'lea@cafeneuf.be', password: 'motdepasse', firstName: 'Léa', lastName: 'Dupont' };

  afterEach(() => {
    delete process.env.REGISTRATION_ENABLED;
  });

  it('is closed by default: no company, no account, no token', async () => {
    const prisma = { user: { findUnique: jest.fn() }, $transaction: jest.fn() };
    const jwt = { sign: jest.fn() };
    const service = new AuthService(prisma as never, jwt as never);

    await expect(service.register(dto)).rejects.toThrow(ForbiddenException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('only opens with REGISTRATION_ENABLED=true', async () => {
    process.env.REGISTRATION_ENABLED = 'true';
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue({ id: 'taken' }) }, $transaction: jest.fn() };
    const service = new AuthService(prisma as never, { sign: jest.fn() } as never);

    // Ouvert : on va jusqu'à la vérification de l'email.
    await expect(service.register(dto)).rejects.toThrow(ConflictException);
    expect(prisma.user.findUnique).toHaveBeenCalled();
  });
});
