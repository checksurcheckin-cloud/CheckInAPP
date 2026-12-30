import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ShiftCoworkersService } from './shift-coworkers.service';

const d = (iso: string) => new Date(iso);
const me = { userId: 'me', companyId: 'company-a', role: 'employee' as const };
const range = { from: '2026-06-01T00:00:00.000Z', to: '2026-06-30T23:59:59.000Z' };

describe('ShiftCoworkersService', () => {
  const mine = [{ id: 'mine', siteId: 'site-1', startsAt: d('2026-06-10T07:00:00Z'), endsAt: d('2026-06-10T15:00:00Z') }];
  const other = (userId: string, start: string, end: string, siteId = 'site-1') => ({
    siteId,
    startsAt: d(start),
    endsAt: d(end),
    roleNeeded: 'Caisse',
    site: { timezone: 'Europe/Brussels' },
    // Champs en trop : ne doivent jamais ressortir dans la réponse.
    assignments: [{ user: { id: userId, firstName: userId, lastName: 'X', email: 'secret@x.be' } }],
  });

  let prisma: { company: { findUniqueOrThrow: jest.Mock }; shift: { findMany: jest.Mock }; absence: { findMany: jest.Mock } };
  let service: ShiftCoworkersService;

  beforeEach(() => {
    prisma = {
      company: { findUniqueOrThrow: jest.fn().mockResolvedValue({ coworkersVisible: true }) },
      shift: { findMany: jest.fn() },
      absence: { findMany: jest.fn().mockResolvedValue([]) },
    };
    service = new ShiftCoworkersService(prisma as unknown as PrismaService);
  });

  it('keeps only colleagues of the same site whose shift overlaps mine', async () => {
    prisma.shift.findMany.mockResolvedValueOnce(mine).mockResolvedValueOnce([
      other('overlap', '2026-06-10T14:00:00Z', '2026-06-10T20:00:00Z'),
      other('just-after', '2026-06-10T15:00:00Z', '2026-06-10T20:00:00Z'),
      other('other-site', '2026-06-10T07:00:00Z', '2026-06-10T15:00:00Z', 'site-2'),
    ]);

    const result = await service.findMine(me, range);

    expect(result).toEqual({
      enabled: true,
      shifts: [
        {
          shiftId: 'mine',
          coworkers: [
            {
              userId: 'overlap',
              firstName: 'overlap',
              lastName: 'X',
              roleNeeded: 'Caisse',
              startsAt: '2026-06-10T14:00:00.000Z',
              endsAt: '2026-06-10T20:00:00.000Z',
            },
          ],
        },
      ],
    });
  });

  it('scopes every query to the company and to published shifts', async () => {
    prisma.shift.findMany.mockResolvedValueOnce(mine).mockResolvedValueOnce([other('a', '2026-06-10T07:00:00Z', '2026-06-10T15:00:00Z')]);

    await service.findMine({ ...me, role: 'manager' }, range);

    const [own, others] = prisma.shift.findMany.mock.calls.map(([args]) => args.where);
    expect(own).toMatchObject({
      site: { companyId: 'company-a' },
      status: 'published',
      assignments: { some: { userId: 'me', status: { not: 'cancelled' } } },
    });
    expect(others).toMatchObject({ site: { companyId: 'company-a' }, status: 'published', siteId: { in: ['site-1'] } });
    expect(prisma.absence.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'company-a', status: 'approved' });
  });

  it('leaves out a colleague on approved leave that day', async () => {
    prisma.shift.findMany.mockResolvedValueOnce(mine).mockResolvedValueOnce([
      other('absent', '2026-06-10T07:00:00Z', '2026-06-10T15:00:00Z'),
      other('back', '2026-06-10T07:00:00Z', '2026-06-10T15:00:00Z'),
    ]);
    prisma.absence.findMany.mockResolvedValue([
      { userId: 'absent', startDate: d('2026-06-10T00:00:00Z'), endDate: d('2026-06-10T00:00:00Z') },
      { userId: 'back', startDate: d('2026-06-08T00:00:00Z'), endDate: d('2026-06-09T00:00:00Z') },
    ]);

    const result = await service.findMine(me, range);

    expect(result.shifts[0].coworkers.map((c) => c.userId)).toEqual(['back']);
  });

  it('returns nothing, and reads no shift, when the company turned it off', async () => {
    prisma.company.findUniqueOrThrow.mockResolvedValue({ coworkersVisible: false });

    await expect(service.findMine(me, range)).resolves.toEqual({ enabled: false, shifts: [] });
    expect(prisma.shift.findMany).not.toHaveBeenCalled();
  });

  it('refuses a period that is too long or reversed', async () => {
    await expect(service.findMine(me, { from: range.from, to: '2026-12-31T00:00:00.000Z' })).rejects.toThrow(BadRequestException);
    await expect(service.findMine(me, { from: range.to, to: range.from })).rejects.toThrow(BadRequestException);
  });
});
