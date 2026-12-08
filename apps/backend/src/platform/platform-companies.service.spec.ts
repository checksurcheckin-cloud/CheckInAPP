import { ConflictException, NotFoundException } from '@nestjs/common';
import { PlatformCompaniesService } from './platform-companies.service';
import type { AuthenticatedPlatformAdmin } from './platform-jwt';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const STAFF = { id: 'staff-1', role: 'admin' } as AuthenticatedPlatformAdmin;

function setup(user: { id: string; email: string; status: string } | null) {
  const prisma = {
    user: { findFirst: jest.fn().mockResolvedValue(user) },
    platformAuditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const account = {
    getInvitationLink: jest.fn().mockResolvedValue({ link: 'https://api/auth/set-password?token=x', expiresAt: '2026-12-15T00:00:00.000Z' }),
  };
  const service = new PlatformCompaniesService(prisma as any, {} as any, account as any);
  return { service, prisma, account };
}

describe('PlatformCompaniesService.regenerateAdminInvitation', () => {
  it('scopes the lookup to an admin of the given company', async () => {
    const { service, prisma } = setup({ id: USER_ID, email: 'a@b.be', status: 'invited' });
    await service.regenerateAdminInvitation(STAFF, COMPANY_ID, USER_ID);
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID, companyId: COMPANY_ID, role: 'admin' } }),
    );
  });

  it('returns a new link for an invited admin and logs it without the link', async () => {
    const { service, prisma, account } = setup({ id: USER_ID, email: 'a@b.be', status: 'invited' });
    const result = await service.regenerateAdminInvitation(STAFF, COMPANY_ID, USER_ID);
    expect(account.getInvitationLink).toHaveBeenCalledWith(COMPANY_ID, USER_ID);
    expect(result.link).toContain('set-password');
    const logged = JSON.stringify(prisma.platformAuditLog.create.mock.calls[0][0]);
    expect(logged).toContain('company.admin_invitation_link');
    expect(logged).not.toContain('token=');
  });

  it('refuses an admin who already chose a password (no takeover from the console)', async () => {
    const { service, account } = setup({ id: USER_ID, email: 'a@b.be', status: 'active' });
    await expect(service.regenerateAdminInvitation(STAFF, COMPANY_ID, USER_ID)).rejects.toBeInstanceOf(ConflictException);
    expect(account.getInvitationLink).not.toHaveBeenCalled();
  });

  it('404s for a user that is not an admin of this company', async () => {
    const { service } = setup(null);
    await expect(service.regenerateAdminInvitation(STAFF, COMPANY_ID, USER_ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});
