import { Test } from '@nestjs/testing';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { RotatingQrService } from '../users/rotating-qr.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { TimeEntriesService } from './time-entries.service';

describe('TimeEntriesService', () => {
  let service: TimeEntriesService;
  let prisma: {
    user: { findFirst: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock };
    site: { findFirst: jest.Mock; findMany: jest.Mock };
    siteDevice: { findFirst: jest.Mock };
    timeEntry: { create: jest.Mock; findMany: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
    shiftAssignment: { findFirst: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };
  let usersService: { resolveByPin: jest.Mock; verifyPin: jest.Mock };
  let rotatingQrService: { decodePayload: jest.Mock; verifyCode: jest.Mock };
  let realtime: { emitToCompany: jest.Mock };
  let notifications: { notifyOfflineClockRejected: jest.Mock };

  beforeEach(async () => {
    prisma = {
      user: { findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
      site: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      siteDevice: { findFirst: jest.fn() },
      timeEntry: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      shiftAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
    usersService = { resolveByPin: jest.fn(), verifyPin: jest.fn() };
    rotatingQrService = { decodePayload: jest.fn(), verifyCode: jest.fn() };
    realtime = { emitToCompany: jest.fn() };
    notifications = { notifyOfflineClockRejected: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        TimeEntriesService,
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: usersService },
        { provide: RotatingQrService, useValue: rotatingQrService },
        { provide: RealtimeGateway, useValue: realtime },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(TimeEntriesService);
  });

  describe('createFromDevice', () => {
    const device = { deviceId: 'device-1', siteId: 'site-a', companyId: 'company-a' };

    it('resolves the employee by badgeCode, scoped to the device companyId', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1', firstName: 'A', lastName: 'B' });
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createFromDevice(device, {
        source: 'badge_scan',
        badgeCode: 'BADGE123',
      });

      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { badgeCode: 'BADGE123', companyId: 'company-a' },
        select: { id: true, firstName: true, lastName: true },
      });
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-1',
          siteId: 'site-a',
          deviceId: 'device-1',
          source: 'badge_scan',
        }),
      });
    });

    it('rejects an unknown badge without creating an entry', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.createFromDevice(device, {
          source: 'badge_scan',
          badgeCode: 'UNKNOWN',
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('rejects a wrong/unknown PIN without creating an entry', async () => {
      usersService.verifyPin.mockResolvedValue(null);

      await expect(
        service.createFromDevice(device, {
          source: 'pin_code',
          userId: 'user-1',
          pin: '0000',
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('defaults to clock_in when the employee has no prior clock event at this site', async () => {
      usersService.verifyPin.mockResolvedValue({ id: 'user-1', firstName: 'A', lastName: 'B' });
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createFromDevice(device, { source: 'pin_code', userId: 'user-1', pin: '4321' });

      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'clock_in' }),
      });
    });

    it('flips to clock_out when the last event at this site was a clock_in', async () => {
      usersService.verifyPin.mockResolvedValue({ id: 'user-1', firstName: 'A', lastName: 'B' });
      prisma.timeEntry.findFirst.mockResolvedValue({ type: 'clock_in', timestamp: new Date(Date.now() - 3_600_000) });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createFromDevice(device, { source: 'pin_code', userId: 'user-1', pin: '4321' });

      expect(prisma.timeEntry.findFirst).toHaveBeenCalledWith({
        where: {
          correction: { is: null },
          userId: 'user-1',
          siteId: 'site-a',
          type: { in: ['clock_in', 'clock_out'] },
          timestamp: { lte: expect.any(Date) },
        },
        orderBy: { timestamp: 'desc' },
        select: { type: true, timestamp: true },
      });
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'clock_out' }),
      });
    });

    it('starts a new arrival when the last clock_in was left open for more than 16 h (forgotten clock-out)', async () => {
      usersService.verifyPin.mockResolvedValue({ id: 'user-1', firstName: 'A', lastName: 'B' });
      prisma.timeEntry.findFirst.mockResolvedValue({ type: 'clock_in', timestamp: new Date(Date.now() - 38 * 24 * 3_600_000) });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createFromDevice(device, { source: 'pin_code', userId: 'user-1', pin: '4321' });

      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'clock_in' }),
      });
    });

    it('checks the PIN of the employee chosen on the kiosk, scoped to the device companyId', async () => {
      usersService.verifyPin.mockResolvedValue({ id: 'user-1', badgeCode: null });
      prisma.timeEntry.findFirst.mockResolvedValue({ type: 'clock_in', timestamp: new Date() });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createFromDevice(device, {
        source: 'pin_code',
        userId: 'user-1',
        pin: '4321',
      });

      expect(usersService.verifyPin).toHaveBeenCalledWith('company-a', 'user-1', '4321');
      expect(usersService.resolveByPin).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'user-1', source: 'pin_code' }),
      });
    });
  });

  describe('createFromRotatingQr', () => {
    const device = { deviceId: 'device-1', siteId: 'site-a', companyId: 'company-a' };
    const payload = JSON.stringify({ userId: 'user-1', code: '123456' });

    it('rejects a userId scoped to another company, without ever checking the code', async () => {
      rotatingQrService.decodePayload.mockReturnValue({ userId: 'user-of-company-b', code: '123456' });
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(service.createFromRotatingQr(device, { payload })).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'user-of-company-b', companyId: 'company-a' },
        select: expect.objectContaining({ id: true, firstName: true, lastName: true }),
      });
      expect(rotatingQrService.verifyCode).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('refuses the rotating QR when mobile clock-in is disabled for the company (décision #35)', async () => {
      rotatingQrService.decodePayload.mockReturnValue({ userId: 'user-1', code: '123456' });
      prisma.user.findFirst.mockResolvedValue({
        id: 'user-1',
        firstName: 'A',
        lastName: 'B',
        mobileClockInEnabled: null,
        company: { mobileClockInEnabled: false },
      });

      await expect(service.createFromRotatingQr(device, { payload })).rejects.toThrow(ForbiddenException);
      expect(rotatingQrService.verifyCode).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('rejects an expired/invalid TOTP code without creating an entry', async () => {
      rotatingQrService.decodePayload.mockReturnValue({ userId: 'user-1', code: '000000' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1', firstName: 'A', lastName: 'B' });
      rotatingQrService.verifyCode.mockResolvedValue(false);

      await expect(service.createFromRotatingQr(device, { payload })).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('creates a qr_scan_own_phone entry once the code is verified, auto-detecting the type', async () => {
      rotatingQrService.decodePayload.mockReturnValue({ userId: 'user-1', code: '123456' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1', firstName: 'A', lastName: 'B' });
      rotatingQrService.verifyCode.mockResolvedValue(true);
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createFromRotatingQr(device, { payload });

      expect(rotatingQrService.verifyCode).toHaveBeenCalledWith('user-1', '123456', undefined);
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-1',
          siteId: 'site-a',
          deviceId: 'device-1',
          type: 'clock_in',
          source: 'qr_scan_own_phone',
        }),
      });
    });
  });

  // File d'attente hors connexion de la tablette (décision #53).
  describe('syncOffline', () => {
    const device = { deviceId: 'device-1', siteId: 'site-a', companyId: 'company-a' };
    const now = new Date('2026-12-07T10:00:00Z');
    const clientEntryId = '2b1f8a4e-6c1d-4e8a-9f1b-3c2d4e5f6a7b';
    const employeeId = '7d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a';

    it('rebuilds the scan time from the elapsed time only, checks the QR at that time and flags the entry', async () => {
      rotatingQrService.decodePayload.mockReturnValue({ userId: employeeId, code: '123456' });
      prisma.user.findFirst.mockResolvedValue({ id: employeeId, firstName: 'A', lastName: 'B' });
      rotatingQrService.verifyCode.mockResolvedValue(true);
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      prisma.timeEntry.create.mockImplementation(({ data }) => Promise.resolve({ id: 'entry-1', ...data }));

      // Horloge de la tablette fausse de 3 jours : seul l'écart (2 h) compte.
      const result = await service.syncOffline(
        device,
        { clientEntryId, method: 'qr', payload: '{}', capturedAt: '2026-12-04T06:00:00Z', sentAt: '2026-12-04T08:00:00Z' },
        now,
      );

      const scannedAt = new Date('2026-12-07T08:00:00Z');
      expect(rotatingQrService.verifyCode).toHaveBeenCalledWith(employeeId, '123456', scannedAt);
      expect(prisma.timeEntry.findFirst.mock.calls[1][0].where.timestamp).toEqual({ lte: scannedAt });
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ timestamp: scannedAt, clientEntryId, capturedOffline: true, source: 'qr_scan_own_phone' }),
      });
      expect(result.status).toBe('accepted');
    });

    it('returns the entry already received under the same id instead of recording it twice', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue({ id: 'entry-1', user: { firstName: 'A', lastName: 'B' } });

      const result = await service.syncOffline(
        device,
        { clientEntryId, method: 'pin', userId: employeeId, pin: '1234', capturedAt: '2026-12-07T08:00:00Z', sentAt: '2026-12-07T08:05:00Z' },
        now,
      );

      expect(prisma.timeEntry.findFirst.mock.calls[0][0].where).toEqual({
        deviceId: 'device-1',
        clientEntryId,
        site: { companyId: 'company-a' },
      });
      expect(result).toEqual({ status: 'accepted', entry: { id: 'entry-1', employee: { firstName: 'A', lastName: 'B' } } });
      expect(usersService.verifyPin).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('rejects a wrong PIN without an HTTP error and tells the employee', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      usersService.verifyPin.mockResolvedValue(null);
      prisma.user.findFirst.mockResolvedValue({ id: employeeId });
      prisma.site.findFirst.mockResolvedValue({ timezone: 'Europe/Brussels' });

      const result = await service.syncOffline(
        device,
        { clientEntryId, method: 'pin', userId: employeeId, pin: '0000', capturedAt: '2026-12-07T08:00:00Z', sentAt: '2026-12-07T08:30:00Z' },
        now,
      );

      expect(result).toEqual({ status: 'rejected', reason: 'PIN incorrect' });
      expect(usersService.verifyPin).toHaveBeenCalledWith('company-a', employeeId, '0000');
      expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ id: employeeId, companyId: 'company-a', status: 'active' });
      // 09:30Z = 10:30 à Bruxelles.
      expect(notifications.notifyOfflineClockRejected).toHaveBeenCalledWith(employeeId, expect.stringContaining('à 10:30'), 'PIN incorrect');
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('refuses an entry sent more than 72 h after the scan, or with a clock that went backwards', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      const base = { clientEntryId, method: 'pin' as const, userId: employeeId, pin: '1234' };

      const tooOld = await service.syncOffline(device, { ...base, capturedAt: '2026-12-01T08:00:00Z', sentAt: '2026-12-05T08:00:00Z' }, now);
      const backwards = await service.syncOffline(device, { ...base, capturedAt: '2026-12-07T08:00:00Z', sentAt: '2026-12-07T07:00:00Z' }, now);

      expect(tooOld.status).toBe('rejected');
      expect(backwards.status).toBe('rejected');
      expect(usersService.verifyPin).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('never notifies a user id that is not an active employee of the company', async () => {
      rotatingQrService.decodePayload.mockReturnValue({ userId: employeeId, code: '123456' });
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      prisma.user.findFirst.mockResolvedValue(null);

      const result = await service.syncOffline(
        device,
        { clientEntryId, method: 'qr', payload: '{}', capturedAt: '2026-12-07T08:00:00Z', sentAt: '2026-12-07T08:01:00Z' },
        now,
      );

      expect(result.status).toBe('rejected');
      expect(notifications.notifyOfflineClockRejected).not.toHaveBeenCalled();
    });

    it('lets a live pointage resent with the same id come back as the same entry', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue({ id: 'entry-1', user: { firstName: 'A', lastName: 'B' } });

      const entry = await service.createFromDevice(device, { source: 'pin_code', userId: employeeId, pin: '1234', clientEntryId });

      expect(entry.id).toBe('entry-1');
      expect(usersService.verifyPin).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });
  });

  describe('createSelf', () => {
    const user = { userId: 'user-1', companyId: 'company-a', role: 'employee' };

    it('rejects a gps entry on a site from another company', async () => {
      prisma.site.findFirst.mockResolvedValue(null);

      await expect(
        service.createSelf(user, {
          type: 'clock_in' as any,
          source: 'gps',
          siteId: 'site-of-company-b',
          geoLat: 50.8,
          geoLng: 4.35,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('still allows gps when QR clock-in is off — the two settings are independent (décision #35)', async () => {
      prisma.user.findUnique.mockResolvedValue({
        gpsClockInEnabled: null,
        mobileClockInEnabled: null,
        company: { gpsClockInEnabled: true, mobileClockInEnabled: false },
      });
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createSelf(user, { type: 'clock_in' as any, source: 'gps', siteId: 'site-a', geoLat: 50.8, geoLng: 4.35 });

      expect(prisma.timeEntry.create).toHaveBeenCalled();
    });

    const gpsNoSite = { source: 'gps' as const, geoLat: 50.85, geoLng: 4.35 };

    it('ends a break/shift on the site of the last clock entry when no siteId is given', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue({ siteId: 'site-started-here' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createSelf(user, { type: 'clock_out' as any, ...gpsNoSite });

      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ siteId: 'site-started-here' }),
      });
    });

    it("clocks in on the site of the employee's current/upcoming shift before their home site", async () => {
      prisma.shiftAssignment.findFirst.mockResolvedValue({ shift: { siteId: 'site-of-shift' } });
      prisma.user.findFirst.mockResolvedValue({ siteId: 'home-site' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createSelf(user, { type: 'clock_in' as any, ...gpsNoSite });

      expect(prisma.shiftAssignment.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: user.userId, shift: expect.objectContaining({ site: { companyId: 'company-a' } }) }),
        }),
      );
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ siteId: 'site-of-shift' }),
      });
    });

    it('uses the home site, then the nearest located site, when there is no shift', async () => {
      prisma.user.findFirst.mockResolvedValueOnce({ siteId: 'home-site' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });
      await service.createSelf(user, { type: 'clock_in' as any, ...gpsNoSite });
      expect(prisma.timeEntry.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ siteId: 'home-site' }) });

      prisma.user.findFirst.mockResolvedValueOnce({ siteId: null });
      prisma.site.findMany.mockResolvedValue([
        { id: 'site-far', geoLat: '50.5', geoLng: '4.0' },
        { id: 'site-near', geoLat: '50.8501', geoLng: '4.3501' },
        { id: 'site-unlocated', geoLat: null, geoLng: null },
      ]);
      await service.createSelf(user, { type: 'clock_in' as any, ...gpsNoSite });
      expect(prisma.timeEntry.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ siteId: 'site-near' }) });
    });

    it('blocks a gps entry when the user has an explicit override disabling it', async () => {
      prisma.user.findUnique.mockResolvedValue({ gpsClockInEnabled: false, company: { gpsClockInEnabled: true } });

      await expect(
        service.createSelf(user, { type: 'clock_in' as any, source: 'gps', siteId: 'site-a', geoLat: 50.8, geoLng: 4.35 }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.site.findFirst).not.toHaveBeenCalled();
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('blocks a gps entry when the user has no override and the company disabled it', async () => {
      prisma.user.findUnique.mockResolvedValue({ gpsClockInEnabled: null, company: { gpsClockInEnabled: false } });

      await expect(
        service.createSelf(user, { type: 'clock_in' as any, source: 'gps', siteId: 'site-a', geoLat: 50.8, geoLng: 4.35 }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it("lets the user's override re-enable gps even though the company disabled it", async () => {
      prisma.user.findUnique.mockResolvedValue({ gpsClockInEnabled: true, company: { gpsClockInEnabled: false } });
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createSelf(user, {
        type: 'clock_in' as any,
        source: 'gps',
        siteId: 'site-a',
        geoLat: 50.8,
        geoLng: 4.35,
      });

      expect(prisma.timeEntry.create).toHaveBeenCalled();
    });

    it('rejects a qr_scan_own_phone entry on a device from another company', async () => {
      prisma.siteDevice.findFirst.mockResolvedValue(null);

      await expect(
        service.createSelf(user, {
          type: 'clock_in' as any,
          source: 'qr_scan_own_phone',
          deviceId: 'device-of-company-b',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('creates the entry for the authenticated user, never a userId from the body', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1' });

      await service.createSelf(user, {
        type: 'clock_in' as any,
        source: 'gps',
        siteId: 'site-a',
        geoLat: 50.8,
        geoLng: 4.35,
      });

      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'user-1', siteId: 'site-a', source: 'gps' }),
      });
    });
  });

  describe('createManual', () => {
    const manager = { userId: 'manager-1', companyId: 'company-a', role: 'manager' };

    it('refuses to create an entry for a user outside the manager company', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a' });
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.createManual(manager, {
          userId: 'user-of-company-b',
          siteId: 'site-a',
          type: 'clock_in' as any,
          creationReason: 'Badge perdu',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('stamps the entry with manual_by_manager, createdBy and creationReason', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a' });
      prisma.user.findFirst.mockResolvedValue({ id: 'user-1', companyId: 'company-a' });
      prisma.timeEntry.create.mockResolvedValue({ id: 'entry-1', timestamp: new Date('2026-09-01T07:00:00Z') });

      await service.createManual(manager, {
        userId: 'user-1',
        siteId: 'site-a',
        type: 'clock_in' as any,
        creationReason: 'Badge perdu',
      });

      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          source: 'manual_by_manager',
          createdBy: 'manager-1',
          creationReason: 'Badge perdu',
        }),
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          companyId: 'company-a',
          actorId: 'manager-1',
          action: 'time_entry_manual_created',
          targetId: 'entry-1',
        }),
      });
    });
  });

  describe('findAll', () => {
    it('forces an employee to only see their own entries, ignoring ?userId=', async () => {
      prisma.timeEntry.findMany.mockResolvedValue([]);

      await service.findAll(
        { userId: 'user-1', companyId: 'company-a', role: 'employee' },
        { userId: 'someone-else' } as any,
      );

      const call = prisma.timeEntry.findMany.mock.calls[0][0];
      expect(call.where.userId).toBe('user-1');
      expect(call.where.site).toEqual({ companyId: 'company-a' });
    });

    it('lets a manager filter by any userId within the company', async () => {
      prisma.timeEntry.findMany.mockResolvedValue([]);

      await service.findAll(
        { userId: 'manager-1', companyId: 'company-a', role: 'manager' },
        { userId: 'user-2' } as any,
      );

      const call = prisma.timeEntry.findMany.mock.calls[0][0];
      expect(call.where.userId).toBe('user-2');
    });
  });

  describe('getPresence', () => {
    it('rejects a site from another company', async () => {
      prisma.site.findFirst.mockResolvedValue(null);

      await expect(service.getPresence('company-a', 'site-of-company-b')).rejects.toThrow(
        NotFoundException,
      );
    });

    // 2026-09-01 15:00 à Bruxelles (UTC+2 en été) — le jour civil du site
    // commence donc à 2026-08-31T22:00:00Z.
    const now = new Date('2026-09-01T13:00:00.000Z');
    const brusselsSite = { id: 'site-a', companyId: 'company-a', timezone: 'Europe/Brussels', geoLat: null, geoLng: null };
    const at = (iso: string) => new Date(iso);
    const clock = (userId: string, type: string, iso: string, source = 'badge_scan') => ({
      userId,
      type,
      timestamp: at(iso),
      source,
      geoLat: null,
      geoLng: null,
    });

    it('returns present users and users who already left today, with status, last clock-in and the day entries', async () => {
      prisma.site.findFirst.mockResolvedValue(brusselsSite);
      prisma.timeEntry.findMany
        .mockResolvedValueOnce([
          clock('user-1', 'clock_in', '2026-09-01T07:00:00.000Z'),
          clock('user-2', 'clock_in', '2026-09-01T06:00:00.000Z'),
          clock('user-2', 'clock_out', '2026-09-01T10:00:00.000Z'),
          clock('user-1', 'clock_out', '2026-09-01T10:30:00.000Z'),
          clock('user-1', 'clock_in', '2026-09-01T11:00:00.000Z', 'qr_scan_own_phone'),
        ])
        .mockResolvedValueOnce([
          { userId: 'user-2', type: 'clock_in', timestamp: at('2026-09-01T06:00:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'clock_in', timestamp: at('2026-09-01T07:00:00.000Z'), source: 'badge_scan' },
          { userId: 'user-2', type: 'clock_out', timestamp: at('2026-09-01T10:00:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'clock_out', timestamp: at('2026-09-01T10:30:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'clock_in', timestamp: at('2026-09-01T11:00:00.000Z'), source: 'qr_scan_own_phone' },
        ]);
      prisma.user.findMany.mockResolvedValue([
        { id: 'user-1', firstName: 'A', lastName: 'B' },
        { id: 'user-2', firstName: 'C', lastName: 'D' },
      ]);

      const result = await service.getPresence('company-a', 'site-a', now);

      expect(prisma.timeEntry.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { correction: { is: null }, siteId: 'site-a', timestamp: { gte: at('2026-08-31T22:00:00.000Z') } } }),
      );
      expect(result).toEqual([
        expect.objectContaining({
          id: 'user-1',
          status: 'present',
          since: at('2026-09-01T11:00:00.000Z'),
          breakSince: null,
          source: 'qr_scan_own_phone',
          entries: [
            { type: 'clock_in', timestamp: at('2026-09-01T07:00:00.000Z'), source: 'badge_scan' },
            { type: 'clock_out', timestamp: at('2026-09-01T10:30:00.000Z'), source: 'badge_scan' },
            { type: 'clock_in', timestamp: at('2026-09-01T11:00:00.000Z'), source: 'qr_scan_own_phone' },
          ],
        }),
        expect.objectContaining({ id: 'user-2', status: 'left', since: at('2026-09-01T06:00:00.000Z') }),
      ]);
    });

    it('excludes users who only clocked on previous days', async () => {
      prisma.site.findFirst.mockResolvedValue(brusselsSite);
      prisma.timeEntry.findMany
        .mockResolvedValueOnce([
          clock('user-1', 'clock_in', '2026-08-31T07:00:00.000Z'),
          clock('user-1', 'clock_out', '2026-08-31T15:00:00.000Z'),
        ])
        .mockResolvedValueOnce([]);

      const result = await service.getPresence('company-a', 'site-a', now);

      expect(result).toEqual([]);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('only loads recent clock entries, so a clock-in left open weeks ago is not a presence', async () => {
      prisma.site.findFirst.mockResolvedValue(brusselsSite);
      prisma.timeEntry.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      const result = await service.getPresence('company-a', 'site-a', now);

      // Minuit local (2026-08-31T22:00Z) moins 16 h.
      expect(prisma.timeEntry.findMany.mock.calls[0][0].where).toEqual({
        correction: { is: null },
        siteId: 'site-a',
        type: { in: ['clock_in', 'clock_out'] },
        timestamp: { gte: at('2026-08-31T06:00:00.000Z') },
      });
      expect(result).toEqual([]);
    });

    it('flags an arrival open for more than 16 h as a missing clock-out instead of a presence', async () => {
      prisma.site.findFirst.mockResolvedValue(brusselsSite);
      prisma.timeEntry.findMany
        .mockResolvedValueOnce([clock('user-1', 'clock_in', '2026-08-31T20:30:00.000Z')])
        .mockResolvedValueOnce([
          { userId: 'user-1', type: 'clock_in', timestamp: at('2026-08-31T20:30:00.000Z'), source: 'badge_scan' },
        ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1', firstName: 'A', lastName: 'B' }]);

      const [result] = await service.getPresence('company-a', 'site-a', now);

      expect(result.status).toBe('left');
      expect(result.missingClockOut).toBe(true);
    });

    it('reports on_break with the break start when the last break since clock-in is still open', async () => {
      prisma.site.findFirst.mockResolvedValue(brusselsSite);
      prisma.timeEntry.findMany
        .mockResolvedValueOnce([clock('user-1', 'clock_in', '2026-09-01T07:00:00.000Z')])
        .mockResolvedValueOnce([
          { userId: 'user-1', type: 'clock_in', timestamp: at('2026-09-01T07:00:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'break_start', timestamp: at('2026-09-01T10:00:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'break_end', timestamp: at('2026-09-01T10:30:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'break_start', timestamp: at('2026-09-01T12:30:00.000Z'), source: 'badge_scan' },
        ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1', firstName: 'A', lastName: 'B' }]);

      const [result] = await service.getPresence('company-a', 'site-a', now);

      expect(result.status).toBe('on_break');
      expect(result.breakSince).toEqual(at('2026-09-01T12:30:00.000Z'));
      expect(result.entries).toHaveLength(4);
    });

    it('keeps the previous-day arrival of a session still open at local midnight (night shift)', async () => {
      prisma.site.findFirst.mockResolvedValue(brusselsSite);
      prisma.timeEntry.findMany
        .mockResolvedValueOnce([
          clock('user-1', 'clock_in', '2026-08-31T20:00:00.000Z'),
          clock('user-1', 'clock_out', '2026-09-01T04:00:00.000Z'),
        ])
        .mockResolvedValueOnce([
          { userId: 'user-1', type: 'clock_in', timestamp: at('2026-08-31T20:00:00.000Z'), source: 'badge_scan' },
          { userId: 'user-1', type: 'clock_out', timestamp: at('2026-09-01T04:00:00.000Z'), source: 'badge_scan' },
        ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1', firstName: 'A', lastName: 'B' }]);

      const [result] = await service.getPresence('company-a', 'site-a', now);

      expect(prisma.timeEntry.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { correction: { is: null }, siteId: 'site-a', timestamp: { gte: at('2026-08-31T20:00:00.000Z') } } }),
      );
      expect(result.status).toBe('left');
      expect(result.entries.map((e) => e.type)).toEqual(['clock_in', 'clock_out']);
    });

    it('computes the distance from the site for a gps clock-in when both coordinates are known', async () => {
      // ~111m plein nord du site (0.001° de latitude ≈ 111m).
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a', geoLat: 50.8467, geoLng: 4.3525 });
      prisma.timeEntry.findMany.mockResolvedValue([
        { userId: 'user-1', type: 'clock_in', timestamp: new Date(), source: 'gps', geoLat: 50.8477, geoLng: 4.3525 },
      ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1', firstName: 'A', lastName: 'B' }]);

      const [result] = await service.getPresence('company-a', 'site-a');

      expect(result.source).toBe('gps');
      expect(result.geoLat).toBe(50.8477);
      expect(result.distanceFromSiteMeters).toBeGreaterThan(90);
      expect(result.distanceFromSiteMeters).toBeLessThan(130);
    });

    it('returns raw gps coordinates without a distance when the site has none declared', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a', geoLat: null, geoLng: null });
      prisma.timeEntry.findMany.mockResolvedValue([
        { userId: 'user-1', type: 'clock_in', timestamp: new Date(), source: 'gps', geoLat: 50.85, geoLng: 4.35 },
      ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1', firstName: 'A', lastName: 'B' }]);

      const [result] = await service.getPresence('company-a', 'site-a');

      expect(result.geoLat).toBe(50.85);
      expect(result.geoLng).toBe(4.35);
      expect(result.distanceFromSiteMeters).toBeNull();
    });

    it('never computes a distance for a non-gps clock-in even if coordinates happen to be present', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a', geoLat: 50.8467, geoLng: 4.3525 });
      prisma.timeEntry.findMany.mockResolvedValue([
        { userId: 'user-1', type: 'clock_in', timestamp: new Date(), source: 'badge_scan', geoLat: null, geoLng: null },
      ]);
      prisma.user.findMany.mockResolvedValue([{ id: 'user-1', firstName: 'A', lastName: 'B' }]);

      const [result] = await service.getPresence('company-a', 'site-a');

      expect(result.distanceFromSiteMeters).toBeNull();
    });

    it('returns an empty list without querying users when nobody is clocked in', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-a', companyId: 'company-a' });
      prisma.timeEntry.findMany.mockResolvedValue([]);

      const result = await service.getPresence('company-a', 'site-a');

      expect(result).toEqual([]);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });
  });
});
