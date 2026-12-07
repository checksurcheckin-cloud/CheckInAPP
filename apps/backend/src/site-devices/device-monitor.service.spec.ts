import { DeviceMonitorService } from './device-monitor.service';

describe('DeviceMonitorService', () => {
  const now = new Date('2026-12-07T09:00:00Z');
  const site = { id: 'site-a', name: 'Bruxelles Centre', companyId: 'company-a', timezone: 'Europe/Brussels' };
  const silentDevice = { id: 'dev-1', deviceLabel: 'Caisse', lastSeenAt: new Date('2026-12-07T08:40:00Z'), site };
  let prisma: any;
  let notifications: { notifyDeviceStatus: jest.Mock };
  let service: DeviceMonitorService;

  beforeEach(() => {
    prisma = {
      siteDevice: {
        // 1er appel : tablettes revenues en ligne ; 2e : tablettes muettes.
        findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([silentDevice]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      shift: {
        count: jest.fn().mockResolvedValue(1),
        // Shifts du magasin aujourd'hui, avec les managers qui y travaillent.
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }, { id: 'manager-1' }, { id: 'manager-2' }]) },
    };
    notifications = { notifyDeviceStatus: jest.fn() };
    service = new DeviceMonitorService(prisma, notifications as never);
  });

  it('alerts the managers of the store once, when someone has to clock in', async () => {
    prisma.shift.findMany.mockResolvedValue([
      { startsAt: new Date('2026-12-07T07:00:00Z'), assignments: [{ userId: 'manager-1' }] },
    ]);
    await service.check(now);

    const silentQuery = prisma.siteDevice.findMany.mock.calls[1][0].where;
    expect(silentQuery).toEqual({
      offlineAlertedAt: null,
      lastSeenAt: { lt: new Date('2026-12-07T08:50:00Z') },
      site: { workSource: 'clock' },
    });
    expect(prisma.shift.count.mock.calls[0][0].where).toMatchObject({
      siteId: 'site-a',
      status: 'published',
      startsAt: { lte: new Date('2026-12-07T10:00:00Z') },
      endsAt: { gt: now },
    });
    // Posé de façon atomique : une seule alerte, même avec plusieurs instances.
    expect(prisma.siteDevice.updateMany).toHaveBeenCalledWith({
      where: { id: 'dev-1', offlineAlertedAt: null, lastSeenAt: { lt: new Date('2026-12-07T08:50:00Z') } },
      data: { offlineAlertedAt: now, offlineAlertedUserIds: ['manager-1'] },
    });
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      companyId: 'company-a',
      status: 'active',
      OR: [
        { role: 'admin' },
        { role: 'manager', managedSites: { none: {} } },
        { role: 'manager', managedSites: { some: { siteId: 'site-a' } } },
      ],
    });
    // 08:40Z = 09:40 à Bruxelles.
    expect(notifications.notifyDeviceStatus).toHaveBeenCalledWith(['manager-1'], false, {
      label: 'Caisse',
      siteName: 'Bruxelles Centre',
      since: '09:40',
    });
  });

  describe('recipients', () => {
    const at = (iso: string, userId: string) => ({ startsAt: new Date(iso), assignments: [{ userId }] });

    it('prefers the store managers working there right now', async () => {
      prisma.shift.findMany.mockResolvedValue([at('2026-12-07T07:00:00Z', 'manager-1'), at('2026-12-07T13:00:00Z', 'manager-2')]);
      await expect(service.recipientsFor(site, now)).resolves.toEqual(['manager-1']);
      // Shifts de ce magasin, jusqu'à minuit heure du site (23:00Z en hiver).
      expect(prisma.shift.findMany.mock.calls[0][0].where).toEqual({
        siteId: 'site-a',
        status: 'published',
        endsAt: { gt: now },
        startsAt: { lt: new Date('2026-12-07T23:00:00Z') },
      });
      expect(prisma.shift.findMany.mock.calls[0][0].select.assignments.where.userId).toEqual({
        in: ['admin-1', 'manager-1', 'manager-2'],
      });
    });

    it('falls back to those working there later today', async () => {
      prisma.shift.findMany.mockResolvedValue([at('2026-12-07T13:00:00Z', 'manager-2')]);
      await expect(service.recipientsFor(site, now)).resolves.toEqual(['manager-2']);
    });

    it('falls back to every manager of the store when none works today', async () => {
      await expect(service.recipientsFor(site, now)).resolves.toEqual(['admin-1', 'manager-1', 'manager-2']);
    });
  });

  it('stays silent when nobody is working (closed store, night)', async () => {
    prisma.shift.count.mockResolvedValue(0);
    await service.check(now);
    expect(prisma.siteDevice.updateMany).not.toHaveBeenCalled();
    expect(notifications.notifyDeviceStatus).not.toHaveBeenCalled();
  });

  it('does not alert twice when another instance already did', async () => {
    prisma.siteDevice.updateMany.mockResolvedValue({ count: 0 });
    await service.check(now);
    expect(notifications.notifyDeviceStatus).not.toHaveBeenCalled();
  });

  it('says when an alerted tablet is back online and clears the alert', async () => {
    prisma.siteDevice.findMany = jest
      .fn()
      .mockResolvedValueOnce([
        { ...silentDevice, lastSeenAt: new Date('2026-12-07T08:58:00Z'), offlineAlertedUserIds: ['manager-1'] },
      ])
      .mockResolvedValueOnce([]);
    await service.check(now);

    expect(prisma.siteDevice.findMany.mock.calls[0][0].where).toEqual({
      offlineAlertedAt: { not: null },
      lastSeenAt: { gte: new Date('2026-12-07T08:50:00Z') },
    });
    expect(prisma.siteDevice.updateMany).toHaveBeenCalledWith({
      where: { id: 'dev-1', offlineAlertedAt: { not: null } },
      data: { offlineAlertedAt: null, offlineAlertedUserIds: [] },
    });
    // Exactement les personnes prévenues de la coupure.
    expect(notifications.notifyDeviceStatus).toHaveBeenCalledWith(['manager-1'], true, expect.objectContaining({ label: 'Caisse' }));
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
});
