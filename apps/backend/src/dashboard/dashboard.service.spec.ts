import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { zonedMidnight } from './dashboard-time';

// Mercredi 18 novembre 2026, 11:00 à Bruxelles (UTC+1).
const NOW = new Date('2026-11-18T10:00:00Z');
const T = (iso: string) => new Date(iso);

describe('DashboardService', () => {
  const admin = { userId: 'admin-1', companyId: 'company-a', role: 'admin' } as never;
  const manager = { userId: 'manager-1', companyId: 'company-a', role: 'manager' } as never;

  let prisma: Record<string, Record<string, jest.Mock>>;
  let siteScope: { managedSiteIds: jest.Mock };
  let timeEntries: { getPresence: jest.Mock };
  let compliance: { check: jest.Mock };
  let staffingNeeds: { resolve: jest.Mock };
  let service: DashboardService;

  const siteA = { id: 'site-a', name: 'Ixelles', timezone: 'Europe/Brussels' };
  const siteB = { id: 'site-b', name: 'Uccle', timezone: 'Europe/Brussels' };
  const users = [
    { id: 'u-1', firstName: 'Sophie', lastName: 'Martin', siteId: 'site-a', status: 'active', contractType: 'part_time', weeklyContractHours: 4 },
    { id: 'u-2', firstName: 'Nabil', lastName: 'Amrani', siteId: 'site-a', status: 'active', contractType: null, weeklyContractHours: null },
    { id: 'u-3', firstName: 'Eric', lastName: 'Dubois', siteId: null, status: 'active', contractType: 'student', weeklyContractHours: null },
  ];
  // Mercredi : Sophie 8h-12h (pas arrivée), Nabil 9h-17h (arrivé à 8h55),
  // créneau libre 14h-18h, brouillon jeudi ; lundi, Sophie a travaillé.
  const shifts = [
    { id: 's-late', siteId: 'site-a', startsAt: T('2026-11-18T07:00:00Z'), endsAt: T('2026-11-18T11:00:00Z'), roleNeeded: null, status: 'published', assignments: [{ userId: 'u-1' }], _count: { applications: 0 } },
    { id: 's-ok', siteId: 'site-a', startsAt: T('2026-11-18T08:00:00Z'), endsAt: T('2026-11-18T16:00:00Z'), roleNeeded: null, status: 'published', assignments: [{ userId: 'u-2' }], _count: { applications: 0 } },
    { id: 's-open', siteId: 'site-a', startsAt: T('2026-11-18T13:00:00Z'), endsAt: T('2026-11-18T17:00:00Z'), roleNeeded: 'Caisse', status: 'published', assignments: [], _count: { applications: 0 } },
    { id: 's-draft', siteId: 'site-a', startsAt: T('2026-11-19T08:00:00Z'), endsAt: T('2026-11-19T12:00:00Z'), roleNeeded: null, status: 'draft', assignments: [{ userId: 'u-1' }], _count: { applications: 0 } },
    { id: 's-mon', siteId: 'site-a', startsAt: T('2026-11-16T08:00:00Z'), endsAt: T('2026-11-16T12:00:00Z'), roleNeeded: null, status: 'published', assignments: [{ userId: 'u-1' }], _count: { applications: 0 } },
  ];

  beforeEach(() => {
    prisma = {
      company: { findUnique: jest.fn().mockResolvedValue({ planningMode: 'free' }) },
      site: {
        findMany: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve([siteA, siteB].filter((s) => !where.id || where.id.in.includes(s.id))),
        ),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      shift: { findMany: jest.fn().mockResolvedValue(shifts), count: jest.fn().mockResolvedValue(0) },
      user: { findMany: jest.fn().mockResolvedValue(users) },
      timeEntry: {
        findMany: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(
            where.type === 'clock_in'
              ? [{ userId: 'u-2', siteId: 'site-a', timestamp: T('2026-11-18T07:55:00Z') }]
              : [
                  { userId: 'u-1', siteId: 'site-a', type: 'clock_in', timestamp: T('2026-11-16T08:00:00Z') },
                  { userId: 'u-1', siteId: 'site-a', type: 'break_start', timestamp: T('2026-11-16T09:00:00Z') },
                  { userId: 'u-1', siteId: 'site-a', type: 'break_end', timestamp: T('2026-11-16T09:30:00Z') },
                  { userId: 'u-1', siteId: 'site-a', type: 'clock_out', timestamp: T('2026-11-16T12:00:00Z') },
                  { userId: 'u-2', siteId: 'site-a', type: 'clock_in', timestamp: T('2026-11-18T07:55:00Z') },
                ],
          ),
        ),
      },
      shiftOffer: {
        findMany: jest.fn().mockResolvedValue([{ _count: { candidates: 2 } }, { _count: { candidates: 0 } }]),
      },
      absence: { findMany: jest.fn().mockResolvedValue([]) },
      availability: {
        findMany: jest.fn().mockResolvedValue([
          // Eric : indisponible tous les jeudis, sauf ce jeudi-ci (exception).
          { userId: 'u-3', dayOfWeek: 3, specificDate: null, startTime: '00:00', endTime: '23:59', isAvailable: false },
          { userId: 'u-3', dayOfWeek: null, specificDate: T('2026-11-19T00:00:00Z'), startTime: '00:00', endTime: '23:59', isAvailable: true },
          // Sophie : vendredi dès 18h.
          { userId: 'u-1', dayOfWeek: null, specificDate: T('2026-11-20T00:00:00Z'), startTime: '18:00', endTime: '23:59', isAvailable: false },
        ]),
      },
    };
    siteScope = { managedSiteIds: jest.fn().mockResolvedValue(null) };
    timeEntries = {
      getPresence: jest.fn().mockImplementation((_c, siteId) =>
        Promise.resolve(
          siteId === 'site-a'
            ? [
                { id: 'u-2', firstName: 'Nabil', lastName: 'Amrani', status: 'present', since: T('2026-11-18T07:55:00Z'), missingClockOut: false },
                { id: 'u-3', firstName: 'Eric', lastName: 'Dubois', status: 'left', since: T('2026-11-17T08:00:00Z'), missingClockOut: true },
              ]
            : [],
        ),
      ),
    };
    compliance = { check: jest.fn().mockResolvedValue({ violations: [], missingContract: [] }) };
    staffingNeeds = { resolve: jest.fn().mockResolvedValue([]) };
    service = new DashboardService(
      prisma as never,
      siteScope as never,
      timeEntries as never,
      compliance as never,
      staffingNeeds as never,
    );
  });

  it('computes local midnight in the site timezone', () => {
    expect(zonedMidnight('2026-11-18', 'Europe/Brussels').toISOString()).toBe('2026-11-17T23:00:00.000Z');
    expect(zonedMidnight('2026-07-01', 'Europe/Brussels').toISOString()).toBe('2026-06-30T22:00:00.000Z');
  });

  it('covers every site of the company by default for an admin', async () => {
    const result = await service.get(admin, undefined, NOW);
    expect(result.sites.map((s) => s.id)).toEqual(['site-a', 'site-b']);
    expect(prisma.site.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a' } }));
    expect(timeEntries.getPresence).toHaveBeenCalledTimes(2);
  });

  it('limits a manager to their sites and refuses another one', async () => {
    siteScope.managedSiteIds.mockResolvedValue(['site-a']);
    const result = await service.get(manager, undefined, NOW);
    expect(result.sites.map((s) => s.id)).toEqual(['site-a']);
    // Conformité magasin par magasin, jamais toute l'entreprise.
    expect(compliance.check).toHaveBeenCalledWith('company-a', expect.objectContaining({ siteId: 'site-a' }), NOW);

    prisma.site.findFirst.mockResolvedValue({ id: 'site-b' });
    await expect(service.get(manager, 'site-b', NOW)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('never reads a site of another company', async () => {
    await expect(service.get(admin, 'site-of-company-b', NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.site.findFirst).toHaveBeenCalledWith({ where: { id: 'site-of-company-b', companyId: 'company-a' } });
  });

  it('reports presence, late arrivals, forgotten clock-outs and open slots today', async () => {
    const { today } = await service.get(admin, undefined, NOW);
    expect(today.present).toBe(1);
    expect(today.late).toEqual([expect.objectContaining({ userId: 'u-1', shiftId: 's-late', minutesLate: 180 })]);
    expect(today.missingClockOut).toEqual([expect.objectContaining({ userId: 'u-3', name: 'Eric Dubois' })]);
    expect(today.openShiftsToday).toBe(1);
    expect(today.openShifts[0]).toEqual(expect.objectContaining({ shiftId: 's-open', roleNeeded: 'Caisse' }));
  });

  it('flags no late arrival on a site that does not clock in (decision #47)', async () => {
    prisma.site.findMany.mockImplementation(({ where }) =>
      Promise.resolve(
        [siteA, siteB]
          .filter((site) => !where.id || where.id.in.includes(site.id))
          .map((site) => (site.id === 'site-a' ? { ...site, workSource: 'schedule' } : site)),
      ),
    );
    const { today, sites } = await service.get(admin, undefined, NOW);
    expect(today.late).toEqual([]);
    expect(sites.find((site) => site.id === 'site-a')?.workSource).toBe('schedule');
  });

  it('counts what waits for an action', async () => {
    prisma.shift.count.mockResolvedValueOnce(1).mockResolvedValueOnce(3);
    const { toHandle } = await service.get(admin, undefined, NOW);
    expect(toHandle.approvals).toBe(2); // 1 échange avec candidats + 1 créneau libre avec candidats
    expect(toHandle.swapsWithoutCandidate).toBe(1);
    expect(toHandle.urgentOpenShifts).toBe(3);
    expect(toHandle.draftsThisWeek).toBe(1);
  });

  it('sums planned and clocked hours of the week, breaks deducted', async () => {
    const { week } = await service.get(admin, undefined, NOW);
    expect(week.weekStart).toBe('2026-11-16');
    const monday = week.days[0];
    expect(monday).toEqual(expect.objectContaining({ date: '2026-11-16', plannedMinutes: 240, workedMinutes: 210 }));
    // Nabil est arrivé à 8h55 et toujours là à 11h : 125 min.
    expect(week.days[2].workedMinutes).toBe(125);
    // Sophie : 4 h de contrat, 12 h planifiées.
    expect(week.employees[0]).toEqual(
      expect.objectContaining({ userId: 'u-1', plannedMinutes: 720, contractMinutes: 240, overContract: true }),
    );
  });

  it('lists declared unavailabilities, a date exception overriding the weekly one', async () => {
    const { week } = await service.get(admin, undefined, NOW);
    expect(week.unavailabilities).toEqual([
      { date: '2026-11-20', people: [{ userId: 'u-1', name: 'Sophie Martin', label: 'Dès 18:00' }] },
    ]);
  });

  it('measures needs coverage in needs planning mode', async () => {
    prisma.company.findUnique.mockResolvedValue({ planningMode: 'needs' });
    staffingNeeds.resolve.mockImplementation((_c, siteId) =>
      Promise.resolve(
        siteId === 'site-a'
          ? [{ date: '2026-11-18', source: 'weekly', needs: [{ startTime: '09:00', endTime: '17:00', roleNeeded: null, count: 2 }] }]
          : [],
      ),
    );
    const { today, week } = await service.get(admin, undefined, NOW);
    expect(today.needs?.today).toEqual({ wanted: 2, covered: 1 });
    expect(week.days[2].missingNeeds).toBe(1);
  });

  it('lists today\'s absentees, never late, and their shifts to cover', async () => {
    prisma.absence.findMany.mockResolvedValue([
      { userId: 'u-1', type: 'sick', status: 'approved', startDate: T('2026-11-18T00:00:00Z'), endDate: T('2026-11-19T00:00:00Z') },
      { userId: 'u-2', type: 'annual_leave', status: 'requested', startDate: T('2026-12-21T00:00:00Z'), endDate: T('2026-12-24T00:00:00Z') },
    ]);
    const { today, toHandle } = await service.get(admin, undefined, NOW);
    expect(today.absent).toEqual([{ userId: 'u-1', name: 'Sophie Martin', type: 'sick', until: '2026-11-19' }]);
    expect(today.late).toEqual([]);
    expect(toHandle.absenceRequests).toBe(1);
    // Mercredi 8h-12h (en cours) et le brouillon de jeudi : à couvrir.
    expect(toHandle.shiftsToCover.map((s) => s.shiftId)).toEqual(['s-late', 's-draft']);
  });
});
