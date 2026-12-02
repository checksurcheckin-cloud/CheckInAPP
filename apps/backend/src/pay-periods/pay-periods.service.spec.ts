import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PayPeriodsService } from './pay-periods.service';

describe('PayPeriodsService (par magasin)', () => {
  const admin = { userId: 'admin-1', companyId: 'company-a', role: 'admin' } as never;
  const ixelles = { id: 'site-a', name: 'Ixelles' };
  const wavre = { id: 'site-b', name: 'Wavre' };
  const clean = { bySite: [], unassigned: { drafts: 0, notComputed: 0, employees: [] } };
  let prisma: Record<string, Record<string, jest.Mock>>;
  let realtime: { emitToCompany: jest.Mock };
  let workEntries: { closingChecklist: jest.Mock };
  let siteScope: { managedSiteIds: jest.Mock };
  let service: PayPeriodsService;

  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-12-02T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(() => {
    prisma = {
      site: { findFirst: jest.fn().mockResolvedValue(ixelles), findMany: jest.fn().mockResolvedValue([ixelles, wavre]) },
      payPeriod: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    realtime = { emitToCompany: jest.fn() };
    workEntries = { closingChecklist: jest.fn().mockResolvedValue(clean) };
    siteScope = { managedSiteIds: jest.fn().mockResolvedValue(null) };
    service = new PayPeriodsService(prisma as never, realtime as never, workEntries as never, siteScope as never);
  });

  it('lists the month of every site, each with its own status and checklist', async () => {
    prisma.payPeriod.findMany.mockResolvedValue([{ siteId: 'site-b', status: 'closed', closedAt: new Date() }]);
    workEntries.closingChecklist.mockResolvedValue({
      ...clean,
      bySite: [{ siteId: 'site-a', siteName: 'Ixelles', drafts: 2, notComputed: 0, openAnomalies: 1 }],
    });
    const periods = await service.list(admin, '2026-11');
    expect(periods.map((p) => [p.siteName, p.status])).toEqual([
      ['Ixelles', 'open'],
      ['Wavre', 'closed'],
    ]);
    expect(periods[0].checklist).toEqual({ drafts: 2, notComputed: 0, openAnomalies: 1, unassigned: null });
    expect(periods[1].checklist).toBeNull();
    expect(prisma.site.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a' } }));
    expect(workEntries.closingChecklist).toHaveBeenCalledWith('company-a', '2026-11-01', '2026-11-30');
  });

  it('shows a limited manager only the sites he manages', async () => {
    siteScope.managedSiteIds.mockResolvedValue(['site-a']);
    await service.list(admin, '2026-11');
    expect(prisma.site.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a', id: { in: ['site-a'] } } }));
  });

  it('closes one site, and only that one, logging it', async () => {
    workEntries.closingChecklist.mockResolvedValue({
      ...clean,
      bySite: [{ siteId: 'site-b', siteName: 'Wavre', drafts: 4, notComputed: 0, openAnomalies: 0 }],
    });
    await service.close(admin, 'site-a', '2026-11');
    expect(prisma.payPeriod.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_siteId_month: { companyId: 'company-a', siteId: 'site-a', month: '2026-11' } },
        update: expect.objectContaining({ status: 'closed', closedBy: 'admin-1' }),
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'pay_period_closed', payload: { month: '2026-11', siteId: 'site-a' } }),
    });
  });

  it('refuses to close a site with work left, lines without site, before the month ends, or of another company', async () => {
    workEntries.closingChecklist.mockResolvedValue({
      ...clean,
      bySite: [{ siteId: 'site-a', siteName: 'Ixelles', drafts: 3, notComputed: 0, openAnomalies: 1 }],
    });
    await expect(service.close(admin, 'site-a', '2026-11')).rejects.toThrow(
      'Clôture de Ixelles impossible : 3 prestation(s) encore en brouillon ; 1 anomalie(s) ni résolue(s) ni marquée(s) traitée(s).',
    );
    workEntries.closingChecklist.mockResolvedValue({ bySite: [], unassigned: { drafts: 1, notComputed: 0, employees: ['Eric Dubois'] } });
    await expect(service.close(admin, 'site-a', '2026-11')).rejects.toThrow('prestations sans magasin (Eric Dubois)');
    await expect(service.close(admin, 'site-a', '2026-12')).rejects.toBeInstanceOf(ConflictException);
    prisma.site.findFirst.mockResolvedValue(null);
    await expect(service.close(admin, 'site-of-b', '2026-11')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.site.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'site-of-b', companyId: 'company-a' } }));
    expect(prisma.payPeriod.upsert).not.toHaveBeenCalled();
  });

  it('reopens a closed site with a reason, traced', async () => {
    prisma.payPeriod.findUnique.mockResolvedValue({ siteId: 'site-a', status: 'closed' });
    await service.reopen(admin, 'site-a', '2026-11', 'Certificat médical reçu en retard');
    expect(prisma.payPeriod.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ status: 'reopened', reopenReason: 'Certificat médical reçu en retard' }) }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'pay_period_reopened' }),
    });

    prisma.payPeriod.findUnique.mockResolvedValue({ siteId: 'site-a', status: 'open' });
    await expect(service.reopen(admin, 'site-a', '2026-11', 'x x x')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(admin, '2026-13')).rejects.toBeInstanceOf(BadRequestException);
  });
});
