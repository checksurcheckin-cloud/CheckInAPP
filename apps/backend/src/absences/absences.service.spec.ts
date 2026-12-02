import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AbsencesService } from './absences.service';

const D = (date: string) => new Date(`${date}T00:00:00Z`);

describe('AbsencesService', () => {
  const manager = { userId: 'manager-1', companyId: 'company-a', role: 'manager' } as never;
  const employee = { userId: 'emp-1', companyId: 'company-a', role: 'employee' } as never;

  let prisma: {
    user: { findFirst: jest.Mock };
    absence: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
    shiftAssignment: { findMany: jest.Mock };
  };
  let realtime: { emitToCompany: jest.Mock };
  let notifications: { notifyAbsenceDecision: jest.Mock };
  let shifts: { unassign: jest.Mock };
  let service: AbsencesService;

  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-12-02T10:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(() => {
    prisma = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-1' }) },
      absence: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'abs-1', ...data })),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'abs-1', ...data })),
      },
      shiftAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    realtime = { emitToCompany: jest.fn() };
    notifications = { notifyAbsenceDecision: jest.fn() };
    shifts = { unassign: jest.fn() };
    service = new AbsencesService(prisma as never, realtime as never, notifications as never, shifts as never);
  });

  describe('create', () => {
    it('lets a manager record a sickness, approved at once', async () => {
      await service.create(manager, { userId: 'emp-1', type: 'sick', startDate: '2026-12-01', endDate: '2026-12-04' });
      expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { id: 'emp-1', companyId: 'company-a' } });
      expect(prisma.absence.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            companyId: 'company-a',
            userId: 'emp-1',
            status: 'approved',
            startDate: D('2026-12-01'),
            endDate: D('2026-12-04'),
            decidedBy: 'manager-1',
          }),
        }),
      );
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'absences:changed');
    });

    it('turns an employee leave into a request, for themselves only', async () => {
      await service.create(employee, { type: 'annual_leave', startDate: '2026-12-21', endDate: '2026-12-24' });
      expect(prisma.absence.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ userId: 'emp-1', status: 'requested', requestedBy: 'emp-1' }) }),
      );

      await expect(
        service.create(employee, { userId: 'emp-2', type: 'annual_leave', startDate: '2026-12-21', endDate: '2026-12-24' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('never lets an employee declare a sickness, nor request a past leave', async () => {
      await expect(
        service.create(employee, { type: 'sick', startDate: '2026-12-02', endDate: '2026-12-02' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.create(employee, { type: 'annual_leave', startDate: '2026-11-30', endDate: '2026-12-03' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an employee of another company, an inverted period and an overlap', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.create(manager, { userId: 'emp-of-b', type: 'sick', startDate: '2026-12-01', endDate: '2026-12-02' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      await expect(
        service.create(manager, { userId: 'emp-1', type: 'sick', startDate: '2026-12-05', endDate: '2026-12-01' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      prisma.absence.findFirst.mockResolvedValueOnce({ type: 'annual_leave', startDate: D('2026-12-03'), endDate: D('2026-12-10') });
      await expect(
        service.create(manager, { userId: 'emp-1', type: 'sick', startDate: '2026-12-01', endDate: '2026-12-04' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.absence.create).not.toHaveBeenCalled();
    });
  });

  it('approves a pending request and tells the employee', async () => {
    prisma.absence.findFirst
      .mockResolvedValueOnce({ id: 'abs-1', userId: 'emp-1', type: 'annual_leave', status: 'requested', startDate: D('2026-12-21'), endDate: D('2026-12-24') })
      .mockResolvedValueOnce(null);
    await service.decide(manager, 'abs-1', true);
    expect(prisma.absence.findFirst.mock.calls[0][0]).toEqual({ where: { id: 'abs-1', companyId: 'company-a' } });
    expect(prisma.absence.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'approved', decidedBy: 'manager-1' }) }),
    );
    expect(notifications.notifyAbsenceDecision).toHaveBeenCalledWith('emp-1', true, 'Congé annuel', 'du 21 au 24 déc.');
  });

  it('lets an employee cancel only their own pending request', async () => {
    prisma.absence.findFirst.mockResolvedValueOnce({ id: 'abs-1', userId: 'emp-1', status: 'approved' });
    await expect(service.cancel(employee, 'abs-1')).rejects.toBeInstanceOf(BadRequestException);

    prisma.absence.findFirst.mockResolvedValueOnce({ id: 'abs-2', userId: 'emp-2', status: 'requested' });
    await expect(service.cancel(employee, 'abs-2')).rejects.toBeInstanceOf(NotFoundException);

    prisma.absence.findFirst.mockResolvedValueOnce({ id: 'abs-3', userId: 'emp-1', status: 'requested' });
    await service.cancel(employee, 'abs-3');
    expect(prisma.absence.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'cancelled' } }));
  });

  it('puts back on the market only the shifts that fall in the absence (site-local day)', async () => {
    prisma.absence.findFirst.mockResolvedValue({
      id: 'abs-1',
      userId: 'emp-1',
      status: 'approved',
      startDate: D('2026-12-03'),
      endDate: D('2026-12-04'),
    });
    const site = { name: 'Ixelles', timezone: 'Europe/Brussels' };
    prisma.shiftAssignment.findMany.mockResolvedValue([
      // 3 déc. 00:30 à Bruxelles (2 déc. 23:30 UTC) : dans l'absence.
      { shift: { id: 'in-1', siteId: 's', startsAt: new Date('2026-12-02T23:30:00Z'), endsAt: new Date('2026-12-03T06:00:00Z'), status: 'published', roleNeeded: null, site } },
      { shift: { id: 'in-2', siteId: 's', startsAt: new Date('2026-12-04T08:00:00Z'), endsAt: new Date('2026-12-04T12:00:00Z'), status: 'draft', roleNeeded: null, site } },
      // 5 déc. : le lendemain de l'absence.
      { shift: { id: 'out', siteId: 's', startsAt: new Date('2026-12-05T08:00:00Z'), endsAt: new Date('2026-12-05T12:00:00Z'), status: 'published', roleNeeded: null, site } },
    ]);
    shifts.unassign.mockRejectedValueOnce(new Error('Ce shift est terminé')).mockResolvedValueOnce({});

    const result = await service.releaseShifts('company-a', 'abs-1');

    expect(shifts.unassign.mock.calls.map((c) => c[1])).toEqual(['in-1', 'in-2']);
    expect(shifts.unassign).toHaveBeenCalledWith('company-a', 'in-2', { keepOnMarket: true });
    expect(result).toEqual({ released: 1, failed: [{ shiftId: 'in-1', reason: 'Ce shift est terminé' }] });
  });
});
