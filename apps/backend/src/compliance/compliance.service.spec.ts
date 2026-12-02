import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ComplianceService } from './compliance.service';

describe('ComplianceService', () => {
  let prisma: {
    shiftAssignment: { findMany: jest.Mock };
    user: { findMany: jest.Mock; count: jest.Mock };
    shift: { count: jest.Mock; findFirst: jest.Mock };
    auditLog: { create: jest.Mock };
  };
  let service: ComplianceService;

  const query = { from: '2026-11-16T00:00:00.000Z', to: '2026-11-23T00:00:00.000Z' };

  beforeEach(() => {
    prisma = {
      shiftAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn() },
      shift: { count: jest.fn(), findFirst: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    service = new ComplianceService(prisma as never);
  });

  it('only looks at shifts and employees of the caller company', async () => {
    prisma.shiftAssignment.findMany.mockResolvedValueOnce([{ userId: 'u1' }]).mockResolvedValueOnce([
      {
        userId: 'u1',
        shift: {
          id: 's1',
          siteId: 'site-1',
          startsAt: new Date('2026-11-16T07:00:00Z'),
          endsAt: new Date('2026-11-16T20:00:00Z'),
          status: 'published',
          site: { timezone: 'Europe/Brussels', jointCommittee: null, company: { jointCommittee: '302' } },
        },
      },
    ]);
    prisma.user.findMany.mockResolvedValue([
      { id: 'u1', contractType: null, weeklyContractHours: null, birthDate: null },
    ]);

    const report = await service.check('company-a', { ...query, siteId: 'site-1' });

    expect(prisma.shiftAssignment.findMany.mock.calls[0][0].where.shift.site).toEqual({
      companyId: 'company-a',
      id: 'site-1',
    });
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['u1'] }, companyId: 'company-a' });
    expect(prisma.shiftAssignment.findMany.mock.calls[1][0].where.shift.site).toEqual({ companyId: 'company-a' });
    expect(report.violations.map((v) => v.ruleId)).toContain('daily_absolute');
    expect(report.missingContract).toEqual(['u1']);
  });

  it('computes on every site but returns only the alerts touching the requested site', async () => {
    const at = (id: string, siteId: string, start: string, end: string) => ({
      userId: 'u1',
      shift: {
        id,
        siteId,
        startsAt: new Date(start),
        endsAt: new Date(end),
        status: 'published',
        site: { timezone: 'Europe/Brussels', jointCommittee: null, company: { jointCommittee: '302' } },
      },
    });
    prisma.shiftAssignment.findMany.mockResolvedValueOnce([{ userId: 'u1' }]).mockResolvedValueOnce([
      // Lundi à Bruxelles (normal), mardi à Ixelles (13 h : infraction).
      at('bxl', 'site-1', '2026-11-16T08:00:00Z', '2026-11-16T15:00:00Z'),
      at('ixl', 'site-2', '2026-11-17T07:00:00Z', '2026-11-17T20:00:00Z'),
    ]);
    prisma.user.findMany.mockResolvedValue([{ id: 'u1', contractType: 'full_time', weeklyContractHours: 38, birthDate: null }]);

    const report = await service.check('company-a', { ...query, siteId: 'site-1' });
    expect(report.violations.flatMap((v) => v.shiftIds)).not.toContain('ixl');
    expect(report.violations.map((v) => v.ruleId)).not.toContain('daily_absolute');
  });

  it('rejects an inverted or oversized range', async () => {
    await expect(service.check('company-a', { from: query.to, to: query.from })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.check('company-a', { from: '2026-01-01T00:00:00Z', to: '2026-06-01T00:00:00Z' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses to log an acknowledgement for another company's shift", async () => {
    prisma.shift.count.mockResolvedValue(0);

    await expect(
      service.acknowledge('company-a', 'manager-1', { shiftIds: ['shift-of-b'], violations: [] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.shift.count).toHaveBeenCalledWith({
      where: { id: { in: ['shift-of-b'] }, site: { companyId: 'company-a' } },
    });
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('logs the acknowledged warnings in the audit log', async () => {
    prisma.shift.count.mockResolvedValue(1);
    prisma.user.count.mockResolvedValue(1);
    const violation = { ruleId: 'daily_rest', severity: 'error' as const, userId: 'u1', shiftIds: ['s1'], message: 'x' };

    await service.acknowledge('company-a', 'manager-1', { shiftIds: ['s1'], violations: [violation] });

    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: 'company-a',
        actorId: 'manager-1',
        action: 'compliance_warnings_acknowledged',
      }),
    });
  });

  describe('preview (Shift market)', () => {
    const site = { timezone: 'Europe/Brussels', jointCommittee: '201', company: { jointCommittee: null } };
    // Mercredi 18 novembre 2026, 06:00–10:00 à Bruxelles.
    const target = { id: 'target', startsAt: new Date('2026-11-18T05:00:00Z'), endsAt: new Date('2026-11-18T09:00:00Z'), site };

    it("never previews a shift or employees of another company", async () => {
      prisma.shift.findFirst.mockResolvedValue(null);
      await expect(service.preview('company-a', { shiftId: 'other', userIds: ['u1'] })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.shift.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'other', site: { companyId: 'company-a' } } }),
      );

      prisma.shift.findFirst.mockResolvedValue(target);
      await service.preview('company-a', { shiftId: 'target', userIds: ['u1'] });
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: ['u1'] }, companyId: 'company-a' } }),
      );
    });

    it('returns, per candidate, only the alerts this shift would cause', async () => {
      prisma.shift.findFirst.mockResolvedValue(target);
      prisma.user.findMany.mockResolvedValue([
        { id: 'tired', contractType: 'full_time', weeklyContractHours: null, birthDate: null },
        { id: 'rested', contractType: 'full_time', weeklyContractHours: null, birthDate: null },
      ]);
      prisma.shiftAssignment.findMany.mockResolvedValue([
        // La veille jusqu'à 22:00 : 8 h de repos seulement avant 06:00.
        {
          userId: 'tired',
          shift: { id: 'eve', startsAt: new Date('2026-11-17T13:00:00Z'), endsAt: new Date('2026-11-17T21:00:00Z'), status: 'published', site },
        },
        // Une journée de 12 h la semaine précédente : sans lien avec ce shift.
        {
          userId: 'rested',
          shift: { id: 'long', startsAt: new Date('2026-11-12T06:00:00Z'), endsAt: new Date('2026-11-12T18:00:00Z'), status: 'published', site },
        },
      ]);

      const result = await service.preview('company-a', { shiftId: 'target', userIds: ['tired', 'rested'] });

      expect(result.tired).toEqual([expect.objectContaining({ ruleId: 'daily_rest', shiftIds: ['eve', 'target'] })]);
      expect(result.rested).toEqual([]);
      // Le shift lui-même n'est jamais rechargé comme assignation existante.
      expect(prisma.shiftAssignment.findMany.mock.calls[0][0].where.shiftId).toEqual({ not: 'target' });
    });
  });
});
