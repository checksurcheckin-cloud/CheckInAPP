import { DEVICE_OFFLINE_AFTER_MS } from '../site-devices/device-monitor.service';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AbsenceType, ContractType } from '@prisma/client';
import { covers, dateKeyToUtc, utcToDateKey } from '../absences/absence-rules';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { TimeEntriesService } from '../time-entries/time-entries.service';
import { ComplianceService } from '../compliance/compliance.service';
import { StaffingNeedsService, localSlot, sameNeed } from '../staffing-needs/staffing-needs.service';
import { addDaysToDate, localDate, mondayOf, weekdayOfDate, zonedMidnight } from './dashboard-time';
import { ACTIVE_ENTRY } from '../time-entries/active-entry';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Au-delà, un shift commencé sans arrivée pointée est signalé en retard.
export const LATE_AFTER_MINUTES = 10;
// Une arrivée pointée jusqu'à 3 h avant le début compte pour ce shift.
const EARLY_CLOCK_IN_HOURS = 3;
// Même limite que la présence (MAX_OPEN_SESSION_HOURS, TimeEntriesService) :
// au-delà, une arrivée sans départ est un départ oublié, pas du travail.
const MAX_OPEN_SESSION_HOURS = 16;
// Créneau libre sans candidat qui commence bientôt : à pousser.
const URGENT_OPEN_SHIFT_HOURS = 72;
const FULL_TIME_WEEKLY_MINUTES = 40 * 60;
const LIST_LIMIT = 8;

const FULL_DAY_START = '00:00';
const FULL_DAY_END = '23:59';

type SiteInfo = { id: string; name: string; timezone: string; workSource: 'clock' | 'schedule' };

export interface DashboardPerson {
  userId: string;
  name: string;
}

export interface ManagerDashboard {
  generatedAt: string;
  // Magasins couverts par ce tableau de bord (un seul si siteId est donné).
  // workSource 'schedule' = magasin sans pointage (décision #47).
  sites: { id: string; name: string; workSource: 'clock' | 'schedule' }[];
  planningMode: 'free' | 'needs';
  today: {
    date: string;
    present: number;
    onBreak: number;
    // Shifts publiés et assignés qui commencent plus tard aujourd'hui.
    expectedLater: number;
    late: (DashboardPerson & { shiftId: string; siteName: string; startsAt: string; endsAt: string; minutesLate: number })[];
    missingClockOut: (DashboardPerson & { siteName: string; since: string })[];
    // Absences acceptées qui couvrent aujourd'hui (décision #42).
    absent: (DashboardPerson & { type: AbsenceType; until: string })[];
    openShifts: { date: string; shiftId: string; siteName: string; startsAt: string; endsAt: string; roleNeeded: string | null }[];
    openShiftsToday: number;
    openShiftsTomorrow: number;
    // Mode « selon les besoins » seulement : personnes demandées / assignées.
    needs: { today: { wanted: number; covered: number }; tomorrow: { wanted: number; covered: number } } | null;
    devicesOffline: { deviceId: string; label: string; siteName: string; lastSeenAt: string }[];
  };
  toHandle: {
    // Échanges et créneaux libres avec au moins un candidat à départager.
    approvals: number;
    // Échanges proposés que personne n'a encore pris.
    swapsWithoutCandidate: number;
    // Brouillons pas encore terminés, cette semaine et la suivante.
    draftsThisWeek: number;
    draftsNextWeek: number;
    // Alertes de conformité sur les 7 prochains jours (hors simples rappels).
    compliance: {
      errors: number;
      warnings: number;
      items: (DashboardPerson & { severity: 'error' | 'warning'; date: string; message: string })[];
    };
    // Créneaux libres sans candidat qui commencent dans les 72 h.
    urgentOpenShifts: number;
    // Demandes d'absence (congés…) en attente de décision.
    absenceRequests: number;
    // Shifts à venir (cette semaine et la suivante) dont le titulaire est
    // absent : à couvrir.
    shiftsToCover: { shiftId: string; userId: string; name: string; siteName: string; startsAt: string; endsAt: string }[];
  };
  week: {
    weekStart: string;
    days: { date: string; plannedMinutes: number; workedMinutes: number; openShifts: number; missingNeeds: number | null }[];
    employees: (DashboardPerson & {
      contractType: ContractType | null;
      contractMinutes: number | null;
      plannedMinutes: number;
      workedMinutes: number;
      overContract: boolean;
    })[];
    // 7 prochains jours (à partir d'aujourd'hui), indisponibilités déclarées.
    unavailabilities: { date: string; people: (DashboardPerson & { label: string })[] }[];
  };
}

// Tableau de bord d'accueil des managers (web-manager) : ce qui se passe
// aujourd'hui, ce qui attend une action, et la semaine en cours. Lecture
// seule, calculée à la demande — limitée aux magasins gérés (décision #36).
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly siteScope: SiteScopeService,
    private readonly timeEntries: TimeEntriesService,
    private readonly compliance: ComplianceService,
    private readonly staffingNeeds: StaffingNeedsService,
  ) {}

  async get(user: AuthenticatedUser, siteId?: string, now = new Date()): Promise<ManagerDashboard> {
    const { companyId } = user;
    const sites = await this.resolveSites(user, siteId);
    const siteIds = sites.map((s) => s.id);
    const siteById = new Map(sites.map((s) => [s.id, s]));
    // Fuseau de référence pour « aujourd'hui » et la semaine affichée ;
    // chaque shift reste lu dans le fuseau de son propre site.
    const timeZone = sites[0]?.timezone ?? 'Europe/Brussels';
    const today = localDate(now, timeZone);
    const tomorrow = addDaysToDate(today, 1);
    const weekStart = mondayOf(today);
    const weekDates = Array.from({ length: 7 }, (_, i) => addDaysToDate(weekStart, i));
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { planningMode: true } });
    const planningMode = company?.planningMode ?? 'free';

    const empty: ManagerDashboard = {
      generatedAt: now.toISOString(),
      sites: [],
      planningMode,
      today: {
        date: today,
        present: 0,
        onBreak: 0,
        expectedLater: 0,
        late: [],
        missingClockOut: [],
        absent: [],
        openShifts: [],
        openShiftsToday: 0,
        openShiftsTomorrow: 0,
        needs: null,
        devicesOffline: [],
      },
      toHandle: {
        approvals: 0,
        swapsWithoutCandidate: 0,
        draftsThisWeek: 0,
        draftsNextWeek: 0,
        compliance: { errors: 0, warnings: 0, items: [] },
        urgentOpenShifts: 0,
        absenceRequests: 0,
        shiftsToCover: [],
      },
      week: {
        weekStart,
        days: weekDates.map((date) => ({ date, plannedMinutes: 0, workedMinutes: 0, openShifts: 0, missingNeeds: null })),
        employees: [],
        unavailabilities: [],
      },
    };
    if (sites.length === 0) return empty;

    // Shifts de la semaine en cours et de la suivante (brouillons à publier).
    const rangeStart = new Date(zonedMidnight(weekStart, timeZone).getTime() - DAY);
    const rangeEnd = zonedMidnight(addDaysToDate(weekStart, 14), timeZone);
    const [shifts, users, presenceBySite] = await Promise.all([
      this.prisma.shift.findMany({
        where: { siteId: { in: siteIds }, status: { not: 'cancelled' }, startsAt: { gte: rangeStart, lt: rangeEnd } },
        select: {
          id: true,
          siteId: true,
          startsAt: true,
          endsAt: true,
          roleNeeded: true,
          status: true,
          assignments: { where: { status: { not: 'cancelled' } }, select: { userId: true } },
          _count: { select: { applications: true } },
        },
        orderBy: { startsAt: 'asc' },
      }),
      this.prisma.user.findMany({
        where: { companyId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          siteId: true,
          status: true,
          contractType: true,
          weeklyContractHours: true,
        },
      }),
      Promise.all(sites.map(async (s) => [s.id, await this.timeEntries.getPresence(companyId, s.id, now)] as const)),
    ]);
    const userById = new Map(users.map((u) => [u.id, u]));
    const nameOf = (id: string) => {
      const u = userById.get(id);
      return u ? `${u.firstName} ${u.lastName}` : 'Employé inconnu';
    };
    const dateOfShift = (s: { siteId: string; startsAt: Date }) =>
      localDate(s.startsAt, siteById.get(s.siteId)?.timezone ?? timeZone);
    const minutesOf = (s: { startsAt: Date; endsAt: Date }) => Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
    const isOpen = (s: (typeof shifts)[number]) => s.status === 'published' && s.assignments.length === 0 && s.endsAt > now;

    // --- Aujourd'hui -------------------------------------------------------
    const dashboard = empty;
    dashboard.sites = sites.map(({ id, name, workSource }) => ({ id, name, workSource }));
    // Tablettes muettes (décision #54) des magasins qui pointent ; une
    // tablette jamais connectée n'est pas une coupure.
    const clockSiteIds = sites.filter((s) => s.workSource === 'clock').map((s) => s.id);
    if (clockSiteIds.length > 0) {
      const silent = await this.prisma.siteDevice.findMany({
        where: { siteId: { in: clockSiteIds }, lastSeenAt: { lt: new Date(now.getTime() - DEVICE_OFFLINE_AFTER_MS) } },
        select: { id: true, deviceLabel: true, siteId: true, lastSeenAt: true },
        orderBy: { lastSeenAt: 'asc' },
      });
      dashboard.today.devicesOffline = silent.map((d) => ({
        deviceId: d.id,
        label: d.deviceLabel,
        siteName: siteById.get(d.siteId)!.name,
        lastSeenAt: d.lastSeenAt!.toISOString(),
      }));
    }
    for (const [sId, presence] of presenceBySite) {
      for (const p of presence) {
        if (p.status === 'present') dashboard.today.present++;
        if (p.status === 'on_break') dashboard.today.onBreak++;
        if (p.missingClockOut) {
          dashboard.today.missingClockOut.push({
            userId: p.id,
            name: `${p.firstName} ${p.lastName}`,
            siteName: siteById.get(sId)!.name,
            since: p.since.toISOString(),
          });
        }
      }
    }

    // Absences des employés de ces magasins (ou sans magasin) : acceptées
    // pour l'Accueil et les shifts à couvrir, en attente pour « À traiter ».
    const inScope = new Set(users.filter((u) => u.siteId === null || siteIds.includes(u.siteId)).map((u) => u.id));
    const absences = (
      await this.prisma.absence.findMany({
        where: {
          companyId,
          status: { in: ['approved', 'requested'] },
          endDate: { gte: dateKeyToUtc(today) },
        },
        select: { userId: true, type: true, status: true, startDate: true, endDate: true },
      })
    ).filter((a) => inScope.has(a.userId));
    const approved = absences.filter((a) => a.status === 'approved');
    const isAbsent = (userId: string, date: string) => approved.some((a) => a.userId === userId && covers(a, date));
    dashboard.today.absent = approved
      .filter((a) => covers(a, today))
      .map((a) => ({ userId: a.userId, name: nameOf(a.userId), type: a.type, until: utcToDateKey(a.endDate) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    dashboard.toHandle.absenceRequests = absences.filter((a) => a.status === 'requested').length;
    dashboard.toHandle.shiftsToCover = shifts
      .filter((s) => s.endsAt > now)
      .flatMap((s) =>
        s.assignments
          .filter((a) => isAbsent(a.userId, dateOfShift(s)))
          .map((a) => ({
            shiftId: s.id,
            userId: a.userId,
            name: nameOf(a.userId),
            siteName: siteById.get(s.siteId)!.name,
            startsAt: s.startsAt.toISOString(),
            endsAt: s.endsAt.toISOString(),
          })),
      );

    const todayShifts = shifts.filter((s) => s.status === 'published' && dateOfShift(s) === today);
    dashboard.today.expectedLater = todayShifts
      .filter((s) => s.startsAt > now)
      .reduce((n, s) => n + s.assignments.length, 0);

    // Un magasin en mode horaire ne pointe pas (décision #47) : pas de retard
    // à y signaler, l'arrivée n'y est jamais enregistrée.
    const lateCandidates = todayShifts.filter(
      (s) =>
        siteById.get(s.siteId)?.workSource !== 'schedule' &&
        s.assignments.length > 0 && s.startsAt.getTime() <= now.getTime() - LATE_AFTER_MINUTES * 60_000 && s.endsAt > now,
    );
    if (lateCandidates.length > 0) {
      const earliest = Math.min(...lateCandidates.map((s) => s.startsAt.getTime()));
      const clockIns = await this.prisma.timeEntry.findMany({
        where: {
          ...ACTIVE_ENTRY,
          siteId: { in: siteIds },
          type: 'clock_in',
          userId: { in: [...new Set(lateCandidates.flatMap((s) => s.assignments.map((a) => a.userId)))] },
          timestamp: { gte: new Date(earliest - EARLY_CLOCK_IN_HOURS * HOUR), lte: now },
        },
        select: { userId: true, siteId: true, timestamp: true },
      });
      for (const s of lateCandidates) {
        // Un absent (maladie, congé) n'est pas « en retard » : son shift est
        // à couvrir, compté à part.
        for (const a of s.assignments.filter((x) => !isAbsent(x.userId, today))) {
          const arrived = clockIns.some(
            (c) =>
              c.userId === a.userId &&
              c.siteId === s.siteId &&
              c.timestamp.getTime() >= s.startsAt.getTime() - EARLY_CLOCK_IN_HOURS * HOUR,
          );
          if (arrived) continue;
          dashboard.today.late.push({
            userId: a.userId,
            name: nameOf(a.userId),
            shiftId: s.id,
            siteName: siteById.get(s.siteId)!.name,
            startsAt: s.startsAt.toISOString(),
            endsAt: s.endsAt.toISOString(),
            minutesLate: Math.floor((now.getTime() - s.startsAt.getTime()) / 60_000),
          });
        }
      }
      dashboard.today.late.sort((a, b) => b.minutesLate - a.minutesLate);
    }

    const openSoon = shifts.filter((s) => isOpen(s) && [today, tomorrow].includes(dateOfShift(s)));
    dashboard.today.openShiftsToday = openSoon.filter((s) => dateOfShift(s) === today).length;
    dashboard.today.openShiftsTomorrow = openSoon.length - dashboard.today.openShiftsToday;
    dashboard.today.openShifts = openSoon.slice(0, LIST_LIMIT).map((s) => ({
      date: dateOfShift(s),
      shiftId: s.id,
      siteName: siteById.get(s.siteId)!.name,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      roleNeeded: s.roleNeeded,
    }));

    // --- Besoins (mode « selon les besoins ») -------------------------------
    // Par jour : personnes demandées et personnes réellement assignées sur un
    // shift qui correspond au besoin (même règle que ensureShiftMatchesNeed).
    let needsByDate: Map<string, { wanted: number; covered: number }> | null = null;
    if (planningMode === 'needs') {
      needsByDate = new Map();
      const lastDate = tomorrow > weekDates[6] ? tomorrow : weekDates[6];
      for (const site of sites) {
        const resolved = await this.staffingNeeds.resolve(companyId, site.id, weekStart, lastDate);
        for (const day of resolved) {
          const slots = shifts
            .filter((s) => s.siteId === site.id && s.assignments.length > 0)
            .map((s) => ({ ...localSlot(s.startsAt, s.endsAt, site.timezone), roleNeeded: s.roleNeeded || null }))
            .filter((slot) => slot.date === day.date);
          const total = needsByDate.get(day.date) ?? { wanted: 0, covered: 0 };
          for (const line of day.needs) {
            const assigned = slots.filter((slot) => sameNeed(line, slot)).length;
            total.wanted += line.count;
            total.covered += Math.min(line.count, assigned);
          }
          needsByDate.set(day.date, total);
        }
      }
      const none = { wanted: 0, covered: 0 };
      dashboard.today.needs = { today: needsByDate.get(today) ?? none, tomorrow: needsByDate.get(tomorrow) ?? none };
    }

    // --- À traiter ----------------------------------------------------------
    const [offers, openWithApplicants, urgentOpenShifts] = await Promise.all([
      this.prisma.shiftOffer.findMany({
        where: { status: 'open', shiftAssignment: { shift: { siteId: { in: siteIds }, endsAt: { gt: now } } } },
        select: { _count: { select: { candidates: true } } },
      }),
      this.prisma.shift.count({
        where: {
          siteId: { in: siteIds },
          status: 'published',
          startsAt: { gt: now },
          assignments: { none: { status: { not: 'cancelled' } } },
          applications: { some: {} },
        },
      }),
      this.prisma.shift.count({
        where: {
          siteId: { in: siteIds },
          status: 'published',
          endsAt: { gt: now },
          startsAt: { lt: new Date(now.getTime() + URGENT_OPEN_SHIFT_HOURS * HOUR) },
          assignments: { none: { status: { not: 'cancelled' } } },
          applications: { none: {} },
        },
      }),
    ]);
    dashboard.toHandle.approvals = offers.filter((o) => o._count.candidates > 0).length + openWithApplicants;
    dashboard.toHandle.swapsWithoutCandidate = offers.filter((o) => o._count.candidates === 0).length;
    dashboard.toHandle.urgentOpenShifts = urgentOpenShifts;
    const nextWeek = addDaysToDate(weekStart, 7);
    for (const s of shifts) {
      if (s.status !== 'draft' || s.endsAt <= now) continue;
      const date = dateOfShift(s);
      if (date >= weekStart && date < nextWeek) dashboard.toHandle.draftsThisWeek++;
      else if (date >= nextWeek) dashboard.toHandle.draftsNextWeek++;
    }

    // Conformité sur les 7 prochains jours. Un manager limité (ou un magasin
    // choisi) : magasin par magasin, doublons retirés (un employé peut
    // travailler dans deux de ces magasins).
    const window = { from: now.toISOString(), to: new Date(now.getTime() + 7 * DAY).toISOString() };
    const scope = await this.siteScope.managedSiteIds(user);
    const reports =
      !siteId && !scope
        ? [await this.compliance.check(companyId, window, now)]
        : await Promise.all(siteIds.map((id) => this.compliance.check(companyId, { ...window, siteId: id }, now)));
    const seen = new Set<string>();
    for (const v of reports.flatMap((r) => r.violations)) {
      if (v.severity === 'info') continue;
      const key = `${v.ruleId}|${v.userId}|${v.date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (v.severity === 'error') dashboard.toHandle.compliance.errors++;
      else dashboard.toHandle.compliance.warnings++;
      dashboard.toHandle.compliance.items.push({
        userId: v.userId,
        name: nameOf(v.userId),
        severity: v.severity,
        date: v.date,
        message: v.message,
      });
    }
    dashboard.toHandle.compliance.items = dashboard.toHandle.compliance.items
      .sort((a, b) => (a.severity === b.severity ? a.date.localeCompare(b.date) : a.severity === 'error' ? -1 : 1))
      .slice(0, LIST_LIMIT);

    // --- Semaine ------------------------------------------------------------
    const days = new Map(dashboard.week.days.map((d) => [d.date, d]));
    const plannedByUser = new Map<string, number>();
    for (const s of shifts) {
      const day = days.get(dateOfShift(s));
      if (!day) continue;
      for (const a of s.assignments) {
        day.plannedMinutes += minutesOf(s);
        plannedByUser.set(a.userId, (plannedByUser.get(a.userId) ?? 0) + minutesOf(s));
      }
      if (isOpen(s)) day.openShifts++;
    }
    if (needsByDate) {
      for (const day of dashboard.week.days) {
        const n = needsByDate.get(day.date);
        day.missingNeeds = n ? n.wanted - n.covered : 0;
      }
    }

    const workedByUser = await this.workedMinutes(siteIds, siteById, timeZone, weekStart, now, days);

    const weekUserIds = new Set([...plannedByUser.keys(), ...workedByUser.keys()]);
    dashboard.week.employees = [...weekUserIds]
      .map((id) => {
        const u = userById.get(id);
        const contractType = u?.contractType ?? null;
        const contractMinutes =
          contractType === 'part_time' && u?.weeklyContractHours
            ? Math.round(u.weeklyContractHours * 60)
            : contractType === 'full_time' || contractType === null
              ? FULL_TIME_WEEKLY_MINUTES
              : null;
        const plannedMinutes = plannedByUser.get(id) ?? 0;
        return {
          userId: id,
          name: nameOf(id),
          contractType,
          contractMinutes,
          plannedMinutes,
          workedMinutes: workedByUser.get(id) ?? 0,
          overContract: contractMinutes !== null && plannedMinutes > contractMinutes,
        };
      })
      .sort((a, b) => Number(b.overContract) - Number(a.overContract) || b.plannedMinutes - a.plannedMinutes);

    dashboard.week.unavailabilities = await this.unavailabilities(
      users.filter((u) => u.status !== 'disabled' && (u.siteId === null || siteIds.includes(u.siteId))),
      today,
      nameOf,
    );

    return dashboard;
  }

  // Magasins du tableau de bord : ceux du périmètre de l'utilisateur, ou le
  // seul magasin demandé (qui doit en faire partie).
  private async resolveSites(user: AuthenticatedUser, siteId?: string): Promise<SiteInfo[]> {
    const scope = await this.siteScope.managedSiteIds(user);
    const sites = await this.prisma.site.findMany({
      where: { companyId: user.companyId, ...(scope ? { id: { in: scope } } : {}) },
      select: { id: true, name: true, timezone: true, workSource: true },
      orderBy: { name: 'asc' },
    });
    if (!siteId) return sites.map((s) => ({ ...s, timezone: s.timezone ?? 'Europe/Brussels' }));
    const site = sites.find((s) => s.id === siteId);
    if (!site) {
      const exists = await this.prisma.site.findFirst({ where: { id: siteId, companyId: user.companyId } });
      if (!exists) throw new NotFoundException('Site introuvable');
      throw new ForbiddenException('Ce magasin ne fait pas partie de votre périmètre');
    }
    return [{ ...site, timezone: site.timezone ?? 'Europe/Brussels' }];
  }

  // Heures réellement pointées cette semaine (arrivée -> départ, pauses
  // déduites), rattachées au jour de l'arrivée. Une session encore ouverte
  // compte jusqu'à maintenant, sauf départ oublié (plus de 16 h).
  private async workedMinutes(
    siteIds: string[],
    siteById: Map<string, SiteInfo>,
    timeZone: string,
    weekStart: string,
    now: Date,
    days: Map<string, { workedMinutes: number }>,
  ): Promise<Map<string, number>> {
    const from = zonedMidnight(weekStart, timeZone);
    const entries = await this.prisma.timeEntry.findMany({
      where: {
        ...ACTIVE_ENTRY,
        siteId: { in: siteIds },
        timestamp: { gte: new Date(from.getTime() - MAX_OPEN_SESSION_HOURS * HOUR), lte: now },
      },
      select: { userId: true, siteId: true, type: true, timestamp: true },
      orderBy: { timestamp: 'asc' },
    });

    const byKey = new Map<string, typeof entries>();
    for (const e of entries) {
      const key = `${e.userId}|${e.siteId}`;
      byKey.set(key, [...(byKey.get(key) ?? []), e]);
    }

    const worked = new Map<string, number>();
    for (const list of byKey.values()) {
      let start: Date | null = null;
      let breakStart: Date | null = null;
      let breaks = 0;
      const close = (end: Date) => {
        if (!start) return;
        if (breakStart) breaks += end.getTime() - breakStart.getTime();
        const minutes = Math.max(0, Math.round((end.getTime() - start.getTime() - breaks) / 60_000));
        const day = days.get(localDate(start, siteById.get(list[0].siteId)?.timezone ?? timeZone));
        if (day && minutes > 0) {
          day.workedMinutes += minutes;
          worked.set(list[0].userId, (worked.get(list[0].userId) ?? 0) + minutes);
        }
        start = null;
        breakStart = null;
        breaks = 0;
      };
      for (const e of list) {
        if (e.type === 'clock_in') {
          // Arrivée sans départ avant : la session précédente est un départ
          // oublié, on ne la compte pas.
          start = e.timestamp;
          breakStart = null;
          breaks = 0;
        } else if (e.type === 'clock_out') {
          close(e.timestamp);
        } else if (e.type === 'break_start' && start) {
          breakStart = e.timestamp;
        } else if (e.type === 'break_end' && start && breakStart) {
          breaks += e.timestamp.getTime() - breakStart.getTime();
          breakStart = null;
        }
      }
      if (start && now.getTime() - (start as Date).getTime() < MAX_OPEN_SESSION_HOURS * HOUR) close(now);
    }
    return worked;
  }

  // Indisponibilités déclarées des 7 prochains jours : l'exception à la date
  // prime sur la récurrence du jour de la semaine (décision #8).
  private async unavailabilities(
    users: { id: string }[],
    today: string,
    nameOf: (id: string) => string,
  ): Promise<ManagerDashboard['week']['unavailabilities']> {
    if (users.length === 0) return [];
    const dates = Array.from({ length: 7 }, (_, i) => addDaysToDate(today, i));
    const rows = await this.prisma.availability.findMany({
      where: {
        userId: { in: users.map((u) => u.id) },
        OR: [
          { specificDate: { gte: new Date(`${dates[0]}T00:00:00Z`), lte: new Date(`${dates[6]}T00:00:00Z`) } },
          { specificDate: null, dayOfWeek: { not: null } },
        ],
      },
      select: { userId: true, dayOfWeek: true, specificDate: true, startTime: true, endTime: true, isAvailable: true },
    });

    return dates
      .map((date) => {
        const weekday = weekdayOfDate(date);
        const people = users.flatMap((u) => {
          const mine = rows.filter((r) => r.userId === u.id);
          const row =
            mine.find((r) => r.specificDate?.toISOString().slice(0, 10) === date) ??
            mine.find((r) => r.specificDate === null && r.dayOfWeek === weekday);
          if (!row || row.isAvailable) return [];
          const label =
            row.startTime === FULL_DAY_START && row.endTime === FULL_DAY_END
              ? 'Toute la journée'
              : row.endTime === FULL_DAY_END
                ? `Dès ${row.startTime}`
                : row.startTime === FULL_DAY_START
                  ? `Jusqu'à ${row.endTime}`
                  : `${row.startTime}–${row.endTime}`;
          return [{ userId: u.id, name: nameOf(u.id), label }];
        });
        return { date, people: people.sort((a, b) => a.name.localeCompare(b.name)) };
      })
      .filter((d) => d.people.length > 0);
  }
}
