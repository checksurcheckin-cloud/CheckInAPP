import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WorkEntriesService } from './work-entries.service';

const T = (iso: string) => new Date(iso);
const D = (date: string) => new Date(`${date}T00:00:00Z`);

describe('WorkEntriesService', () => {
  const manager = { userId: 'manager-1', companyId: 'company-a', role: 'manager' } as never;
  const site = { id: 'site-a', name: 'Ixelles', timezone: 'Europe/Brussels' };

  let prisma: Record<string, Record<string, jest.Mock>>;
  let realtime: { emitToCompany: jest.Mock };
  let siteScope: { managedSiteIds: jest.Mock; ensureSite: jest.Mock };
  let service: WorkEntriesService;

  beforeAll(() => {
    jest.useFakeTimers({ now: T('2026-12-02T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(() => {
    prisma = {
      site: { findMany: jest.fn().mockResolvedValue([site]), findFirst: jest.fn().mockResolvedValue(null) },
      timeEntry: {
        findMany: jest.fn().mockResolvedValue([
          // Lundi 16 nov. : 08:00 -> 18:00 à Bruxelles, 10 h pour 8 h prévues.
          { id: 'in', userId: 'u-1', siteId: 'site-a', type: 'clock_in', timestamp: T('2026-11-16T07:00:00Z') },
          { id: 'out', userId: 'u-1', siteId: 'site-a', type: 'clock_out', timestamp: T('2026-11-16T17:00:00Z') },
        ]),
      },
      shift: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's-1', siteId: 'site-a', startsAt: T('2026-11-16T07:00:00Z'), endsAt: T('2026-11-16T15:00:00Z'), assignments: [{ userId: 'u-1' }] },
          // Mercredi 18 : u-3 prévu, jamais venu.
          { id: 's-3', siteId: 'site-a', startsAt: T('2026-11-18T07:00:00Z'), endsAt: T('2026-11-18T11:00:00Z'), assignments: [{ userId: 'u-3' }] },
        ]),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'u-1', firstName: 'Sophie', lastName: 'Martin', siteId: 'site-a' },
          { id: 'u-2', firstName: 'Nabil', lastName: 'Amrani', siteId: 'site-a' },
          { id: 'u-3', firstName: 'Eric', lastName: 'Dubois', siteId: null },
        ]),
        findFirst: jest.fn().mockResolvedValue({ id: 'u-1', siteId: 'site-a' }),
      },
      absence: {
        findMany: jest.fn().mockResolvedValue([
          // Malade du jeudi 19 au dimanche 22 : 2 jours ouvrables.
          { userId: 'u-2', type: 'sick', startDate: D('2026-11-19'), endDate: D('2026-11-22'), note: null },
        ]),
      },
      workEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `we-${data.code}-${data.date.toISOString().slice(0, 10)}`, ...data })),
        update: jest.fn().mockImplementation(({ where, data }) => Promise.resolve({ id: where.id, date: D('2026-11-16'), ...data })),
        delete: jest.fn(),
      },
      workEntryAudit: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    };
    realtime = { emitToCompany: jest.fn() };
    siteScope = { managedSiteIds: jest.fn().mockResolvedValue(null), ensureSite: jest.fn() };
    service = new WorkEntriesService(prisma as never, realtime as never, siteScope as never);
  });

  const range = { from: '2026-11-16', to: '2026-11-22' };

  it('computes hours per code from clock-ins and approved absences, as drafts', async () => {
    const result = await service.recompute(manager, range);
    const created = prisma.workEntry.create.mock.calls.map((c) => c[0].data);
    expect(created).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: 'u-1',
          code: 'PREST_NORM',
          quantity: 10,
          unit: 'hours',
          status: 'draft',
          origin: 'computed',
          sourceKey: 'u-1:2026-11-16:PREST_NORM',
          meta: { workedMinutes: 600, plannedMinutes: 480, overtimeMinutes: 120 },
        }),
        // 18:00 -> 18:00 : rien la nuit ; maladie jeudi et vendredi.
        expect.objectContaining({ userId: 'u-2', code: 'MALADIE', quantity: 1, unit: 'days', date: D('2026-11-19') }),
        expect.objectContaining({ userId: 'u-2', code: 'MALADIE', quantity: 1, unit: 'days', date: D('2026-11-20') }),
      ]),
    );
    expect(created.filter((c) => c.code === 'MALADIE')).toHaveLength(2);
    expect(created.some((c) => c.code === 'SUPP_NUIT')).toBe(false);
    expect(result).toEqual({ created: 3, updated: 0, removed: 0 });
    // Chaque création est tracée.
    expect(prisma.workEntryAudit.create).toHaveBeenCalledTimes(3);
    expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'work-entries:changed');
  });

  it('never overwrites a validated or hand-corrected line, and removes stale computed drafts', async () => {
    prisma.workEntry.findMany
      // Lignes existantes de la période.
      .mockResolvedValueOnce([
        { id: 'stale', origin: 'computed', status: 'draft', sourceKey: 'u-3:2026-11-17:PREST_NORM', code: 'PREST_NORM', quantity: 4, unit: 'hours', date: D('2026-11-17') },
        { id: 'manual', origin: 'manual', status: 'draft', sourceKey: null, code: 'HS', quantity: 2, unit: 'hours', date: D('2026-11-16') },
      ])
      // Lignes portant une clé du calcul.
      .mockResolvedValueOnce([
        { id: 'done', origin: 'computed', status: 'validated', sourceKey: 'u-1:2026-11-16:PREST_NORM', quantity: 8 },
      ]);

    const result = await service.recompute(manager, range);

    const createdCodes = prisma.workEntry.create.mock.calls.map((c) => `${c[0].data.userId}:${c[0].data.code}`);
    expect(createdCodes).not.toContain('u-1:PREST_NORM');
    expect(prisma.workEntry.update).not.toHaveBeenCalled();
    expect(prisma.workEntry.delete).toHaveBeenCalledTimes(1);
    expect(prisma.workEntry.delete).toHaveBeenCalledWith({ where: { id: 'stale' } });
    expect(result.removed).toBe(1);
  });

  it('lists anomalies: possible overtime, missed shift', async () => {
    const anomalies = await service.anomalies(manager, range);
    expect(anomalies.map((a) => [a.kind, a.userId, a.date])).toEqual([
      ['overtime_possible', 'u-1', '2026-11-16'],
      ['shift_without_clock_in', 'u-3', '2026-11-18'],
    ]);
    expect(anomalies[0].detail).toContain("2 h d'heures sup possibles");
  });

  it('only reads time entries of the caller company sites, and refuses another company site', async () => {
    await service.anomalies(manager, range);
    expect(prisma.site.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a' } }));
    expect(prisma.timeEntry.findMany.mock.calls[0][0].where.siteId).toEqual({ in: ['site-a'] });

    await expect(service.anomalies(manager, { ...range, siteId: 'site-of-b' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('requires a reason for PETIT_CHOM and the right unit', async () => {
    await expect(
      service.create(manager, { userId: 'u-1', date: '2026-11-17', code: 'PETIT_CHOM', quantity: 1, unit: 'days', comment: 'Mariage' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(manager, { userId: 'u-1', date: '2026-11-17', code: 'PREST_NORM', quantity: 1, unit: 'days', comment: 'Oubli' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.create(manager, {
      userId: 'u-1',
      date: '2026-11-17',
      code: 'PETIT_CHOM',
      quantity: 1,
      unit: 'days',
      reason: 'Mariage',
      comment: 'Encodé sur justificatif',
    });
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u-1', companyId: 'company-a' } }));
    expect(prisma.workEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ origin: 'manual', status: 'draft', reason: 'Mariage', siteId: 'site-a' }),
    });
    expect(prisma.workEntryAudit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'create', by: 'manager-1', comment: 'Encodé sur justificatif' }),
    });
  });

  it('turns a corrected line into a manual one, and only corrects drafts', async () => {
    prisma.workEntry.findFirst.mockResolvedValueOnce({
      id: 'we-1',
      companyId: 'company-a',
      code: 'PREST_NORM',
      unit: 'hours',
      quantity: 10,
      reason: null,
      status: 'draft',
      origin: 'computed',
      date: D('2026-11-16'),
    });
    await service.update(manager, 'we-1', { quantity: 8, comment: '2 h reconnues en heures sup' });
    expect(prisma.workEntry.findFirst).toHaveBeenCalledWith({ where: { id: 'we-1', companyId: 'company-a' } });
    expect(prisma.workEntry.update).toHaveBeenCalledWith({
      where: { id: 'we-1' },
      data: expect.objectContaining({ quantity: 8, origin: 'manual' }),
    });

    prisma.workEntry.findFirst.mockResolvedValueOnce({ id: 'we-2', status: 'validated', code: 'PREST_NORM', unit: 'hours' });
    await expect(service.update(manager, 'we-2', { quantity: 1, comment: 'test' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates only drafts of the caller company', async () => {
    prisma.workEntry.findMany.mockResolvedValueOnce([{ id: 'we-1', status: 'draft', code: 'PREST_NORM', quantity: 8, unit: 'hours', date: D('2026-11-16') }]);
    const result = await service.validate(manager, ['we-1', 'we-other']);
    expect(prisma.workEntry.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['we-1', 'we-other'] }, companyId: 'company-a', status: 'draft' },
    });
    expect(prisma.workEntry.update).toHaveBeenCalledWith({
      where: { id: 'we-1' },
      data: expect.objectContaining({ status: 'validated', validatedBy: 'manager-1' }),
    });
    expect(result).toEqual({ validated: 1 });
  });
});
