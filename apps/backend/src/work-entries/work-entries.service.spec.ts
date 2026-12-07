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
      payPeriod: { findMany: jest.fn().mockResolvedValue([]) },
      workAnomalyAck: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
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
    expect(result).toEqual({ created: 3, updated: 0, removed: 0, skippedSites: [] });
    // Chaque création est tracée.
    expect(prisma.workEntryAudit.create).toHaveBeenCalledTimes(3);
    expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'work-entries:changed');
  });

  it('never overwrites a validated or hand-corrected line, and removes stale computed drafts', async () => {
    prisma.workEntry.findMany
      // Heures sup déjà reconnues (analyse).
      .mockResolvedValueOnce([])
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

  describe('site computed from the schedule (decision #47)', () => {
    beforeEach(() => {
      prisma.site.findMany.mockResolvedValue([{ ...site, workSource: 'schedule' }]);
      prisma.timeEntry.findMany.mockResolvedValue([]);
      prisma.shift.findMany.mockResolvedValue([
        { id: 's-1', siteId: 'site-a', startsAt: T('2026-11-16T07:00:00Z'), endsAt: T('2026-11-16T15:00:00Z'), assignments: [{ userId: 'u-1' }] },
        { id: 's-3', siteId: 'site-a', startsAt: T('2026-11-18T07:00:00Z'), endsAt: T('2026-11-18T11:00:00Z'), assignments: [{ userId: 'u-3' }] },
        // Dimanche 22, 18:00 -> 22:00 : dimanche + 2 h de nuit.
        { id: 's-4', siteId: 'site-a', startsAt: T('2026-11-22T17:00:00Z'), endsAt: T('2026-11-22T21:00:00Z'), assignments: [{ userId: 'u-1' }] },
        // Jeudi 19 : u-2 est malade, le shift n'est pas presté.
        { id: 's-5', siteId: 'site-a', startsAt: T('2026-11-19T07:00:00Z'), endsAt: T('2026-11-19T15:00:00Z'), assignments: [{ userId: 'u-2' }] },
      ]);
    });

    it('pays the published shifts, not the clock-ins, and skips absence days', async () => {
      await service.recompute(manager, range);
      expect(prisma.timeEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ siteId: { in: [] } }) }));
      const created = prisma.workEntry.create.mock.calls.map((c) => c[0].data);
      const summary = created.map((c) => `${c.userId}:${c.date.toISOString().slice(0, 10)}:${c.code}:${c.quantity}`).sort();
      expect(summary).toEqual([
        'u-1:2026-11-16:PREST_NORM:8',
        'u-1:2026-11-22:PREST_NORM:4',
        'u-1:2026-11-22:SUPP_DIM:4',
        'u-1:2026-11-22:SUPP_NUIT:2',
        'u-2:2026-11-19:MALADIE:1',
        'u-2:2026-11-20:MALADIE:1',
        'u-3:2026-11-18:PREST_NORM:4',
      ]);
      expect(created.find((c) => c.sourceKey === 'u-1:2026-11-16:PREST_NORM').meta).toEqual({ workedMinutes: 480, plannedMinutes: 480, fromSchedule: true });
      expect(prisma.workEntryAudit.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ comment: 'Calcul depuis l’horaire' }) }),
      );
    });

    it('raises no clock-in anomaly', async () => {
      expect(await service.anomalies(manager, range)).toEqual([]);
    });
  });

  it('lists anomalies: possible overtime, missed shift', async () => {
    const anomalies = await service.anomalies(manager, range);
    expect(anomalies.map((a) => [a.kind, a.userId, a.date])).toEqual([
      ['overtime_possible', 'u-1', '2026-11-16'],
      ['shift_without_clock_in', 'u-3', '2026-11-18'],
    ]);
    expect(anomalies[0].detail).toContain("2 h d'heures sup possibles");
  });

  it('drops the possible-overtime anomaly once overtime is recognized on that day', async () => {
    prisma.workEntry.findMany.mockImplementation(({ where }) =>
      Promise.resolve(where.code ? [{ userId: 'u-1', date: D('2026-11-16') }] : []),
    );
    const anomalies = await service.anomalies(manager, range);
    expect(anomalies.map((a) => a.kind)).toEqual(['shift_without_clock_in']);
    expect(prisma.workEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: 'company-a', code: { in: ['HS', 'HS_VOL', 'HS_HORECA'] }, status: { not: 'dismissed' } }) }),
    );
  });

  it('reports a forgotten clock-out once, not also as a shift without clock-in', async () => {
    prisma.timeEntry.findMany.mockResolvedValue([
      { id: 'in3', userId: 'u-3', siteId: 'site-a', type: 'clock_in', timestamp: T('2026-11-18T07:03:00Z') },
    ]);
    const anomalies = await service.anomalies(manager, range);
    expect(anomalies.filter((a) => a.userId === 'u-3').map((a) => a.kind)).toEqual(['missing_clock_out']);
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

    prisma.workEntry.findFirst.mockResolvedValueOnce({ id: 'we-2', status: 'validated', code: 'PREST_NORM', unit: 'hours', date: D('2026-11-17') });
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

  it('refuses any write in a month closed for that site, on the server side', async () => {
    prisma.payPeriod.findMany.mockResolvedValue([{ month: '2026-11', siteId: 'site-a' }]);
    await expect(service.recompute(manager, range)).rejects.toThrow('La période de Ixelles est clôturée');
    await expect(
      service.create(manager, { userId: 'u-1', date: '2026-11-17', code: 'PREST_NORM', quantity: 1, unit: 'hours', comment: 'Oubli' }),
    ).rejects.toThrow('clôturée');
    prisma.workEntry.findFirst.mockResolvedValue({
      id: 'we-1',
      companyId: 'company-a',
      siteId: 'site-a',
      status: 'validated',
      date: D('2026-11-16'),
      code: 'PREST_NORM',
      unit: 'hours',
    });
    await expect(service.unvalidate(manager, 'we-1', 'erreur')).rejects.toThrow('clôturée');
    expect(prisma.payPeriod.findMany).toHaveBeenCalledWith({
      where: { companyId: 'company-a', month: { in: ['2026-11'] }, status: 'closed' },
      select: { month: true, siteId: true },
    });
    expect(prisma.workEntry.create).not.toHaveBeenCalled();
    expect(prisma.workEntry.update).not.toHaveBeenCalled();
  });

  it('closes per site: another site closed does not lock this one, but locks a line without site', async () => {
    prisma.payPeriod.findMany.mockResolvedValue([{ month: '2026-11', siteId: 'site-b' }]);
    await service.create(manager, { userId: 'u-1', date: '2026-11-17', code: 'PREST_NORM', quantity: 1, unit: 'hours', comment: 'Oubli' });
    expect(prisma.workEntry.create).toHaveBeenCalledWith({ data: expect.objectContaining({ siteId: 'site-a' }) });

    prisma.workEntry.findFirst.mockResolvedValue({ id: 'we-2', companyId: 'company-a', siteId: null, status: 'draft', date: D('2026-11-16'), code: 'MALADIE', unit: 'days' });
    await expect(service.dismiss(manager, 'we-2', 'doublon')).rejects.toThrow('clôturée');
  });

  it('recomputes all sites but leaves the closed ones untouched', async () => {
    prisma.site.findMany.mockResolvedValue([site, { id: 'site-b', name: 'Wavre', timezone: 'Europe/Brussels' }]);
    prisma.payPeriod.findMany.mockResolvedValue([{ month: '2026-11', siteId: 'site-b' }]);
    const result = await service.recompute(manager, range);
    expect(result.skippedSites).toEqual(['Wavre']);
    expect(result.created).toBe(3);
    // Seuls les pointages des magasins ouverts sont relus.
    expect(prisma.timeEntry.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ siteId: { in: ['site-a'] } }) }));
  });

  it('requires a site for a manual line when the employee has none', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'u-3', siteId: null });
    await expect(
      service.create(manager, { userId: 'u-3', date: '2026-11-17', code: 'PREST_NORM', quantity: 1, unit: 'hours', comment: 'Oubli' }),
    ).rejects.toThrow('Choisissez le magasin');
  });

  it('marks an anomaly as handled, with a reason, and reports it as such', async () => {
    await service.acknowledge(manager, 'clock_in_without_shift:11111111-1111-4111-8111-111111111111:2026-11-16', 'Renfort demandé par téléphone');
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: '11111111-1111-4111-8111-111111111111', companyId: 'company-a' } }),
    );
    expect(prisma.workAnomalyAck.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ comment: 'Renfort demandé par téléphone', by: 'manager-1' }) }),
    );
    await expect(service.acknowledge(manager, 'nimporte-quoi', 'x x x')).rejects.toBeInstanceOf(BadRequestException);

    prisma.workAnomalyAck.findMany.mockResolvedValue([
      { key: 'overtime_possible:u-1:2026-11-16', comment: 'Pas d’heures sup', by: 'manager-1', at: T('2026-11-20T10:00:00Z') },
    ]);
    const anomalies = await service.anomalies(manager, range);
    expect(anomalies.find((a) => a.kind === 'overtime_possible')?.acknowledged?.comment).toBe('Pas d’heures sup');
    expect(anomalies.find((a) => a.kind === 'shift_without_clock_in')?.acknowledged).toBeUndefined();
  });

  it('lists what blocks the closing: drafts, missing computation, open anomalies', async () => {
    prisma.workEntry.findMany.mockImplementation(({ where }) =>
      Promise.resolve(
        where.status === 'draft'
          ? [...Array(3).fill({ siteId: 'site-a', userId: 'u-1' }), { siteId: null, userId: 'u-3' }]
          : where.sourceKey
            ? [{ sourceKey: 'u-1:2026-11-16:PREST_NORM' }]
            : [],
      ),
    );
    const everyone = await prisma.user.findMany();
    prisma.user.findMany.mockImplementation(({ where }) =>
      Promise.resolve(everyone.filter((u: { id: string }) => !where.id || where.id.in.includes(u.id))),
    );
    const checklist = await service.closingChecklist('company-a', '2026-11-16', '2026-11-22');
    // Calculées : PREST_NORM u-1, MALADIE x2 -> 2 manquantes. Anomalies : 2.
    // Par magasin ; un brouillon sans magasin à part (bloque tous les magasins).
    expect(checklist).toEqual({
      bySite: [{ siteId: 'site-a', siteName: 'Ixelles', drafts: 3, notComputed: 2, openAnomalies: 2 }],
      unassigned: { drafts: 1, notComputed: 0, employees: ['Eric Dubois'] },
    });
    expect(prisma.site.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a' } }));
  });

  describe('regularize', () => {
    beforeEach(() => {
      prisma.site.findFirst.mockResolvedValue(site);
      prisma.user.findFirst.mockResolvedValue({ id: 'u-3' });
      prisma.timeEntry.create = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `te-${data.type}`, ...data }));
      prisma.timeEntry.findFirst = jest.fn().mockResolvedValue(null);
      prisma.auditLog = { create: jest.fn() };
      (prisma as Record<string, unknown>).$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(prisma));
    });

    it('adds the forgotten departure as a manual clock-out, never touching the original, then recomputes the day', async () => {
      prisma.timeEntry.findMany.mockResolvedValueOnce([{ type: 'clock_in', timestamp: T('2026-11-18T07:03:00Z') }]);
      await service.regularize(manager, {
        userId: 'u-3',
        siteId: 'site-a',
        date: '2026-11-18',
        action: 'clock_out',
        clockOut: '16:30',
        comment: 'Oubli confirmé par le responsable',
      });
      expect(prisma.site.findFirst).toHaveBeenCalledWith({ where: { id: 'site-a', companyId: 'company-a' } });
      expect(prisma.timeEntry.create).toHaveBeenCalledTimes(1);
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: {
          userId: 'u-3',
          siteId: 'site-a',
          type: 'clock_out',
          timestamp: T('2026-11-18T15:30:00Z'), // 16:30 à Bruxelles
          source: 'manual_by_manager',
          createdBy: 'manager-1',
          creationReason: 'Oubli confirmé par le responsable',
        },
      });
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'time-entries:changed');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'time_entry_regularized', targetId: 'te-clock_out', actorId: 'manager-1' }),
      });
    });

    it('places a departure earlier than the arrival on the next day (night shift)', async () => {
      prisma.timeEntry.findMany.mockResolvedValueOnce([{ type: 'clock_in', timestamp: T('2026-11-18T21:00:00Z') }]);
      await service.regularize(manager, { userId: 'u-3', siteId: 'site-a', date: '2026-11-18', action: 'clock_out', clockOut: '03:00', comment: 'Nuit' });
      expect(prisma.timeEntry.create.mock.calls[0][0].data.timestamp).toEqual(T('2026-11-19T02:00:00Z'));
    });

    it('refuses when there is no open arrival that day', async () => {
      prisma.timeEntry.findMany.mockResolvedValueOnce([
        { type: 'clock_in', timestamp: T('2026-11-18T07:00:00Z') },
        { type: 'clock_out', timestamp: T('2026-11-18T15:00:00Z') },
      ]);
      await expect(
        service.regularize(manager, { userId: 'u-3', siteId: 'site-a', date: '2026-11-18', action: 'clock_out', clockOut: '16:00', comment: 'x x x' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('records a missed shift as worked (manual arrival + departure) or as an unjustified absence', async () => {
      await service.regularize(manager, {
        userId: 'u-3',
        siteId: 'site-a',
        date: '2026-11-18',
        action: 'worked',
        clockIn: '08:00',
        clockOut: '12:00',
        comment: 'Badge oublié, présence confirmée',
      });
      expect(prisma.timeEntry.create.mock.calls.map((c) => [c[0].data.type, c[0].data.timestamp])).toEqual([
        ['clock_in', T('2026-11-18T07:00:00Z')],
        ['clock_out', T('2026-11-18T11:00:00Z')],
      ]);

      await service.regularize(manager, { userId: 'u-3', siteId: 'site-a', date: '2026-11-18', action: 'unjustified', hours: 4, comment: 'Pas venu, pas prévenu' });
      expect(prisma.workEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ code: 'ABS_INJ', quantity: 4, unit: 'hours', origin: 'manual' }),
      });
    });

    it('refuses a site of another company and a closed month', async () => {
      prisma.site.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.regularize(manager, { userId: 'u-3', siteId: 'site-of-b', date: '2026-11-18', action: 'unjustified', hours: 4, comment: 'x x x' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.payPeriod.findMany.mockResolvedValue([{ month: '2026-11', siteId: 'site-a' }]);
      await expect(
        service.regularize(manager, { userId: 'u-3', siteId: 'site-a', date: '2026-11-18', action: 'unjustified', hours: 4, comment: 'x x x' }),
      ).rejects.toThrow('clôturée');
    });
  });
});
