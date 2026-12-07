import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { ShiftsService } from './shifts.service';
import { StaffingNeedsService } from '../staffing-needs/staffing-needs.service';

describe('ShiftsService', () => {
  let service: ShiftsService;
  let realtime: { emitToCompany: jest.Mock };
  let notifications: {
    notifyShiftAssigned: jest.Mock;
    notifyApplicationAccepted: jest.Mock;
    notifyOpenShiftAvailable: jest.Mock;
    notifySwapAvailable: jest.Mock;
  };
  let prisma: {
    site: { findFirst: jest.Mock; count: jest.Mock; findMany: jest.Mock };
    user: { findFirst: jest.Mock; count: jest.Mock };
    availability: { findFirst: jest.Mock };
    absence: { findFirst: jest.Mock; findMany: jest.Mock };
    shift: { create: jest.Mock; findMany: jest.Mock; findFirst: jest.Mock; update: jest.Mock; delete: jest.Mock };
    shiftAssignment: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      deleteMany: jest.Mock;
    };
    shiftOffer: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      deleteMany: jest.Mock;
    };
    shiftOfferCandidate: {
      create: jest.Mock;
      findFirst: jest.Mock;
      deleteMany: jest.Mock;
    };
    shiftApplication: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      deleteMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  // Les fixtures utilisent des dates fixes (juin-septembre 2026) : on fige
  // l'horloge avant elles pour qu'aucun shift ne soit "terminé" (décision
  // #32), sauf dans les tests qui avancent l'heure exprès. Seul Date est
  // simulé, pas les timers.
  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date('2026-05-01T00:00:00.000Z'),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
    });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(async () => {
    prisma = {
      site: { findFirst: jest.fn(), count: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      user: { findFirst: jest.fn(), count: jest.fn() },
      availability: { findFirst: jest.fn() },
      absence: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      shift: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      shiftAssignment: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
      shiftOffer: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
      shiftOfferCandidate: {
        create: jest.fn(),
        findFirst: jest.fn(),
        deleteMany: jest.fn(),
      },
      shiftApplication: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    realtime = { emitToCompany: jest.fn() };
    notifications = {
      notifyShiftAssigned: jest.fn(),
      notifyApplicationAccepted: jest.fn(),
      notifyOpenShiftAvailable: jest.fn(),
      notifySwapAvailable: jest.fn(),
    };

    const module = await Test.createTestingModule({
      providers: [
        ShiftsService,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: realtime },
        { provide: NotificationsService, useValue: notifications },
        // Mode libre par défaut : le contrôle des besoins est testé à part.
        { provide: StaffingNeedsService, useValue: { ensureShiftMatchesNeed: jest.fn() } },
      ],
    }).compile();

    service = module.get(ShiftsService);
  });

  describe('unassign', () => {
    const published = {
      id: 'shift-1',
      siteId: 'site-1',
      status: 'published',
      startsAt: new Date('2026-06-10T08:00:00.000Z'),
      endsAt: new Date('2026-06-10T12:00:00.000Z'),
      assignments: [{ id: 'assignment-1', userId: 'user-1', status: 'offered', offers: [{ id: 'offer-1' }] }],
    };

    it('only touches a shift of the caller company', async () => {
      prisma.shift.findFirst.mockResolvedValue(null);
      await expect(service.unassign('company-a', 'shift-of-b', { keepOnMarket: true })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.shift.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'shift-of-b', site: { companyId: 'company-a' } } }),
      );
    });

    it('puts a published shift back on the market, clearing its swap offers', async () => {
      prisma.shift.findFirst.mockResolvedValue(published);

      const result = await service.unassign('company-a', 'shift-1', { keepOnMarket: true });

      expect(prisma.shiftOfferCandidate.deleteMany).toHaveBeenCalledWith({ where: { offerId: { in: ['offer-1'] } } });
      expect(prisma.shiftOffer.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['offer-1'] } } });
      expect(prisma.shiftAssignment.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['assignment-1'] } } });
      expect(prisma.shift.update).not.toHaveBeenCalled();
      expect(result).toEqual({ status: 'published', onMarket: true });
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'shifts:changed');
      expect(notifications.notifyOpenShiftAvailable).toHaveBeenCalledWith('company-a', 'shift-1');
    });

    it('turns a published shift back into a draft when it should not go on the market', async () => {
      prisma.shift.findFirst.mockResolvedValue(published);

      const result = await service.unassign('company-a', 'shift-1', { keepOnMarket: false });

      expect(prisma.shift.update).toHaveBeenCalledWith({ where: { id: 'shift-1' }, data: { status: 'draft' } });
      expect(result).toEqual({ status: 'draft', onMarket: false });
      expect(notifications.notifyOpenShiftAvailable).not.toHaveBeenCalled();
    });

    it('refuses a shift without holder or already ended', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...published, assignments: [] });
      await expect(service.unassign('company-a', 'shift-1', { keepOnMarket: true })).rejects.toBeInstanceOf(
        ConflictException,
      );

      prisma.shift.findFirst.mockResolvedValue({
        ...published,
        startsAt: new Date('2026-04-01T08:00:00.000Z'),
        endsAt: new Date('2026-04-01T12:00:00.000Z'),
      });
      await expect(service.unassign('company-a', 'shift-1', { keepOnMarket: true })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.shiftAssignment.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('scopes an employee to shifts where they have an assignment', async () => {
      prisma.shift.findMany.mockResolvedValue([]);

      await service.findAll({ userId: 'user-1', companyId: 'company-a', role: 'employee' }, {});

      const call = prisma.shift.findMany.mock.calls[0][0];
      expect(call.where.assignments).toEqual({ some: { userId: 'user-1' } });
      expect(call.include.assignments.where).toEqual({ userId: 'user-1' });
    });

    it('hides draft shifts from an employee even if they are already assigned', async () => {
      prisma.shift.findMany.mockResolvedValue([]);

      await service.findAll({ userId: 'user-1', companyId: 'company-a', role: 'employee' }, {});

      const call = prisma.shift.findMany.mock.calls[0][0];
      expect(call.where.status).toBe('published');
    });

    it('lets a manager see every shift in the company, drafts included, with all assignments', async () => {
      prisma.shift.findMany.mockResolvedValue([]);

      await service.findAll({ userId: 'manager-1', companyId: 'company-a', role: 'manager' }, {});

      const call = prisma.shift.findMany.mock.calls[0][0];
      expect(call.where.assignments).toBeUndefined();
      expect(call.where.status).toBeUndefined();
      expect(call.include.assignments.where).toBeUndefined();
      expect(call.where.site).toEqual({ companyId: 'company-a' });
    });

    it('with mine=true, scopes a manager like an employee: own published shifts only (mobile app)', async () => {
      prisma.shift.findMany.mockResolvedValue([]);

      await service.findAll({ userId: 'manager-1', companyId: 'company-a', role: 'manager' }, { mine: 'true' });

      const call = prisma.shift.findMany.mock.calls[0][0];
      expect(call.where.assignments).toEqual({ some: { userId: 'manager-1' } });
      expect(call.where.status).toBe('published');
      expect(call.include.assignments.where).toEqual({ userId: 'manager-1' });
    });
  });

  describe('findOneFor', () => {
    it("gives an employee only their own published shift, never a colleague's or a draft", async () => {
      prisma.shift.findFirst.mockResolvedValue(null);
      const employee = { userId: 'user-1', companyId: 'company-a', role: 'employee' };

      await expect(service.findOneFor(employee, 'shift-1')).rejects.toThrow(NotFoundException);

      const { where, include } = prisma.shift.findFirst.mock.calls[0][0];
      expect(where).toEqual({
        id: 'shift-1',
        site: { companyId: 'company-a' },
        assignments: { some: { userId: 'user-1' } },
        status: 'published',
      });
      expect(include.assignments.where).toEqual({ userId: 'user-1' });
    });

    it('lets a manager read any shift of the company', async () => {
      prisma.shift.findFirst.mockResolvedValue({ id: 'shift-1' });

      await service.findOneFor({ userId: 'm', companyId: 'company-a', role: 'manager' }, 'shift-1');

      expect(prisma.shift.findFirst.mock.calls[0][0].where).toEqual({ id: 'shift-1', site: { companyId: 'company-a' } });
    });
  });

  describe('create', () => {
    it('refuses to create a shift on a site from another company', async () => {
      prisma.site.findFirst.mockResolvedValue(null);

      await expect(
        service.create('company-a', 'manager-1', {
          siteId: 'site-of-company-b',
          startsAt: '2026-09-01T08:00:00.000Z',
          endsAt: '2026-09-01T16:00:00.000Z',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.shift.create).not.toHaveBeenCalled();
    });

    it('rejects a shift whose end is before its start', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1', companyId: 'company-a' });

      await expect(
        service.create('company-a', 'manager-1', {
          siteId: 'site-1',
          startsAt: '2026-09-02T04:00:00.000Z',
          endsAt: '2026-09-01T12:00:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.shift.create).not.toHaveBeenCalled();
    });

    it('rejects a shift whose end equals its start', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1', companyId: 'company-a' });

      await expect(
        service.create('company-a', 'manager-1', {
          siteId: 'site-1',
          startsAt: '2026-09-01T08:00:00.000Z',
          endsAt: '2026-09-01T08:00:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.shift.create).not.toHaveBeenCalled();
    });

    it('does not emit a realtime event — creating a draft is planning prep, not a publish', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1', companyId: 'company-a' });
      prisma.shift.create.mockResolvedValue({ id: 'shift-1' });

      await service.create('company-a', 'manager-1', {
        siteId: 'site-1',
        startsAt: '2026-09-01T08:00:00.000Z',
        endsAt: '2026-09-01T16:00:00.000Z',
      });

      expect(realtime.emitToCompany).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    const existingShift = {
      id: 'shift-1',
      startsAt: new Date('2026-09-01T08:00:00.000Z'),
      endsAt: new Date('2026-09-01T16:00:00.000Z'),
      assignments: [],
    };

    it('rejects moving endsAt before the existing startsAt (only endsAt provided)', async () => {
      prisma.shift.findFirst.mockResolvedValue(existingShift);

      await expect(
        service.update('company-a', 'shift-1', { endsAt: '2026-08-31T00:00:00.000Z' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it('rejects moving startsAt past the existing endsAt (only startsAt provided)', async () => {
      prisma.shift.findFirst.mockResolvedValue(existingShift);

      await expect(
        service.update('company-a', 'shift-1', { startsAt: '2026-09-02T00:00:00.000Z' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it('rejects a full reschedule (startsAt + endsAt) landing on an inverted range', async () => {
      prisma.shift.findFirst.mockResolvedValue(existingShift);

      await expect(
        service.update('company-a', 'shift-1', {
          startsAt: '2026-09-02T04:00:00.000Z',
          endsAt: '2026-09-01T12:00:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it('accepts a valid reschedule that shifts both boundaries by the same amount', async () => {
      prisma.shift.findFirst.mockResolvedValue(existingShift);
      prisma.shift.update.mockResolvedValue({ id: 'shift-1' });

      await service.update('company-a', 'shift-1', {
        startsAt: '2026-09-02T08:00:00.000Z',
        endsAt: '2026-09-02T16:00:00.000Z',
      });

      expect(prisma.shift.update).toHaveBeenCalledWith({
        where: { id: 'shift-1' },
        data: {
          startsAt: new Date('2026-09-02T08:00:00.000Z'),
          endsAt: new Date('2026-09-02T16:00:00.000Z'),
        },
      });
    });

    it('does not emit a realtime event for a plain field edit on a draft', async () => {
      prisma.shift.findFirst.mockResolvedValue(existingShift);
      prisma.shift.update.mockResolvedValue({ id: 'shift-1' });

      await service.update('company-a', 'shift-1', { roleNeeded: 'Serveur' });

      expect(realtime.emitToCompany).not.toHaveBeenCalled();
    });

    it('emits a realtime event only when the shift is explicitly published', async () => {
      prisma.shift.findFirst.mockResolvedValue(existingShift);
      prisma.shift.update.mockResolvedValue({ id: 'shift-1', status: 'published' });

      await service.update('company-a', 'shift-1', { status: 'published' });

      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'shifts:changed');
    });
  });

  describe('remove', () => {
    it('refuses to delete a shift from another company', async () => {
      prisma.shift.findFirst.mockResolvedValue(null);

      await expect(service.remove('company-a', 'shift-of-company-b')).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.shift.delete).not.toHaveBeenCalled();
    });

    it('cascades through offers and assignments before deleting the shift (avoids the FK violation)', async () => {
      prisma.shift.findFirst.mockResolvedValue({
        id: 'shift-1',
        endsAt: new Date('2026-09-01T16:00:00.000Z'),
        assignments: [],
      });
      prisma.shiftAssignment.findMany.mockResolvedValue([{ id: 'assignment-1' }, { id: 'assignment-2' }]);
      prisma.shiftOffer.deleteMany.mockResolvedValue({ count: 0 });
      prisma.shiftAssignment.deleteMany.mockResolvedValue({ count: 2 });
      prisma.shift.delete.mockResolvedValue({ id: 'shift-1' });

      await service.remove('company-a', 'shift-1');

      expect(prisma.shiftOffer.deleteMany).toHaveBeenCalledWith({
        where: { shiftAssignmentId: { in: ['assignment-1', 'assignment-2'] } },
      });
      expect(prisma.shiftApplication.deleteMany).toHaveBeenCalledWith({ where: { shiftId: 'shift-1' } });
      expect(prisma.shiftAssignment.deleteMany).toHaveBeenCalledWith({ where: { shiftId: 'shift-1' } });
      expect(prisma.shift.delete).toHaveBeenCalledWith({ where: { id: 'shift-1' } });
      expect(realtime.emitToCompany).not.toHaveBeenCalled();
    });
  });

  describe('assign', () => {
    const shift1 = {
      id: 'shift-1',
      startsAt: new Date('2026-09-01T08:00:00.000Z'),
      endsAt: new Date('2026-09-01T16:00:00.000Z'),
      assignments: [],
    };

    // Par défaut, l'employé est disponible toute la journée — les tests
    // ciblant une autre règle (chevauchement, entreprise...) n'ont pas à se
    // soucier de la disponibilité ; les tests dédiés ci-dessous l'écrasent.
    // Site en UTC par défaut pour que les heures des mocks se lisent
    // directement ; les tests de fuseau ci-dessous renvoient un autre tz.
    beforeEach(() => {
      prisma.site.findFirst.mockResolvedValue({ timezone: 'UTC' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: true,
        startTime: '00:00',
        endTime: '23:59',
        specificDate: null,
      });
    });

    it('refuses to assign a user from another company', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.assign('company-a', 'shift-1', { userId: 'user-of-company-b' }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('rejects assigning a second employee to a shift that already has one', async () => {
      prisma.shift.findFirst.mockResolvedValue({
        ...shift1,
        assignments: [{ id: 'assignment-existing', userId: 'user-1', status: 'assigned' }],
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-2' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('allows assigning when the only existing assignment was cancelled', async () => {
      prisma.shift.findFirst.mockResolvedValue({
        ...shift1,
        assignments: [{ id: 'assignment-old', userId: 'user-1', status: 'cancelled' }],
      });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-2' });
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-new' });

      await service.assign('company-a', 'shift-1', { userId: 'user-2' });

      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'shift-1', userId: 'user-2', status: 'assigned', fromMarket: false },
      });
    });

    it('rejects assigning an employee who already has an overlapping shift', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-conflict',
        shift: {
          startsAt: new Date('2026-09-01T14:00:00.000Z'),
          endsAt: new Date('2026-09-01T22:00:00.000Z'),
        },
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-1' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('assigns successfully when the employee has no overlapping shift', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.assign('company-a', 'shift-1', { userId: 'user-1' });

      expect(prisma.shiftAssignment.findFirst).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          status: { not: 'cancelled' },
          shiftId: { not: 'shift-1' },
          shift: { startsAt: { lt: shift1.endsAt }, endsAt: { gt: shift1.startsAt } },
        },
        include: { shift: true },
      });
      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'shift-1', userId: 'user-1', status: 'assigned', fromMarket: false },
      });
      expect(realtime.emitToCompany).not.toHaveBeenCalled();
    });

    it('refuses an employee on approved absence that day (sickness, leave…)', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.absence.findFirst.mockResolvedValue({
        type: 'sick',
        startDate: new Date('2026-08-31T00:00:00Z'),
        endDate: new Date('2026-09-02T00:00:00Z'),
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-1' })).rejects.toThrow(
        'Cet employé est absent (maladie) du 31 août au 2 sept.',
      );
      expect(prisma.absence.findFirst).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          status: 'approved',
          startDate: { lte: new Date('2026-09-01T00:00:00Z') },
          endDate: { gte: new Date('2026-09-01T00:00:00Z') },
        },
      });
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('allows assigning when the employee has declared no availability at all for that day (available by default)', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.assign('company-a', 'shift-1', { userId: 'user-1' });

      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'shift-1', userId: 'user-1', status: 'assigned', fromMarket: false },
      });
    });

    it('blocks assigning when the employee marked that day as fully unavailable (no range specified)', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: false,
        startTime: '00:00',
        endTime: '23:59',
        specificDate: null,
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-1' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('blocks assigning when the shift overlaps a narrowed unavailability range', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1); // 08:00 -> 16:00
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: false,
        startTime: '09:00',
        endTime: '11:00',
        specificDate: null,
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-1' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('allows assigning when the shift falls outside a narrowed unavailability range', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1); // 08:00 -> 16:00
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: false,
        startTime: '17:00',
        endTime: '19:00',
        specificDate: null,
      });
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.assign('company-a', 'shift-1', { userId: 'user-1' });

      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'shift-1', userId: 'user-1', status: 'assigned', fromMarket: false },
      });
    });

    it("blocks assigning when the shift falls outside the employee's declared hours", async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1); // 08:00 -> 16:00
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: true,
        startTime: '09:00',
        endTime: '12:00',
        specificDate: null,
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-1' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it("allows assigning when the shift falls within the employee's declared hours", async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1); // 08:00 -> 16:00
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: true,
        startTime: '07:00',
        endTime: '17:00',
        specificDate: null,
      });
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.assign('company-a', 'shift-1', { userId: 'user-1' });

      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'shift-1', userId: 'user-1', status: 'assigned', fromMarket: false },
      });
    });

    it('prefers a specific-date availability over a recurring one for the same day, without even checking the recurring one', async () => {
      prisma.shift.findFirst.mockResolvedValue(shift1);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValueOnce({
        isAvailable: false,
        startTime: '09:00',
        endTime: '17:00',
        specificDate: shift1.startsAt,
      });

      await expect(service.assign('company-a', 'shift-1', { userId: 'user-1' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.availability.findFirst).toHaveBeenCalledTimes(1);
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    // ---- Comparaison disponibilité <-> shift dans le fuseau du site ----
    // Le shift est stocké en UTC, l'Availability déclarée en heure locale.

    it('compares against the site timezone, not UTC, when checking declared hours', async () => {
      // 06:00–14:00 UTC = 08:00–16:00 heure de Bruxelles (CEST, UTC+2).
      prisma.shift.findFirst.mockResolvedValue({
        id: 'shift-tz',
        siteId: 'site-1',
        startsAt: new Date('2026-06-01T06:00:00.000Z'),
        endsAt: new Date('2026-06-01T14:00:00.000Z'),
        assignments: [],
      });
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Brussels' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: true,
        startTime: '08:00',
        endTime: '16:00',
        specificDate: null,
      });
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-tz' });

      // Sans conversion de fuseau, 06:00 UTC < 08:00 aurait été rejeté à tort.
      await service.assign('company-a', 'shift-tz', { userId: 'user-1' });

      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'shift-tz', userId: 'user-1', status: 'assigned', fromMarket: false },
      });
    });

    it('still blocks a shift that runs past the declared hours once converted to the site timezone', async () => {
      // 08:00–16:00 UTC = 10:00–18:00 heure de Bruxelles ; dispo jusqu'à 16:00 locale.
      prisma.shift.findFirst.mockResolvedValue({
        id: 'shift-tz',
        siteId: 'site-1',
        startsAt: new Date('2026-06-01T08:00:00.000Z'),
        endsAt: new Date('2026-06-01T16:00:00.000Z'),
        assignments: [],
      });
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Brussels' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue({
        isAvailable: true,
        startTime: '08:00',
        endTime: '16:00',
        specificDate: null,
      });

      // Sans conversion, 16:00 UTC <= 16:00 aurait été accepté à tort.
      await expect(service.assign('company-a', 'shift-tz', { userId: 'user-1' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('looks up the recurring availability for the site-local weekday of an evening shift', async () => {
      // 23:00 UTC dimanche 7 juin = 01:00 lundi 8 juin heure de Bruxelles.
      prisma.shift.findFirst.mockResolvedValue({
        id: 'shift-night',
        siteId: 'site-1',
        startsAt: new Date('2026-06-07T23:00:00.000Z'),
        endsAt: new Date('2026-06-08T02:00:00.000Z'),
        assignments: [],
      });
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Brussels' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.availability.findFirst.mockResolvedValue(null); // aucune déclaration -> disponible par défaut
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.assign('company-a', 'shift-night', { userId: 'user-1' });

      // lundi = 0 (heure locale), et pas dimanche = 6 (date UTC).
      expect(prisma.availability.findFirst).toHaveBeenLastCalledWith({
        where: { userId: 'user-1', dayOfWeek: 0, specificDate: null },
      });
    });
  });

  const SWAP_START = new Date('2026-09-02T08:00:00.000Z');
  const SWAP_END = new Date('2026-09-02T12:00:00.000Z');

  describe('listOpenOffers', () => {
    it('hides market entries on a day the caller is on approved absence', async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([
        {
          id: 'offer-1',
          offeredBy: 'colleague-2',
          createdAt: new Date('2026-09-01T10:00:00.000Z'),
          shiftAssignment: { shiftId: 'shift-9', shift: { id: 'shift-9', siteId: 'site-1', startsAt: SWAP_START, endsAt: SWAP_END } },
          candidates: [],
        },
      ]);
      prisma.absence.findMany.mockResolvedValue([
        { startDate: new Date('2026-09-02T00:00:00Z'), endDate: new Date('2026-09-03T00:00:00Z') },
      ]);
      prisma.site.findMany.mockResolvedValue([{ id: 'site-1', timezone: 'Europe/Brussels' }]);

      expect(await service.listOpenOffers('company-a', 'user-1')).toEqual([]);
      expect(prisma.absence.findMany.mock.calls[0][0].where).toMatchObject({ userId: 'user-1', status: 'approved' });
    });

    it("returns other colleagues' open offers in the company, mapped for the marketplace, with hasApplied", async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([
        {
          id: 'offer-1',
          offeredBy: 'colleague-2',
          createdAt: new Date('2026-09-01T10:00:00.000Z'),
          shiftAssignment: {
            shiftId: 'shift-9',
            shift: { id: 'shift-9', siteId: 'site-1', startsAt: SWAP_START, endsAt: SWAP_END },
          },
          candidates: [{ id: 'candidate-1', offerId: 'offer-1', userId: 'user-1' }],
        },
      ]);

      const result = await service.listOpenOffers('company-a', 'user-1');

      expect(prisma.shiftOffer.findMany).toHaveBeenCalledWith({
        where: {
          status: 'open',
          offeredBy: { not: 'user-1' },
          shiftAssignment: { shift: { site: { companyId: 'company-a' }, endsAt: { gt: new Date('2026-05-01T00:00:00.000Z') } } },
        },
        include: {
          shiftAssignment: { include: { shift: true } },
          candidates: { where: { userId: 'user-1' } },
        },
        orderBy: { createdAt: 'asc' },
      });
      expect(result).toEqual([
        {
          kind: 'swap',
          id: 'offer-1',
          shiftId: 'shift-9',
          shift: { id: 'shift-9', siteId: 'site-1', startsAt: SWAP_START, endsAt: SWAP_END },
          offeredBy: 'colleague-2',
          createdAt: new Date('2026-09-01T10:00:00.000Z'),
          hasApplied: true,
        },
      ]);
    });
  });

  describe('listPendingOffersForManager', () => {
    it('returns every open offer in the company with its candidates, even when empty', async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([
        {
          id: 'offer-1',
          offeredBy: 'colleague-1',
          createdAt: new Date('2026-09-01T10:00:00.000Z'),
          shiftAssignment: {
            shiftId: 'shift-9',
            shift: { id: 'shift-9', siteId: 'site-1', startsAt: SWAP_START, endsAt: SWAP_END },
          },
          candidates: [],
        },
      ]);

      const result = await service.listPendingOffersForManager('company-a');

      expect(prisma.shiftOffer.findMany).toHaveBeenCalledWith({
        where: {
          status: 'open',
          shiftAssignment: { shift: { site: { companyId: 'company-a' } } },
        },
        include: {
          shiftAssignment: { include: { shift: true } },
          candidates: { orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
      });
      expect(result).toEqual([
        {
          kind: 'swap',
          id: 'offer-1',
          shiftId: 'shift-9',
          shift: { id: 'shift-9', siteId: 'site-1', startsAt: SWAP_START, endsAt: SWAP_END },
          offeredBy: 'colleague-1',
          createdAt: new Date('2026-09-01T10:00:00.000Z'),
          candidates: [],
        },
      ]);
    });
  });

  describe('offerAssignment', () => {
    it('rejects an employee offering an assignment that is not theirs', async () => {
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-1',
        userId: 'user-1',
        status: 'assigned',
      });

      await expect(
        service.offerAssignment(
          'company-a',
          { userId: 'user-2', companyId: 'company-a', role: 'employee' },
          'assignment-1',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.shiftOffer.create).not.toHaveBeenCalled();
    });

    it('rejects offering an assignment that is not in "assigned" status', async () => {
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-1',
        userId: 'user-1',
        status: 'offered',
      });

      await expect(
        service.offerAssignment(
          'company-a',
          { userId: 'user-1', companyId: 'company-a', role: 'employee' },
          'assignment-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates an open offer and flips the assignment to offered', async () => {
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-1',
        userId: 'user-1',
        status: 'assigned',
        shift: { endsAt: new Date('2026-09-01T16:00:00.000Z') },
      });
      prisma.shiftOffer.create.mockResolvedValue({ id: 'offer-1', status: 'open' });
      prisma.shiftAssignment.update.mockResolvedValue({ id: 'assignment-1', status: 'offered' });

      const result = await service.offerAssignment(
        'company-a',
        { userId: 'user-1', companyId: 'company-a', role: 'employee' },
        'assignment-1',
      );

      expect(result).toEqual({ id: 'offer-1', status: 'open' });
      expect(prisma.shiftOffer.create).toHaveBeenCalledWith({
        data: { shiftAssignmentId: 'assignment-1', offeredBy: 'user-1', status: 'open' },
      });
      expect(prisma.shiftAssignment.update).toHaveBeenCalledWith({
        where: { id: 'assignment-1' },
        data: { status: 'offered' },
      });
    });
  });

  describe('acceptOffer', () => {
    const shiftAssignment1 = {
      shiftId: 'shift-1',
      shift: {
        startsAt: new Date('2026-09-01T08:00:00.000Z'),
        endsAt: new Date('2026-09-01T16:00:00.000Z'),
      },
    };

    it('rejects a colleague accepting their own offer', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        offeredBy: 'user-1',
        status: 'open',
        shiftAssignmentId: 'assignment-1',
        requiresManagerApproval: true,
        shiftAssignment: shiftAssignment1,
      });

      await expect(
        service.acceptOffer(
          'company-a',
          { userId: 'user-1', companyId: 'company-a', role: 'employee' },
          'offer-1',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.shiftOfferCandidate.create).not.toHaveBeenCalled();
    });

    it('rejects accepting an offer that is no longer open', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        offeredBy: 'user-1',
        status: 'approved',
        shiftAssignmentId: 'assignment-1',
        requiresManagerApproval: true,
        shiftAssignment: shiftAssignment1,
      });

      await expect(
        service.acceptOffer(
          'company-a',
          { userId: 'user-2', companyId: 'company-a', role: 'employee' },
          'offer-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a colleague who already candidated for this offer', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        offeredBy: 'user-1',
        status: 'open',
        shiftAssignmentId: 'assignment-1',
        requiresManagerApproval: true,
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue({ id: 'candidate-1', offerId: 'offer-1', userId: 'user-2' });

      await expect(
        service.acceptOffer(
          'company-a',
          { userId: 'user-2', companyId: 'company-a', role: 'employee' },
          'offer-1',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.shiftOfferCandidate.create).not.toHaveBeenCalled();
    });

    it('rejects accepting when the colleague already has an overlapping shift', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        offeredBy: 'user-1',
        status: 'open',
        shiftAssignmentId: 'assignment-1',
        requiresManagerApproval: true,
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-conflict',
        shift: {
          startsAt: new Date('2026-09-01T14:00:00.000Z'),
          endsAt: new Date('2026-09-01T22:00:00.000Z'),
        },
      });

      await expect(
        service.acceptOffer(
          'company-a',
          { userId: 'user-2', companyId: 'company-a', role: 'employee' },
          'offer-1',
        ),
      ).rejects.toThrow(ConflictException);
      expect(prisma.shiftOfferCandidate.create).not.toHaveBeenCalled();
    });

    it('records a candidacy without changing the offer or the assignment — several colleagues can candidate', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        offeredBy: 'user-1',
        status: 'open',
        shiftAssignmentId: 'assignment-1',
        requiresManagerApproval: true,
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftOfferCandidate.create.mockResolvedValue({ id: 'candidate-1', offerId: 'offer-1', userId: 'user-2' });

      const result = await service.acceptOffer(
        'company-a',
        { userId: 'user-2', companyId: 'company-a', role: 'employee' },
        'offer-1',
      );

      expect(prisma.shiftOfferCandidate.create).toHaveBeenCalledWith({
        data: { offerId: 'offer-1', userId: 'user-2' },
      });
      expect(prisma.shiftAssignment.update).not.toHaveBeenCalled();
      expect(prisma.shiftOffer.update).not.toHaveBeenCalled();
      expect(result).toEqual({ id: 'candidate-1', offerId: 'offer-1', userId: 'user-2' });
    });
  });

  describe('approveOffer', () => {
    const shiftAssignment1 = {
      shiftId: 'shift-1',
      shift: {
        startsAt: new Date('2026-09-01T08:00:00.000Z'),
        endsAt: new Date('2026-09-01T16:00:00.000Z'),
      },
    };

    it('refuses to approve an offer that is not open', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'approved',
        requiresManagerApproval: true,
        acceptedBy: 'user-2',
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: shiftAssignment1,
      });

      await expect(service.approveOffer('company-a', 'offer-1', { userId: 'user-2' })).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.shiftAssignment.update).not.toHaveBeenCalled();
    });

    it("refuses to approve a user who hasn't candidated for this offer", async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'open',
        requiresManagerApproval: true,
        acceptedBy: null,
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue(null);

      await expect(service.approveOffer('company-a', 'offer-1', { userId: 'user-2' })).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.shiftAssignment.update).not.toHaveBeenCalled();
    });

    it('rejects approving when the chosen candidate now has an overlapping shift', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'open',
        requiresManagerApproval: true,
        acceptedBy: null,
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue({ id: 'candidate-1', offerId: 'offer-1', userId: 'user-2' });
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-conflict',
        shift: {
          startsAt: new Date('2026-09-01T14:00:00.000Z'),
          endsAt: new Date('2026-09-01T22:00:00.000Z'),
        },
      });

      await expect(service.approveOffer('company-a', 'offer-1', { userId: 'user-2' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.shiftAssignment.update).not.toHaveBeenCalled();
    });

    it('reassigns the shift to the chosen candidate, confirms it, and clears the remaining candidacies', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'open',
        requiresManagerApproval: true,
        acceptedBy: null,
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue({ id: 'candidate-1', offerId: 'offer-1', userId: 'user-2' });
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftOfferCandidate.deleteMany.mockResolvedValue({ count: 2 });
      prisma.shiftAssignment.update.mockResolvedValue({ id: 'assignment-1', status: 'confirmed' });
      prisma.shiftOffer.update.mockResolvedValue({ id: 'offer-1', status: 'approved' });

      await service.approveOffer('company-a', 'offer-1', { userId: 'user-2' });

      expect(prisma.shiftOfferCandidate.deleteMany).toHaveBeenCalledWith({ where: { offerId: 'offer-1' } });
      expect(prisma.shiftAssignment.update).toHaveBeenCalledWith({
        where: { id: 'assignment-1' },
        data: { userId: 'user-2', status: 'confirmed', fromMarket: true },
      });
      expect(prisma.shiftOffer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: expect.objectContaining({ acceptedBy: 'user-2', status: 'approved' }),
      });
    });

    it('blocks approving an offer from another company', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue(null);

      await expect(
        service.approveOffer('company-a', 'offer-of-company-b', { userId: 'user-2' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('rejectOffer', () => {
    const shiftAssignment1 = {
      shiftId: 'shift-1',
      shift: {
        startsAt: new Date('2026-09-01T08:00:00.000Z'),
        endsAt: new Date('2026-09-01T16:00:00.000Z'),
      },
    };

    it('refuses to reject an offer that is not open', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'approved',
        requiresManagerApproval: true,
        acceptedBy: 'user-2',
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: shiftAssignment1,
      });

      await expect(service.rejectOffer('company-a', 'offer-1')).rejects.toThrow(BadRequestException);
      expect(prisma.shiftAssignment.update).not.toHaveBeenCalled();
    });

    it('reverts the assignment to the original owner, marks the offer rejected, and clears candidacies', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'open',
        requiresManagerApproval: true,
        acceptedBy: null,
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: shiftAssignment1,
      });
      prisma.shiftOfferCandidate.deleteMany.mockResolvedValue({ count: 1 });
      prisma.shiftAssignment.update.mockResolvedValue({ id: 'assignment-1', status: 'assigned' });
      prisma.shiftOffer.update.mockResolvedValue({ id: 'offer-1', status: 'rejected' });

      await service.rejectOffer('company-a', 'offer-1');

      expect(prisma.shiftOfferCandidate.deleteMany).toHaveBeenCalledWith({ where: { offerId: 'offer-1' } });
      expect(prisma.shiftAssignment.update).toHaveBeenCalledWith({
        where: { id: 'assignment-1' },
        data: { status: 'assigned' },
      });
      expect(prisma.shiftOffer.update).toHaveBeenCalledWith({
        where: { id: 'offer-1' },
        data: { status: 'rejected', resolvedAt: expect.any(Date) },
      });
    });

    it('blocks rejecting an offer from another company', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue(null);

      await expect(service.rejectOffer('company-a', 'offer-of-company-b')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
  describe('open shifts on the market', () => {
    const OPEN_START = new Date('2026-09-03T14:00:00.000Z');
    const OPEN_END = new Date('2026-09-03T18:00:00.000Z');
    const openShift = { id: 'open-1', siteId: 'site-ixelles', startsAt: OPEN_START, endsAt: OPEN_END, status: 'published' };
    const employee = { userId: 'user-1', companyId: 'company-a', role: 'employee' };

    it("lists published, future, unassigned shifts of the requester's store as open_shift entries", async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([]);
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-ixelles' });
      prisma.shift.findMany.mockResolvedValue([{ ...openShift, applications: [{ id: 'app-1' }] }]);

      const result = await service.listOpenOffers('company-a', 'user-1');

      expect(prisma.shift.findMany).toHaveBeenCalledWith({
        where: {
          site: { companyId: 'company-a' },
          status: 'published',
          startsAt: { gt: expect.any(Date) },
          assignments: { none: { status: { not: 'cancelled' } } },
          OR: [
            { marketScope: 'site', siteId: 'site-ixelles' },
            { marketScope: 'all_sites' },
            { marketScope: 'sites', marketSiteIds: { has: 'site-ixelles' } },
            { marketScope: 'employees', marketUserIds: { has: 'user-1' } },
          ],
        },
        include: { applications: { where: { userId: 'user-1' } } },
        orderBy: { startsAt: 'asc' },
      });
      expect(result).toEqual([
        { kind: 'open_shift', id: 'open-1', shiftId: 'open-1', shift: openShift, offeredBy: null, createdAt: null, hasApplied: true },
      ]);
    });

    it('shows open shifts of every site to an employee without a store', async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([]);
      prisma.user.findFirst.mockResolvedValue({ siteId: null });

      await service.listOpenOffers('company-a', 'user-1');

      expect(prisma.shift.findMany.mock.calls[0][0].where.OR).toEqual([
        { marketScope: 'site' },
        { marketScope: 'all_sites' },
        { marketScope: 'sites' },
        { marketScope: 'employees', marketUserIds: { has: 'user-1' } },
      ]);
    });

    it('hides slots overlapping a shift the requester already works', async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([]);
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-ixelles' });
      prisma.shift.findMany.mockResolvedValue([{ ...openShift, applications: [] }]);
      prisma.shiftAssignment.findMany.mockResolvedValue([
        { shiftId: 'own-shift', shift: { startsAt: OPEN_START, endsAt: OPEN_END } },
      ]);

      await expect(service.listOpenOffers('company-a', 'user-1')).resolves.toEqual([]);
      expect(prisma.shiftAssignment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: 'user-1', status: { not: 'cancelled' } }) }),
      );
    });

    it('records an application after checking availability and overlaps', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...openShift, site: { timezone: 'Europe/Brussels' } });
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-ixelles' });
      prisma.shiftApplication.findFirst.mockResolvedValue(null);
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftApplication.create.mockResolvedValue({ id: 'app-1' });

      await service.applyToOpenShift('company-a', employee, 'open-1');

      expect(prisma.shift.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 'open-1', site: { companyId: 'company-a' } }) }),
      );
      expect(prisma.shiftApplication.create).toHaveBeenCalledWith({ data: { shiftId: 'open-1', userId: 'user-1' } });
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'shifts:changed');
    });

    it('refuses an application on a slot that is no longer open (assigned, draft, past or another company)', async () => {
      prisma.shift.findFirst.mockResolvedValue(null);

      await expect(service.applyToOpenShift('company-a', employee, 'open-1')).rejects.toThrow(NotFoundException);
      expect(prisma.shiftApplication.create).not.toHaveBeenCalled();
    });

    it("refuses an application on another store's slot", async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...openShift, site: { timezone: 'Europe/Brussels' } });
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-bruxelles' });

      await expect(service.applyToOpenShift('company-a', employee, 'open-1')).rejects.toThrow(ForbiddenException);
      expect(prisma.shiftApplication.create).not.toHaveBeenCalled();
    });

    it('refuses a second application by the same employee', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...openShift, site: { timezone: 'Europe/Brussels' } });
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-ixelles' });
      prisma.shiftApplication.findFirst.mockResolvedValue({ id: 'app-1' });

      await expect(service.applyToOpenShift('company-a', employee, 'open-1')).rejects.toThrow(BadRequestException);
    });

    it('refuses to approve someone who did not apply', async () => {
      prisma.shiftApplication.findFirst.mockResolvedValue(null);

      await expect(service.approveOpenShift('company-a', 'open-1', { userId: 'user-2' })).rejects.toThrow(NotFoundException);
      expect(prisma.shiftApplication.findFirst).toHaveBeenCalledWith({
        where: { shiftId: 'open-1', userId: 'user-2', shift: { site: { companyId: 'company-a' } } },
      });
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('assigns the chosen applicant and clears every application of the slot', async () => {
      prisma.shiftApplication.findFirst.mockResolvedValue({ id: 'app-1' });
      prisma.shift.findFirst.mockResolvedValue({ ...openShift, assignments: [] });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1', companyId: 'company-a' });
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Brussels' });
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.approveOpenShift('company-a', 'open-1', { userId: 'user-1' });

      expect(prisma.shiftAssignment.create).toHaveBeenCalledWith({
        data: { shiftId: 'open-1', userId: 'user-1', status: 'assigned', fromMarket: true },
      });
      expect(prisma.shiftApplication.deleteMany).toHaveBeenCalledWith({ where: { shiftId: 'open-1' } });
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'shifts:changed');
    });

    it('lists every open shift for the manager, with or without applications, in the candidate shape', async () => {
      prisma.shiftOffer.findMany.mockResolvedValue([]);
      const appliedAt = new Date('2026-09-01T09:00:00.000Z');
      prisma.shift.findMany.mockResolvedValue([
        { ...openShift, applications: [{ id: 'app-1', shiftId: 'open-1', userId: 'user-1', createdAt: appliedAt }] },
        { ...openShift, id: 'open-2', applications: [] },
      ]);

      const result = await service.listPendingOffersForManager('company-a');

      expect(prisma.shift.findMany.mock.calls[0][0].where).not.toHaveProperty('applications');
      expect(result).toEqual([
        {
          kind: 'open_shift',
          id: 'open-1',
          shiftId: 'open-1',
          shift: openShift,
          offeredBy: null,
          createdAt: appliedAt,
          candidates: [{ id: 'app-1', offerId: 'open-1', userId: 'user-1', createdAt: appliedAt }],
        },
        {
          kind: 'open_shift',
          id: 'open-2',
          shiftId: 'open-2',
          shift: { ...openShift, id: 'open-2' },
          offeredBy: null,
          createdAt: null,
          candidates: [],
        },
      ]);
    });

    it('rejecting clears the applications but leaves the slot open', async () => {
      prisma.shift.findFirst.mockResolvedValue(openShift);

      await service.rejectOpenShiftApplications('company-a', 'open-1');

      expect(prisma.shiftApplication.deleteMany).toHaveBeenCalledWith({ where: { shiftId: 'open-1' } });
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });
  });

  describe('ended shifts are locked (décision #32)', () => {
    const endedShift = {
      id: 'shift-old',
      siteId: 'site-1',
      startsAt: new Date('2026-04-01T08:00:00.000Z'),
      endsAt: new Date('2026-04-01T16:00:00.000Z'),
      assignments: [],
    };

    it('refuses to assign an ended shift', async () => {
      prisma.shift.findFirst.mockResolvedValue(endedShift);
      await expect(service.assign('company-a', 'shift-old', { userId: 'user-1' })).rejects.toThrow(ConflictException);
      expect(prisma.shiftAssignment.create).not.toHaveBeenCalled();
    });

    it('still assigns a shift that has started but not ended (last-minute replacement)', async () => {
      prisma.shift.findFirst.mockResolvedValue({
        ...endedShift,
        startsAt: new Date('2026-04-30T20:00:00.000Z'),
        endsAt: new Date('2026-05-01T04:00:00.000Z'),
      });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Brussels' });
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await expect(service.assign('company-a', 'shift-old', { userId: 'user-1' })).resolves.toEqual({ id: 'assignment-1' });
    });

    it('refuses to create a shift that is already over', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      await expect(
        service.create('company-a', 'manager-1', {
          siteId: 'site-1',
          startsAt: endedShift.startsAt.toISOString(),
          endsAt: endedShift.endsAt.toISOString(),
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.shift.create).not.toHaveBeenCalled();
    });

    it('refuses to modify or delete an ended shift', async () => {
      prisma.shift.findFirst.mockResolvedValue(endedShift);
      await expect(service.update('company-a', 'shift-old', { status: 'published' })).rejects.toThrow(ConflictException);
      await expect(service.remove('company-a', 'shift-old')).rejects.toThrow(ConflictException);
      expect(prisma.shift.update).not.toHaveBeenCalled();
      expect(prisma.shift.delete).not.toHaveBeenCalled();
    });

    it('refuses to move a future shift into the past', async () => {
      prisma.shift.findFirst.mockResolvedValue({
        ...endedShift,
        startsAt: new Date('2026-09-01T08:00:00.000Z'),
        endsAt: new Date('2026-09-01T16:00:00.000Z'),
      });
      await expect(
        service.update('company-a', 'shift-old', {
          startsAt: endedShift.startsAt.toISOString(),
          endsAt: endedShift.endsAt.toISOString(),
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('market audience of open shifts (décision #33)', () => {
    const futureOpen = {
      id: 'open-1',
      siteId: 'site-ixelles',
      startsAt: new Date('2026-09-01T08:00:00.000Z'),
      endsAt: new Date('2026-09-01T16:00:00.000Z'),
      status: 'draft',
      assignments: [],
      marketScope: 'site',
      marketSiteIds: [],
      marketUserIds: [],
    };
    const employee = { userId: 'user-1', companyId: 'company-a', role: 'employee' as const };

    it('publishes a draft and stores the chosen employees', async () => {
      prisma.shift.findFirst.mockResolvedValue(futureOpen);
      prisma.user.count.mockResolvedValue(2);
      prisma.shift.update.mockImplementation(({ data }) => Promise.resolve({ ...futureOpen, ...data }));

      await service.proposeOnMarket('company-a', 'open-1', { scope: 'employees', userIds: ['user-1', 'user-2'] });

      expect(prisma.user.count).toHaveBeenCalledWith({ where: { id: { in: ['user-1', 'user-2'] }, companyId: 'company-a' } });
      expect(prisma.shift.update).toHaveBeenCalledWith({
        where: { id: 'open-1' },
        data: { marketScope: 'employees', marketSiteIds: [], marketUserIds: ['user-1', 'user-2'], status: 'published' },
      });
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'shifts:changed');
    });

    it('refuses sites from another company', async () => {
      prisma.shift.findFirst.mockResolvedValue(futureOpen);
      prisma.site.count.mockResolvedValue(1);

      await expect(
        service.proposeOnMarket('company-a', 'open-1', { scope: 'sites', siteIds: ['site-a', 'site-of-company-b'] }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it('refuses a shift that already has an assignee', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...futureOpen, assignments: [{ userId: 'user-9', status: 'assigned' }] });
      await expect(service.proposeOnMarket('company-a', 'open-1', { scope: 'all_sites' })).rejects.toThrow(ConflictException);
    });

    it('drops applications of people no longer in the audience', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...futureOpen, status: 'published' });
      prisma.user.count.mockResolvedValue(1);
      prisma.shift.update.mockImplementation(({ data }) => Promise.resolve({ ...futureOpen, ...data }));
      prisma.shiftApplication.findMany.mockResolvedValue([
        { id: 'app-keep', userId: 'user-1', user: { siteId: 'site-ixelles' } },
        { id: 'app-drop', userId: 'user-2', user: { siteId: 'site-ixelles' } },
      ]);

      await service.proposeOnMarket('company-a', 'open-1', { scope: 'employees', userIds: ['user-1'] });

      expect(prisma.shiftApplication.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['app-drop'] } } });
    });

    it('lets an employee of another store apply when the slot is offered to all sites', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...futureOpen, status: 'published', marketScope: 'all_sites', site: { timezone: 'Europe/Brussels' } });
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-bruxelles' });
      prisma.shiftApplication.findFirst.mockResolvedValue(null);
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
      prisma.shiftApplication.create.mockResolvedValue({ id: 'app-1' });

      await expect(service.applyToOpenShift('company-a', employee, 'open-1')).resolves.toEqual({ id: 'app-1' });
    });

    it('refuses an employee who is not among the chosen ones', async () => {
      prisma.shift.findFirst.mockResolvedValue({
        ...futureOpen,
        status: 'published',
        marketScope: 'employees',
        marketUserIds: ['user-2'],
        site: { timezone: 'Europe/Brussels' },
      });
      prisma.user.findFirst.mockResolvedValue({ siteId: 'site-ixelles' });

      await expect(service.applyToOpenShift('company-a', employee, 'open-1')).rejects.toThrow(ForbiddenException);
      expect(prisma.shiftApplication.create).not.toHaveBeenCalled();
    });
  });

  describe('notifications', () => {
    const START = new Date('2026-09-01T08:00:00.000Z');
    const END = new Date('2026-09-01T16:00:00.000Z');
    const draft = { id: 'shift-1', siteId: 'site-1', startsAt: START, endsAt: END, status: 'draft', assignments: [] };

    beforeEach(() => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1', timezone: 'UTC' });
      prisma.availability.findFirst.mockResolvedValue(null);
      prisma.shiftAssignment.findFirst.mockResolvedValue(null);
    });

    it('notifies the holder when an assigned draft is published', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...draft, assignments: [{ userId: 'user-1', status: 'assigned' }] });
      prisma.shift.update.mockResolvedValue({ ...draft, status: 'published' });

      await service.update('company-a', 'shift-1', { status: 'published' });

      expect(notifications.notifyShiftAssigned).toHaveBeenCalledWith('company-a', 'shift-1', 'user-1');
      expect(notifications.notifyOpenShiftAvailable).not.toHaveBeenCalled();
    });

    it('announces a published draft without holder to its market audience', async () => {
      prisma.shift.findFirst.mockResolvedValue(draft);
      prisma.shift.update.mockResolvedValue({ ...draft, status: 'published' });

      await service.update('company-a', 'shift-1', { status: 'published' });

      expect(notifications.notifyOpenShiftAvailable).toHaveBeenCalledWith('company-a', 'shift-1');
      expect(notifications.notifyShiftAssigned).not.toHaveBeenCalled();
    });

    it('stays silent when an already published shift is saved again, or a draft is edited', async () => {
      prisma.shift.findFirst.mockResolvedValue({ ...draft, status: 'published' });
      prisma.shift.update.mockResolvedValue({ ...draft, status: 'published' });
      await service.update('company-a', 'shift-1', { status: 'published' });

      prisma.shift.findFirst.mockResolvedValue(draft);
      prisma.shift.update.mockResolvedValue(draft);
      await service.update('company-a', 'shift-1', { roleNeeded: 'Caisse' });

      expect(notifications.notifyShiftAssigned).not.toHaveBeenCalled();
      expect(notifications.notifyOpenShiftAvailable).not.toHaveBeenCalled();
    });

    it('notifies the employee assigned to a published shift, but not to a draft', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      prisma.shift.findFirst.mockResolvedValue(draft);
      await service.assign('company-a', 'shift-1', { userId: 'user-1' });
      expect(notifications.notifyShiftAssigned).not.toHaveBeenCalled();

      prisma.shift.findFirst.mockResolvedValue({ ...draft, status: 'published' });
      await service.assign('company-a', 'shift-1', { userId: 'user-1' });
      expect(notifications.notifyShiftAssigned).toHaveBeenCalledWith('company-a', 'shift-1', 'user-1');
    });

    it('sends only "application accepted" when a manager picks an applicant for an open shift', async () => {
      prisma.shiftApplication.findFirst.mockResolvedValue({ id: 'app-1' });
      prisma.shift.findFirst.mockResolvedValue({ ...draft, status: 'published' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1' });
      prisma.shiftAssignment.create.mockResolvedValue({ id: 'assignment-1' });

      await service.approveOpenShift('company-a', 'shift-1', { userId: 'user-1' });

      expect(notifications.notifyApplicationAccepted).toHaveBeenCalledWith('company-a', 'shift-1', 'user-1');
      expect(notifications.notifyShiftAssigned).not.toHaveBeenCalled();
    });

    it('tells the chosen candidate of a swap that their application was accepted', async () => {
      prisma.shiftOffer.findFirst.mockResolvedValue({
        id: 'offer-1',
        status: 'open',
        shiftAssignmentId: 'assignment-1',
        shiftAssignment: { shiftId: 'shift-1', shift: { startsAt: START, endsAt: END } },
      });
      prisma.shiftOfferCandidate.findFirst.mockResolvedValue({ id: 'candidate-1', userId: 'user-2' });

      await service.approveOffer('company-a', 'offer-1', { userId: 'user-2' });

      expect(notifications.notifyApplicationAccepted).toHaveBeenCalledWith('company-a', 'shift-1', 'user-2');
    });

    it('announces a shift handed over by a colleague, excluding that colleague', async () => {
      prisma.shiftAssignment.findFirst.mockResolvedValue({
        id: 'assignment-1',
        shiftId: 'shift-1',
        userId: 'user-1',
        status: 'assigned',
        shift: { endsAt: END },
      });
      prisma.shiftOffer.create.mockResolvedValue({ id: 'offer-1' });

      await service.offerAssignment('company-a', { userId: 'user-1', companyId: 'company-a', role: 'employee' }, 'assignment-1');

      expect(notifications.notifySwapAvailable).toHaveBeenCalledWith('company-a', 'shift-1', 'user-1');
    });

    it('announces a slot proposed on the market, except to those who already applied', async () => {
      const open = { ...draft, status: 'published', marketScope: 'site', marketSiteIds: [], marketUserIds: [] };
      prisma.shift.findFirst.mockResolvedValue(open);
      prisma.shift.update.mockImplementation(({ data }) => Promise.resolve({ ...open, ...data }));
      prisma.shiftApplication.findMany.mockResolvedValue([{ id: 'app-1', userId: 'user-3', user: { siteId: 'site-1' } }]);

      await service.proposeOnMarket('company-a', 'shift-1', { scope: 'all_sites' });

      expect(notifications.notifyOpenShiftAvailable).toHaveBeenCalledWith('company-a', 'shift-1', ['user-3']);
    });

    it('announces a shift created already published, not a new draft', async () => {
      const dto = { siteId: 'site-1', startsAt: START.toISOString(), endsAt: END.toISOString() };
      prisma.shift.create.mockResolvedValueOnce({ ...draft });
      await service.create('company-a', 'manager-1', dto);
      expect(notifications.notifyOpenShiftAvailable).not.toHaveBeenCalled();

      prisma.shift.create.mockResolvedValueOnce({ ...draft, id: 'shift-2', status: 'published' });
      await service.create('company-a', 'manager-1', { ...dto, status: 'published' });
      expect(notifications.notifyOpenShiftAvailable).toHaveBeenCalledWith('company-a', 'shift-2');
    });
  });
});
