import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { addDaysToDate, localDate, zonedMidnight } from '../dashboard/dashboard-time';

// Une tablette envoie un signal de vie chaque minute (décision #48) : muette
// plus longtemps que ça, elle est hors ligne (même seuil que la page
// Tablettes et la console plateforme).
export const DEVICE_OFFLINE_AFTER_MS = 10 * 60 * 1000;
// Une coupure ne compte que si quelqu'un doit pointer : shift publié et
// assigné en cours, ou qui commence dans l'heure.
const SHIFT_LOOKAHEAD_MS = 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 1000;

// Prévient les managers du magasin (en priorité ceux qui y travaillent, voir
// recipientsFor) quand une tablette de pointage ne répond plus pendant que
// des employés doivent pointer, puis quand elle revient (décision #54). Une seule alerte par coupure (`offlineAlertedAt`, posé de
// façon atomique : jamais deux alertes, même avec plusieurs instances).
// Pas d'alerte la nuit ou magasin fermé (tablette éteinte = normal), ni pour
// une tablette jamais connectée, ni pour un magasin sans pointage
// (décision #47).
@Injectable()
export class DeviceMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeviceMonitorService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.JEST_WORKER_ID) return;
    this.timer = setInterval(() => {
      this.check().catch((err) => this.logger.warn(`Surveillance des tablettes : ${err}`));
    }, CHECK_EVERY_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async check(now: Date = new Date()): Promise<void> {
    const offlineBefore = new Date(now.getTime() - DEVICE_OFFLINE_AFTER_MS);

    // Revenues en ligne après une alerte.
    const back = await this.prisma.siteDevice.findMany({
      where: { offlineAlertedAt: { not: null }, lastSeenAt: { gte: offlineBefore } },
      select: {
        id: true,
        deviceLabel: true,
        lastSeenAt: true,
        offlineAlertedUserIds: true,
        site: { select: { id: true, name: true, companyId: true, timezone: true } },
      },
    });
    for (const device of back) {
      const claimed = await this.prisma.siteDevice.updateMany({
        where: { id: device.id, offlineAlertedAt: { not: null } },
        data: { offlineAlertedAt: null, offlineAlertedUserIds: [] },
      });
      if (claimed.count === 0) continue;
      // Les mêmes personnes que l'alerte, pas d'autres.
      await this.notifications.notifyDeviceStatus(device.offlineAlertedUserIds, true, {
        label: device.deviceLabel,
        siteName: device.site.name,
        since: clockTime(device.lastSeenAt!, device.site.timezone),
      });
    }

    // Muettes, pas encore signalées, dans un magasin qui pointe.
    const silent = await this.prisma.siteDevice.findMany({
      where: { offlineAlertedAt: null, lastSeenAt: { lt: offlineBefore }, site: { workSource: 'clock' } },
      select: { id: true, deviceLabel: true, lastSeenAt: true, site: { select: { id: true, name: true, companyId: true, timezone: true } } },
    });
    for (const device of silent) {
      const someoneMustClock = await this.prisma.shift.count({
        where: {
          siteId: device.site.id,
          status: 'published',
          startsAt: { lte: new Date(now.getTime() + SHIFT_LOOKAHEAD_MS) },
          endsAt: { gt: now },
          assignments: { some: { status: { not: 'cancelled' } } },
        },
      });
      if (someoneMustClock === 0) continue;
      const recipients = await this.recipientsFor(device.site, now);
      const claimed = await this.prisma.siteDevice.updateMany({
        where: { id: device.id, offlineAlertedAt: null, lastSeenAt: { lt: offlineBefore } },
        data: { offlineAlertedAt: now, offlineAlertedUserIds: recipients },
      });
      if (claimed.count === 0) continue;
      await this.notifications.notifyDeviceStatus(recipients, false, {
        label: device.deviceLabel,
        siteName: device.site.name,
        since: clockTime(device.lastSeenAt!, device.site.timezone),
      });
    }
  }

  // Qui prévenir (décision #54) : les managers de CE magasin — ceux qui y
  // travaillent en ce moment d'abord ; sinon ceux qui y ont un shift plus
  // tard aujourd'hui ; sinon (aucun ne travaille ce jour-là) tous ses
  // managers, pour que l'alerte ne se perde pas. « Managers du magasin » =
  // managers qui le gèrent (cochés pour lui, ou sans magasin coché = tous)
  // et admins (décision #36), comptes actifs.
  async recipientsFor(site: { id: string; companyId: string; timezone: string }, now: Date): Promise<string[]> {
    const managers = await this.prisma.user.findMany({
      where: {
        companyId: site.companyId,
        status: 'active',
        OR: [
          { role: 'admin' },
          { role: 'manager', managedSites: { none: {} } },
          { role: 'manager', managedSites: { some: { siteId: site.id } } },
        ],
      },
      select: { id: true },
    });
    const ids = managers.map((m) => m.id);
    if (ids.length === 0) return [];

    const endOfDay = zonedMidnight(addDaysToDate(localDate(now, site.timezone), 1), site.timezone);
    const shifts = await this.prisma.shift.findMany({
      where: { siteId: site.id, status: 'published', endsAt: { gt: now }, startsAt: { lt: endOfDay } },
      select: { startsAt: true, assignments: { where: { status: { not: 'cancelled' }, userId: { in: ids } }, select: { userId: true } } },
    });
    const onShiftNow = new Set<string>();
    const laterToday = new Set<string>();
    for (const shift of shifts) {
      for (const a of shift.assignments) (shift.startsAt <= now ? onShiftNow : laterToday).add(a.userId);
    }
    if (onShiftNow.size > 0) return [...onShiftNow];
    if (laterToday.size > 0) return [...laterToday];
    return ids;
  }
}

function clockTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('fr-BE', { timeZone, hour: '2-digit', minute: '2-digit' }).format(date);
}
