import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { TimeEntrySource, TimeEntryType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { RotatingQrService } from '../users/rotating-qr.service';
import {
  CLOCK_IN_SETTINGS_SELECT,
  MOBILE_CLOCK_IN_DISABLED_MESSAGE,
  resolveClockInSettings,
} from '../users/clock-in-settings';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { AuthenticatedDevice } from '../site-devices/current-device.decorator';
import { CreateDeviceTimeEntryDto } from './dto/create-device-time-entry.dto';
import { CreateSelfTimeEntryDto } from './dto/create-self-time-entry.dto';
import { CreateManualTimeEntryDto } from './dto/create-manual-time-entry.dto';
import { FindTimeEntriesQueryDto } from './dto/find-time-entries-query.dto';
import { ScanRotatingQrDto } from './dto/scan-rotating-qr.dto';
import { ACTIVE_ENTRY } from './active-entry';

const PRESENCE_TYPES: TimeEntryType[] = ['clock_in', 'clock_out'];
// Au-delà, une arrivée sans départ n'est plus affichée comme une présence
// (journée légale de 11 h maximum + marge pour un shift de nuit).
const MAX_OPEN_SESSION_HOURS = 16;

@Injectable()
export class TimeEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly rotatingQrService: RotatingQrService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // Le kiosk n'a pas accès à /sites/:id/presence (réservé aux managers) pour
  // décider lui-même arrivée/départ — le serveur bascule donc automatiquement
  // clock_in/clock_out selon le dernier pointage de cet employé sur ce site.
  async createFromDevice(device: AuthenticatedDevice, dto: CreateDeviceTimeEntryDto) {
    const user = await this.resolveDeviceUser(device, dto);
    const type = await this.nextClockType(user.id, device.siteId);

    const entry = await this.prisma.timeEntry.create({
      data: {
        userId: user.id,
        siteId: device.siteId,
        deviceId: device.deviceId,
        type,
        timestamp: new Date(),
        source: dto.source,
      },
    });

    this.realtime.emitToCompany(device.companyId, 'time-entries:changed');
    return { ...entry, employee: { firstName: user.firstName, lastName: user.lastName } };
  }

  // Modèle "Basic-Fit" : le téléphone de l'employé génère un QR rotatif
  // (TOTP), la tablette le scanne. Inverse de l'ancien modèle où c'était le
  // téléphone qui scannait le QR fixe de la tablette (voir createSelf,
  // source qr_scan_own_phone + deviceId — laissé en place mais plus utilisé
  // par checkin-mobile depuis ce changement).
  async createFromRotatingQr(device: AuthenticatedDevice, dto: ScanRotatingQrDto) {
    const { userId, code } = this.rotatingQrService.decodePayload(dto.payload);

    // RÈGLE CRITIQUE (voir CLAUDE.md) : le userId vient d'un payload scanné
    // par un device, donc non fiable — on ne fait jamais confiance à un id
    // brut sans le rescoper par companyId avant de vérifier/utiliser quoi
    // que ce soit dessus.
    const user = await this.prisma.user.findFirst({
      where: { id: userId, companyId: device.companyId },
      select: { id: true, firstName: true, lastName: true, ...CLOCK_IN_SETTINGS_SELECT },
    });
    if (!user) {
      throw new UnauthorizedException('Code QR invalide');
    }
    // Le QR rotatif est affiché par l'app mobile : pointage mobile coupé =>
    // ce chemin aussi (décision #35). PIN et badge restent ouverts.
    if (!resolveClockInSettings(user).mobileClockInEnabled) {
      throw new ForbiddenException(MOBILE_CLOCK_IN_DISABLED_MESSAGE);
    }

    const isValid = await this.rotatingQrService.verifyCode(user.id, code);
    if (!isValid) {
      throw new UnauthorizedException('Code expiré ou invalide');
    }

    const type = await this.nextClockType(user.id, device.siteId);

    const entry = await this.prisma.timeEntry.create({
      data: {
        userId: user.id,
        siteId: device.siteId,
        deviceId: device.deviceId,
        type,
        timestamp: new Date(),
        source: 'qr_scan_own_phone',
      },
    });

    this.realtime.emitToCompany(device.companyId, 'time-entries:changed');
    return { ...entry, employee: { firstName: user.firstName, lastName: user.lastName } };
  }

  async createSelf(user: AuthenticatedUser, dto: CreateSelfTimeEntryDto) {
    await this.ensureSelfClockInAllowed(user.userId, dto.source);

    let siteId: string;
    let deviceId: string | undefined;

    if (dto.source === 'qr_scan_own_phone') {
      const device = await this.prisma.siteDevice.findFirst({
        where: { id: dto.deviceId, site: { companyId: user.companyId } },
      });
      if (!device) {
        throw new NotFoundException('Terminal introuvable');
      }
      siteId = device.siteId;
      deviceId = device.id;
    } else if (dto.siteId) {
      const site = await this.prisma.site.findFirst({
        where: { id: dto.siteId, companyId: user.companyId },
      });
      if (!site) {
        throw new NotFoundException('Site introuvable');
      }
      siteId = site.id;
    } else {
      siteId = await this.resolveGpsSite(user, dto.type, dto.geoLat as number, dto.geoLng as number);
    }

    const entry = await this.prisma.timeEntry.create({
      data: {
        userId: user.userId,
        siteId,
        deviceId,
        type: dto.type,
        timestamp: new Date(),
        geoLat: dto.source === 'gps' ? dto.geoLat : undefined,
        geoLng: dto.source === 'gps' ? dto.geoLng : undefined,
        source: dto.source,
      },
    });

    this.realtime.emitToCompany(user.companyId, 'time-entries:changed');
    return entry;
  }

  // Site d'un pointage GPS sans site choisi, du plus fiable au moins fiable :
  // 1. pause/départ : le site du dernier pointage (on termine là où on a
  //    commencé) ; 2. le shift de l'employé en cours ou qui commence dans
  //    les 2 h ; 3. son site de rattachement ; 4. le site géolocalisé le plus
  //    proche de sa position ; 5. l'unique site de l'entreprise.
  private async resolveGpsSite(
    user: AuthenticatedUser,
    type: TimeEntryType,
    geoLat: number,
    geoLng: number,
  ): Promise<string> {
    const now = new Date();
    if (type !== 'clock_in') {
      const last = await this.prisma.timeEntry.findFirst({
        where: {
          ...ACTIVE_ENTRY, userId: user.userId, site: { companyId: user.companyId } },
        orderBy: { timestamp: 'desc' },
        select: { siteId: true },
      });
      if (last) return last.siteId;
    }

    const assignment = await this.prisma.shiftAssignment.findFirst({
      where: {
        userId: user.userId,
        status: { not: 'cancelled' },
        shift: {
          site: { companyId: user.companyId },
          startsAt: { lte: new Date(now.getTime() + 2 * 3600000) },
          endsAt: { gte: now },
        },
      },
      orderBy: { shift: { startsAt: 'asc' } },
      select: { shift: { select: { siteId: true } } },
    });
    if (assignment) return assignment.shift.siteId;

    const requester = await this.prisma.user.findFirst({
      where: { id: user.userId, companyId: user.companyId },
      select: { siteId: true },
    });
    if (requester?.siteId) return requester.siteId;

    const sites = await this.prisma.site.findMany({
      where: { companyId: user.companyId },
      select: { id: true, geoLat: true, geoLng: true },
    });
    // geoLat/geoLng sont des Decimal Prisma : convertis avant le calcul.
    const located = sites
      .filter((s) => s.geoLat != null && s.geoLng != null)
      .map((s) => ({ id: s.id, distance: haversineDistanceMeters(geoLat, geoLng, Number(s.geoLat), Number(s.geoLng)) }));
    if (located.length > 0) {
      return located.reduce((best, s) => (s.distance < best.distance ? s : best)).id;
    }
    if (sites.length === 1) return sites[0].id;
    throw new BadRequestException('Impossible de déterminer le site de ce pointage');
  }

  async createManual(manager: AuthenticatedUser, dto: CreateManualTimeEntryDto) {
    const [site, targetUser] = await Promise.all([
      this.prisma.site.findFirst({ where: { id: dto.siteId, companyId: manager.companyId } }),
      this.prisma.user.findFirst({ where: { id: dto.userId, companyId: manager.companyId } }),
    ]);
    if (!site) {
      throw new NotFoundException('Site introuvable');
    }
    if (!targetUser) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    // Pointage manuel = geste d'un manager : tracé dans le journal d'audit
    // (décision #52), dans la même transaction.
    const entry = await this.prisma.$transaction(async (tx) => {
      const created = await tx.timeEntry.create({
        data: {
          userId: dto.userId,
          siteId: dto.siteId,
          type: dto.type,
          timestamp: new Date(),
          source: 'manual_by_manager',
          createdBy: manager.userId,
          creationReason: dto.creationReason,
        },
      });
      await tx.auditLog.create({
        data: {
          companyId: manager.companyId,
          actorId: manager.userId,
          action: 'time_entry_manual_created',
          targetTable: 'time_entries',
          targetId: created.id,
          payload: { userId: dto.userId, siteId: dto.siteId, type: dto.type, timestamp: created.timestamp.toISOString(), reason: dto.creationReason },
        },
      });
      return created;
    });

    this.realtime.emitToCompany(manager.companyId, 'time-entries:changed');
    return entry;
  }

  findAll(requester: AuthenticatedUser, query: FindTimeEntriesQueryDto) {
    // Un employé ne voit que ses propres pointages, quel que soit ?userId=.
    const targetUserId = requester.role === 'employee' ? requester.userId : query.userId;

    return this.prisma.timeEntry.findMany({
      where: {
        ...ACTIVE_ENTRY,
        site: { companyId: requester.companyId },
        ...(targetUserId ? { userId: targetUserId } : {}),
        ...(query.from || query.to
          ? {
              timestamp: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
      },
      orderBy: { timestamp: 'desc' },
      include: { replaces: { select: { id: true } } },
    }).then((entries) =>
      // `isCorrection` : pointage saisi par un manager pour en corriger un
      // autre (l'original, écarté, n'est pas renvoyé).
      entries.map(({ replaces, ...entry }) => ({ ...entry, isCorrection: replaces !== null })),
    );
  }

  // Présents en ce moment + tous ceux qui ont pointé aujourd'hui (jour civil
  // dans le fuseau du site, comme ensureAvailable — voir CLAUDE.md #21), même
  // déjà repartis. Chacun avec ses pointages de la journée (arrivée, pauses,
  // départ) pour le détail côté manager.
  async getPresence(companyId: string, siteId: string, now: Date = new Date()) {
    const site = await this.prisma.site.findFirst({ where: { id: siteId, companyId } });
    if (!site) {
      throw new NotFoundException('Site introuvable');
    }
    const dayStart = startOfZonedDay(now, site.timezone ?? 'Europe/Brussels');
    // Une arrivée sans départ depuis plus de MAX_OPEN_SESSION_HOURS n'est plus
    // une présence mais un départ oublié : sans cette limite, un clock_in
    // jamais refermé affichait l'employé « en poste » pendant des semaines.
    const staleBefore = new Date(now.getTime() - MAX_OPEN_SESSION_HOURS * 3_600_000);
    // Une session encore utile aujourd'hui (shift de nuit ouvert à minuit) a
    // commencé au plus MAX_OPEN_SESSION_HOURS avant minuit — plus tôt, elle
    // serait de toute façon un départ oublié. Inutile de charger tout
    // l'historique du site.
    const lookback = new Date(dayStart.getTime() - MAX_OPEN_SESSION_HOURS * 3_600_000);

    const clockEntries = await this.prisma.timeEntry.findMany({
      where: {
        ...ACTIVE_ENTRY, siteId, type: { in: PRESENCE_TYPES }, timestamp: { gte: lookback } },
      orderBy: { timestamp: 'asc' },
      select: { userId: true, type: true, timestamp: true, source: true, geoLat: true, geoLng: true },
    });

    // Par employé : dernier clock_in/clock_out (présent si c'est un clock_in),
    // dernier clock_in (mode de pointage + chrono "depuis"), et début de la
    // fenêtre de pointages à montrer — minuit local, ou plus tôt si une
    // session était déjà ouverte à minuit (shift de nuit), pour ne pas perdre
    // l'heure d'arrivée de la veille.
    type ClockEntry = (typeof clockEntries)[number];
    const lastClockByUser = new Map<string, ClockEntry>();
    const lastClockInByUser = new Map<string, ClockEntry>();
    const windowStartByUser = new Map<string, Date>();
    for (const entry of clockEntries) {
      if (entry.timestamp < dayStart) {
        windowStartByUser.set(entry.userId, entry.type === 'clock_in' ? entry.timestamp : dayStart);
      }
      lastClockByUser.set(entry.userId, entry);
      if (entry.type === 'clock_in') lastClockInByUser.set(entry.userId, entry);
    }
    const windowStartFor = (userId: string) => windowStartByUser.get(userId) ?? dayStart;

    const queryStart = new Date(
      Math.min(dayStart.getTime(), ...[...windowStartByUser.values()].map((d) => d.getTime())),
    );
    const recentEntries = await this.prisma.timeEntry.findMany({
      where: {
        ...ACTIVE_ENTRY, siteId, timestamp: { gte: queryStart } },
      orderBy: { timestamp: 'asc' },
      select: { userId: true, type: true, timestamp: true, source: true },
    });

    const entriesByUser = new Map<string, { type: TimeEntryType; timestamp: Date; source: TimeEntrySource }[]>();
    for (const { userId, ...entry } of recentEntries) {
      if (entry.timestamp < windowStartFor(userId)) continue;
      entriesByUser.set(userId, [...(entriesByUser.get(userId) ?? []), entry]);
    }
    for (const [userId, last] of lastClockByUser) {
      if (last.type === 'clock_in' && !entriesByUser.has(userId)) entriesByUser.set(userId, []);
    }

    if (entriesByUser.size === 0) {
      return [];
    }

    const users = await this.prisma.user.findMany({
      where: { id: { in: [...entriesByUser.keys()] } },
      select: { id: true, firstName: true, lastName: true },
    });
    const siteLat = site.geoLat != null ? Number(site.geoLat) : null;
    const siteLng = site.geoLng != null ? Number(site.geoLng) : null;

    return users.map((u) => {
      const entries = entriesByUser.get(u.id)!;
      const clockIn = lastClockInByUser.get(u.id);
      const isOpen = lastClockByUser.get(u.id)?.type === 'clock_in';
      // Session ouverte depuis trop longtemps : départ non pointé, pas présent.
      const missingClockOut = isOpen && clockIn !== undefined && clockIn.timestamp < staleBefore;
      const isPresent = isOpen && !missingClockOut;
      const since = clockIn?.timestamp ?? entries[0].timestamp;

      // En pause = la dernière pause ouverte depuis l'arrivée n'a pas de fin.
      const lastBreak = [...entries]
        .reverse()
        .find((e) => e.timestamp >= since && (e.type === 'break_start' || e.type === 'break_end'));
      const onBreak = isPresent && lastBreak?.type === 'break_start';
      const status: PresenceStatus = !isPresent ? 'left' : onBreak ? 'on_break' : 'present';

      const source = clockIn?.source ?? entries[0].source;
      const geoLat = clockIn?.geoLat != null ? Number(clockIn.geoLat) : null;
      const geoLng = clockIn?.geoLng != null ? Number(clockIn.geoLng) : null;
      const distanceFromSiteMeters =
        source === 'gps' && geoLat !== null && geoLng !== null && siteLat !== null && siteLng !== null
          ? haversineDistanceMeters(geoLat, geoLng, siteLat, siteLng)
          : null;

      return {
        ...u,
        status,
        since,
        breakSince: onBreak ? lastBreak!.timestamp : null,
        missingClockOut,
        source,
        geoLat,
        geoLng,
        distanceFromSiteMeters,
        entries,
      };
    });
  }

  private async resolveDeviceUser(device: AuthenticatedDevice, dto: CreateDeviceTimeEntryDto) {
    if (dto.source === 'badge_scan') {
      const user = await this.prisma.user.findFirst({
        where: { badgeCode: dto.badgeCode, companyId: device.companyId },
        select: { id: true, firstName: true, lastName: true },
      });
      if (!user) {
        throw new UnauthorizedException('Badge inconnu');
      }
      return user;
    }

    // userId vient du device (choix dans la liste du kiosk) : verifyPin le
    // rescope par companyId avant toute vérification (règle critique #1).
    const user = await this.usersService.verifyPin(device.companyId, dto.userId ?? '', dto.pin ?? '');
    if (!user) {
      throw new UnauthorizedException('PIN incorrect');
    }
    return user;
  }

  // Arrivée ou départ, déduit du dernier pointage. Une arrivée restée
  // ouverte plus de MAX_OPEN_SESSION_HOURS est un départ oublié (comme dans
  // getPresence) : le pointage suivant est une nouvelle arrivée, pas le
  // départ de cette vieille session.
  private async nextClockType(userId: string, siteId: string, now: Date = new Date()): Promise<TimeEntryType> {
    const last = await this.prisma.timeEntry.findFirst({
      where: {
        ...ACTIVE_ENTRY, userId, siteId, type: { in: PRESENCE_TYPES } },
      orderBy: { timestamp: 'desc' },
      select: { type: true, timestamp: true },
    });
    const staleBefore = now.getTime() - MAX_OPEN_SESSION_HOURS * 3_600_000;
    return last?.type === 'clock_in' && last.timestamp.getTime() >= staleBefore ? 'clock_out' : 'clock_in';
  }

  // Chaque méthode d'auto-pointage a son propre réglage (indépendants,
  // décisions #9 et #35) : le GPS suit gpsClockInEnabled, l'ancien chemin QR
  // côté téléphone suit mobileClockInEnabled. Surcharge individuelle >
  // réglage entreprise, voir resolveClockInSettings.
  private async ensureSelfClockInAllowed(userId: string, source: CreateSelfTimeEntryDto['source']) {
    const requester = await this.prisma.user.findUnique({
      where: { id: userId },
      select: CLOCK_IN_SETTINGS_SELECT,
    });
    const settings = resolveClockInSettings(requester);
    if (source === 'gps' && !settings.gpsClockInEnabled) {
      throw new ForbiddenException("Le pointage GPS n'est pas autorisé pour cet utilisateur");
    }
    if (source !== 'gps' && !settings.mobileClockInEnabled) {
      throw new ForbiddenException(MOBILE_CLOCK_IN_DISABLED_MESSAGE);
    }
  }
}

type PresenceStatus = 'present' | 'on_break' | 'left';

// Minuit (heure locale du site) du jour civil contenant `instant`, en UTC.
// Le décalage est celui de l'instant lui-même — faux d'une heure seulement
// si un changement d'heure tombait entre minuit et maintenant, ce qui n'arrive
// pas en Europe (bascule à 2h/3h du matin, avant toute ouverture de site).
function startOfZonedDay(instant: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(instant)
    .reduce<Record<string, number>>((acc, p) => {
      if (p.type !== 'literal') acc[p.type] = Number(p.value);
      return acc;
    }, {});
  const wallClockAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offsetMs = wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - offsetMs);
}

// Distance à vol d'oiseau (formule de Haversine), en mètres — sert au
// manager à juger si un pointage GPS est cohérent avec une présence réelle
// sur le site (voir sites/presence).
function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}
