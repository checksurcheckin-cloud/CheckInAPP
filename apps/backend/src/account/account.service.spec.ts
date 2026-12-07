import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AccountService, hashToken } from './account.service';

describe('AccountService', () => {
  let prisma: any;
  let mail: { send: jest.Mock };
  let realtime: { disconnectUser: jest.Mock };
  let service: AccountService;
  let tx: any;

  const invitedUser = {
    id: 'u1',
    companyId: 'c1',
    email: 'lea@example.be',
    firstName: 'Léa',
    status: 'invited',
    company: { name: 'Café Central' },
  };

  beforeEach(() => {
    tx = {
      accountToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), deleteMany: jest.fn() },
      user: { update: jest.fn() },
    };
    prisma = {
      user: { findFirst: jest.fn() },
      accountToken: {
        deleteMany: jest.fn().mockReturnValue('delete-op'),
        create: jest.fn().mockReturnValue('create-op'),
        findFirst: jest.fn(),
      },
      $transaction: jest.fn((arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : arg)),
    };
    mail = { send: jest.fn().mockResolvedValue(true) };
    realtime = { disconnectUser: jest.fn() };
    service = new AccountService(prisma, mail as never, realtime as never);
  });

  describe('sendInvitation', () => {
    it('scopes the user lookup by company and stores only the token hash', async () => {
      prisma.user.findFirst.mockResolvedValue(invitedUser);
      await expect(service.sendInvitation('c1', 'u1')).resolves.toEqual({ emailSent: true });

      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'u1', companyId: 'c1' });
      const created = prisma.accountToken.create.mock.calls[0][0].data;
      expect(created.type).toBe('invitation');
      const sent = mail.send.mock.calls[0][0];
      const rawToken = decodeURIComponent(/token=([^\s"&]+)/.exec(sent.text)![1]);
      expect(created.tokenHash).toBe(hashToken(rawToken));
      expect(created.tokenHash).not.toBe(rawToken);
    });

    it('replaces previous unused invitation links', async () => {
      prisma.user.findFirst.mockResolvedValue(invitedUser);
      await service.sendInvitation('c1', 'u1');
      expect(prisma.accountToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', type: 'invitation', usedAt: null } });
    });

    it('refuses a user from another company', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.sendInvitation('c2', 'u1')).rejects.toThrow(NotFoundException);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('refuses an account that is already active', async () => {
      prisma.user.findFirst.mockResolvedValue({ ...invitedUser, status: 'active' });
      await expect(service.sendInvitation('c1', 'u1')).rejects.toThrow(ConflictException);
    });
  });

  describe('getInvitationLink', () => {
    it('returns a fresh link without sending any email', async () => {
      prisma.user.findFirst.mockResolvedValue(invitedUser);
      const { link } = await service.getInvitationLink('c1', 'u1');
      expect(link).toContain('/auth/set-password?token=');
      expect(mail.send).not.toHaveBeenCalled();
      const rawToken = decodeURIComponent(link.split('token=')[1]);
      expect(prisma.accountToken.create.mock.calls[0][0].data.tokenHash).toBe(hashToken(rawToken));
    });

    it('is scoped by company', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.getInvitationLink('c2', 'u1')).rejects.toThrow(NotFoundException);
      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ id: 'u1', companyId: 'c2' });
    });
  });

  describe('requestPasswordReset', () => {
    it('says nothing when the address is unknown', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.requestPasswordReset('nobody@example.be')).resolves.toBeUndefined();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('sends a one-hour reset link to an active account', async () => {
      prisma.user.findFirst.mockResolvedValue({ ...invitedUser, status: 'active' });
      await service.requestPasswordReset('LEA@example.be');
      expect(prisma.accountToken.create.mock.calls[0][0].data.type).toBe('password_reset');
      expect(mail.send.mock.calls[0][0].subject).toContain('mot de passe');
    });

    it('re-sends the invitation to an account that never accepted it', async () => {
      prisma.user.findFirst.mockResolvedValue(invitedUser);
      await service.requestPasswordReset('lea@example.be');
      expect(prisma.accountToken.create.mock.calls[0][0].data.type).toBe('invitation');
    });

    it('sends nothing to a disabled account', async () => {
      prisma.user.findFirst.mockResolvedValue({ ...invitedUser, status: 'disabled' });
      await service.requestPasswordReset('lea@example.be');
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('ignores a second request for the same address within a minute', async () => {
      prisma.user.findFirst.mockResolvedValue({ ...invitedUser, status: 'active' });
      await service.requestPasswordReset('lea@example.be');
      await service.requestPasswordReset('Lea@Example.be');
      expect(mail.send).toHaveBeenCalledTimes(1);
    });
  });

  describe('setPassword', () => {
    const token = (type: string, status = 'invited') => ({
      id: 't1',
      type,
      user: { id: 'u1', email: 'lea@example.be', firstName: 'Léa', role: 'employee', status, company: { name: 'Café Central' } },
    });

    it('looks the link up by hash, unused and not expired', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(token('invitation'));
      await service.setPassword('raw-token', 'motdepasse');
      const where = prisma.accountToken.findFirst.mock.calls[0][0].where;
      expect(where.tokenHash).toBe(hashToken('raw-token'));
      expect(where.usedAt).toBeNull();
      expect(where.expiresAt.gt).toBeInstanceOf(Date);
    });

    it('activates an invited account and stores a bcrypt hash', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(token('invitation'));
      await expect(service.setPassword('raw-token', 'motdepasse')).resolves.toEqual({ email: 'lea@example.be', role: 'employee' });
      const data = tx.user.update.mock.calls[0][0].data;
      expect(data.status).toBe('active');
      expect(await bcrypt.compare('motdepasse', data.passwordHash)).toBe(true);
      expect(tx.accountToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', usedAt: null } });
    });

    it('cuts every session opened with the old password', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(token('password_reset', 'active'));
      await service.setPassword('raw-token', 'motdepasse');
      expect(tx.user.update.mock.calls[0][0].data.sessionsRevokedAt).toBeInstanceOf(Date);
      expect(realtime.disconnectUser).toHaveBeenCalledWith('u1');
    });

    it('does not change the status on a password reset', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(token('password_reset', 'active'));
      await service.setPassword('raw-token', 'motdepasse');
      expect(tx.user.update.mock.calls[0][0].data.status).toBeUndefined();
    });

    it('refuses an unknown, used or expired link', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(null);
      await expect(service.setPassword('raw-token', 'motdepasse')).rejects.toThrow(BadRequestException);
    });

    it('refuses a link for a disabled account', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(token('invitation', 'disabled'));
      await expect(service.setPassword('raw-token', 'motdepasse')).rejects.toThrow(BadRequestException);
    });

    it('lets only one of two simultaneous submissions through', async () => {
      prisma.accountToken.findFirst.mockResolvedValue(token('invitation'));
      tx.accountToken.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.setPassword('raw-token', 'motdepasse')).rejects.toThrow(BadRequestException);
      expect(tx.user.update).not.toHaveBeenCalled();
    });
  });
});
