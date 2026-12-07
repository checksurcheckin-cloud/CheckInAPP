import { createHash, randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';

// Historique de démo : septembre et octobre 2026 complets pour tous les
// employés rattachés à un magasin, plus décembre 2026 (mois en cours) pour
// ceux qui n'ont pas déjà un mois complet (les employés du scénario paie
// gardent le leur). À lancer APRÈS seed.ts (et seed-payroll-demo.ts si
// voulu), UNIQUEMENT sur une base locale.
//
// Décembre : shifts déjà présents conservés (leurs jours sont sautés),
// planning publié jusqu'au 20 et brouillon ensuite, fermé le 25, pointages
// seulement jusqu'à maintenant (un shift en cours n'a que son arrivée).
// Ses shifts et absences ont des identifiants fixes (employé + jour) : un
// nouveau lancement les remplace sans toucher au reste du mois.
//
// Pour chaque employé, selon son contrat : planning publié (temps plein
// 5 jours sur 6, temps partiel 3-4 jours, étudiant le week-end, flexi en
// soirée, quelques dimanches) et pointages réalistes (PIN ou QR — badges
// masqués au lancement, décision #50 —,
// arrivée et départ à quelques minutes près, pause de 30 min au-delà de
// 6 h). Quelques imprévus pour alimenter Prestations : retards, heures sup,
// départs oubliés, shift sans pointage, et des absences (maladie, congés,
// petit chômage, formation).
//
// Rejouable : les shifts, pointages, absences, prestations et périodes de
// paie de septembre-octobre de ces employés sont effacés puis recréés à
// l'identique (tirage pseudo-aléatoire à graine fixe).
//
// Un employé sans contrat reçoit un contrat, un statut et un matricule
// (jamais écrasés s'ils existent déjà).

const prisma = new PrismaClient();

// time_entries est en ajout seul (trigger, décision #52) : une purge de démo
// doit lever le verrou pour sa propre transaction.
async function purgeTimeEntries(where: Prisma.TimeEntryWhereInput) {
  await prisma.$transaction([
    prisma.$executeRawUnsafe("SET LOCAL checkin.allow_time_entry_purge = 'on'"),
    prisma.timeEntry.deleteMany({ where }),
  ]);
}

// Un pointage corrigé par un manager a un remplaçant (décision #52) : le
// supprimer en cascade ne supprime pas le remplaçant, qui resterait actif à
// côté du pointage régénéré. On les purge aussi (remplaçants de remplaçants
// compris).
async function purgeTimeEntriesWithReplacements(ids: string[]) {
  const all = new Set(ids);
  let frontier = ids;
  while (frontier.length) {
    const corrections = await prisma.timeEntryCorrection.findMany({
      where: { timeEntryId: { in: frontier }, replacementEntryId: { not: null } },
      select: { replacementEntryId: true },
    });
    frontier = corrections.map((c) => c.replacementEntryId!).filter((id) => !all.has(id));
    frontier.forEach((id) => all.add(id));
  }
  await purgeTimeEntries({ id: { in: [...all] } });
}

// Avant de supprimer des shifts : tout ce qui les référence sur le marché (offres
// d'échange et leurs candidats, candidatures sur créneau libre), sinon la
// suppression échoue sur une clé étrangère.
async function deleteMarketRows(shiftIds: string[]) {
  const assignments = await prisma.shiftAssignment.findMany({ where: { shiftId: { in: shiftIds } }, select: { id: true } });
  const offers = await prisma.shiftOffer.findMany({ where: { shiftAssignmentId: { in: assignments.map((a) => a.id) } }, select: { id: true } });
  await prisma.shiftOfferCandidate.deleteMany({ where: { offerId: { in: offers.map((o) => o.id) } } });
  await prisma.shiftOffer.deleteMany({ where: { id: { in: offers.map((o) => o.id) } } });
  await prisma.shiftApplication.deleteMany({ where: { shiftId: { in: shiftIds } } });
}

const url = process.env.DATABASE_URL ?? '';
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error('Refusé : cet historique de démo ne tourne que sur une base locale (DATABASE_URL vers localhost).');
  process.exit(1);
}

const MONTHS = [
  { year: 2026, month: 9 },
  { year: 2026, month: 10 },
];
const RANGE_START = new Date(Date.UTC(2026, 8, 1));
const RANGE_END = new Date(Date.UTC(2026, 10, 1));
const DECEMBER = { year: 2026, month: 12, publishedUntil: 20, closed: [25] };
// Un employé qui a déjà au moins autant de shifts en décembre (scénario
// paie) garde son mois tel quel.
const FULL_MONTH_SHIFTS = 8;
const NOW = new Date();

// Identifiant fixe (forme UUID) dérivé d'une clé.
function stableId(key: string) {
  const h = createHash('sha1').update(`history-demo:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Graine fixe : mêmes données à chaque lancement.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20260901);
const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
const chance = (p: number) => random() < p;
const jitter = (max: number) => Math.round((random() * 2 - 1) * max);

// Heure de Bruxelles -> Date UTC (gère le passage à l'heure d'hiver du
// 25 octobre).
function brussels(year: number, month: number, day: number, minutes: number): Date {
  const probe = new Date(Date.UTC(year, month - 1, day, 12));
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', hourCycle: 'h23' }).format(probe);
  const offset = Number(local) - 12;
  return new Date(Date.UTC(year, month - 1, day, 0, minutes - offset * 60));
}
const H = (h: number, m = 0) => h * 60 + m;

type Contract = 'full_time' | 'part_time' | 'student' | 'flexi_job';
interface Employee {
  id: string;
  email: string;
  siteId: string;
  contract: Contract;
  weeklyHours: number | null;
  index: number;
}

// Créneaux (début, fin) en minutes, heure locale.
const DAY_SLOTS: [number, number][] = [
  [H(7, 30), H(16)],
  [H(8, 30), H(17)],
  [H(9), H(17, 30)],
  [H(11, 30), H(20)],
  [H(12), H(20, 30)],
];
const PART_SLOTS: [number, number][] = [
  [H(9), H(15)],
  [H(10), H(16)],
  [H(14), H(20)],
  [H(9), H(17)],
];
const STUDENT_SLOTS: [number, number][] = [
  [H(10), H(16)],
  [H(13), H(18)],
  [H(14), H(19)],
];
const FLEXI_SLOTS: [number, number][] = [
  [H(17), H(21)],
  [H(18), H(22)],
];
// Pas de badge_scan : badges masqués au lancement (décision #50).
const SOURCES: ('pin_code' | 'qr_scan_own_phone')[] = ['pin_code', 'pin_code', 'qr_scan_own_phone'];

async function main() {
  const company = await prisma.company.findFirst({ where: { name: 'Horaires Demo' } });
  if (!company) throw new Error('Lancez d’abord prisma/seed.ts');
  const manager = await prisma.user.findFirstOrThrow({ where: { email: 'manager@test.local', companyId: company.id } });

  const users = await prisma.user.findMany({
    where: { companyId: company.id, role: 'employee', status: 'active', siteId: { not: null } },
    orderBy: { email: 'asc' },
  });

  // Contrats manquants : 60 % temps plein, 20 % temps partiel, 10 %
  // étudiant, 10 % flexi.
  const contractMix: { contract: Contract; hours: number | null }[] = [
    { contract: 'full_time', hours: null },
    { contract: 'full_time', hours: null },
    { contract: 'part_time', hours: 24 },
    { contract: 'full_time', hours: null },
    { contract: 'student', hours: null },
    { contract: 'full_time', hours: null },
    { contract: 'part_time', hours: 30 },
    { contract: 'full_time', hours: null },
    { contract: 'flexi_job', hours: null },
    { contract: 'full_time', hours: null },
  ];
  const employees: Employee[] = [];
  let filled = 0;
  for (const [index, u] of users.entries()) {
    let contract = u.contractType as Contract | null;
    let weeklyHours = u.weeklyContractHours;
    if (!contract) {
      const mix = contractMix[index % contractMix.length];
      contract = mix.contract;
      weeklyHours = mix.hours;
      await prisma.user.update({
        where: { id: u.id },
        data: {
          contractType: contract,
          weeklyContractHours: weeklyHours,
          payrollStatus: u.payrollStatus ?? (index % 2 === 0 ? 'blue_collar' : 'white_collar'),
          externalPayrollId: u.externalPayrollId ?? `0002${String(index + 1).padStart(2, '0')}`,
        },
      });
      filled++;
    }
    employees.push({ id: u.id, email: u.email, siteId: u.siteId!, contract, weeklyHours, index });
  }
  const ids = employees.map((e) => e.id);

  // Repartir propre sur septembre-octobre pour ces employés.
  const oldAssignments = await prisma.shiftAssignment.findMany({
    where: { userId: { in: ids }, shift: { startsAt: { gte: RANGE_START, lt: RANGE_END } } },
    select: { id: true, shiftId: true },
  });
  await deleteMarketRows(oldAssignments.map((a) => a.shiftId));
  await prisma.shiftAssignment.deleteMany({ where: { id: { in: oldAssignments.map((a) => a.id) } } });
  await prisma.shift.deleteMany({ where: { id: { in: oldAssignments.map((a) => a.shiftId) }, assignments: { none: {} } } });
  await purgeTimeEntries({ userId: { in: ids }, timestamp: { gte: RANGE_START, lt: RANGE_END } });
  await prisma.absence.deleteMany({ where: { userId: { in: ids }, startDate: { gte: RANGE_START, lt: RANGE_END } } });
  const workEntries = await prisma.workEntry.findMany({
    where: { companyId: company.id, date: { gte: RANGE_START, lt: RANGE_END } },
    select: { id: true },
  });
  await prisma.workEntryAudit.deleteMany({ where: { workEntryId: { in: workEntries.map((w) => w.id) } } });
  await prisma.workEntry.deleteMany({ where: { id: { in: workEntries.map((w) => w.id) } } });
  await prisma.workAnomalyAck.deleteMany({ where: { companyId: company.id, key: { contains: ':2026-09-' } } });
  await prisma.workAnomalyAck.deleteMany({ where: { companyId: company.id, key: { contains: ':2026-10-' } } });
  await prisma.payrollExport.deleteMany({ where: { companyId: company.id, month: { in: ['2026-09', '2026-10'] } } });
  await prisma.payPeriod.deleteMany({ where: { companyId: company.id, month: { in: ['2026-09', '2026-10'] } } });

  // Absences : jours sans shift ni pointage (l'absence est comptée).
  // Jours d'absence par employé (`id|année-mois-jour`) : ceux qu'on génère et
  // ceux déjà en base (demandée ou acceptée). Aucun shift n'y est généré, et
  // aucune absence générée ne les chevauche (interdit par l'app, décision #42).
  const absentDays = new Set<string>();
  const markExistingAbsences = async (from: Date, to: Date) => {
    const rows = await prisma.absence.findMany({
      where: { userId: { in: ids }, status: { in: ['requested', 'approved'] }, startDate: { lt: to }, endDate: { gte: from } },
      select: { userId: true, startDate: true, endDate: true },
    });
    for (const a of rows) {
      for (let t = a.startDate.getTime(); t <= a.endDate.getTime(); t += 86_400_000) {
        const d = new Date(t);
        absentDays.add(`${a.userId}|${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`);
      }
    }
  };
  // Une absence d'août qui déborde sur septembre n'est pas effacée ci-dessus.
  await markExistingAbsences(RANGE_START, RANGE_END);
  const absences: Prisma.AbsenceCreateManyInput[] = [];
  // Renvoie false si l'absence n'est pas créée (pas d'employé, ou chevauchement).
  const absence = (e: Employee | undefined, type: string, y: number, m: number, from: number, to: number, note: string | null = null) => {
    if (!e) return false;
    for (let d = from; d <= to; d++) if (absentDays.has(`${e.id}|${y}-${m}-${d}`)) return false;
    const decidedAt = new Date(Date.UTC(y, m - 1, Math.max(1, from - 7), 9));
    absences.push({
      companyId: company.id,
      userId: e.id,
      type: type as never,
      status: 'approved',
      startDate: new Date(Date.UTC(y, m - 1, from)),
      endDate: new Date(Date.UTC(y, m - 1, to)),
      note,
      certificateReceived: type === 'sick' || type === 'work_accident',
      requestedBy: type === 'sick' || type === 'work_accident' ? manager.id : e.id,
      decidedBy: manager.id,
      decidedAt: decidedAt > NOW ? NOW : decidedAt,
    });
    for (let d = from; d <= to; d++) absentDays.add(`${e.id}|${y}-${m}-${d}`);
    return true;
  };
  const fullTimers = employees.filter((e) => e.contract === 'full_time');
  const nth = (list: Employee[], i: number): Employee | undefined => (list.length ? list[i % list.length] : undefined);
  // Fin des vacances d'été (septembre) et congés d'automne (fin octobre).
  absence(nth(fullTimers, 0), 'annual_leave', 2026, 9, 1, 5, 'Fin des vacances d’été');
  absence(nth(fullTimers, 3), 'annual_leave', 2026, 9, 7, 11, 'Vacances');
  absence(nth(fullTimers, 5), 'annual_leave', 2026, 10, 26, 30, 'Congés d’automne');
  absence(nth(fullTimers, 7), 'annual_leave', 2026, 10, 19, 23, 'Vacances');
  // Maladies (certificat reçu).
  absence(nth(fullTimers, 1), 'sick', 2026, 9, 14, 16);
  absence(nth(employees, 9), 'sick', 2026, 9, 22, 23);
  absence(nth(fullTimers, 2), 'sick', 2026, 10, 5, 9);
  absence(nth(employees, 14), 'sick', 2026, 10, 13, 13);
  // Accident du travail, petit chômage, formation.
  absence(nth(fullTimers, 4), 'work_accident', 2026, 10, 1, 2, 'Chute en réserve');
  absence(nth(employees, 11), 'family_leave', 2026, 9, 25, 25, 'Mariage d’un frère');
  absence(nth(employees, 17), 'family_leave', 2026, 10, 16, 16, 'Déménagement');
  absence(nth(fullTimers, 6), 'training', 2026, 9, 29, 29, 'Formation sécurité incendie');

  const shifts: Prisma.ShiftCreateManyInput[] = [];
  const assignments: Prisma.ShiftAssignmentCreateManyInput[] = [];
  const entries: Prisma.TimeEntryCreateManyInput[] = [];
  const stats = { shifts: 0, drafts: 0, late: 0, overtime: 0, missingOut: 0, noShow: 0 };

  // Un mois de planning et de pointages. `keep` : jours déjà planifiés à ne
  // pas toucher ; `publishedUntil` : brouillons au-delà ; `closed` : jours de
  // fermeture ; `stable` : identifiants fixes (décembre).
  const generate = (
    year: number,
    month: number,
    people: Employee[],
    opts: { keep?: Set<string>; publishedUntil?: number; closed?: number[]; stable?: boolean } = {},
  ) => {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (const e of people) {
      // Lundi = 0 … dimanche = 6 ; jour de repos du temps plein (hors
      // dimanche) qui tourne chaque semaine.
      for (let d = 1; d <= lastDay; d++) {
        if (opts.closed?.includes(d) || opts.keep?.has(`${e.id}|${d}`)) continue;
        const weekday = (new Date(Date.UTC(year, month - 1, d)).getUTCDay() + 6) % 7;
        const week = Math.floor((d + ((new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7) - 1) / 7);
        const training = absences.find(
          (a) => a.userId === e.id && a.type === 'training' && (a.startDate as Date).getUTCMonth() === month - 1 && (a.startDate as Date).getUTCDate() === d,
        );
        if (absentDays.has(`${e.id}|${year}-${month}-${d}`) && !training) continue;

        let slot: [number, number] | null = null;
        switch (e.contract) {
          case 'full_time': {
            const rest = (e.index + week) % 6;
            // Un dimanche par mois pour quelques-uns (magasin ouvert).
            if (weekday === 6) {
              if ((e.index + month) % 5 === 0 && week === 2) slot = [H(10), H(18)];
            } else if (weekday !== rest) {
              slot = DAY_SLOTS[(e.index + week) % DAY_SLOTS.length];
            }
            break;
          }
          case 'part_time': {
            const days = (e.weeklyHours ?? 24) >= 30 ? [0, 1, 3, 4, 5] : [1, 3, 5];
            const shifted = days.map((x) => (x + e.index) % 6);
            if (weekday !== 6 && shifted.includes(weekday)) slot = PART_SLOTS[(e.index + week + weekday) % PART_SLOTS.length];
            break;
          }
          case 'student':
            if (weekday === 5 || (weekday === 2 && week % 2 === 0)) slot = STUDENT_SLOTS[(week + weekday) % STUDENT_SLOTS.length];
            break;
          case 'flexi_job':
            if (weekday === 4 || weekday === 5) slot = FLEXI_SLOTS[(week + weekday) % FLEXI_SLOTS.length];
            break;
        }
        // La formation se donne en journée, à la place du shift.
        if (training) slot = [H(9), H(17)];
        if (!slot) continue;

        const shiftId = opts.stable ? stableId(`shift:${e.id}:${year}-${month}-${d}`) : randomUUID();
        const startsAt = brussels(year, month, d, slot[0]);
        const endsAt = brussels(year, month, d, slot[1]);
        const draft = opts.publishedUntil !== undefined && d > opts.publishedUntil;
        shifts.push({ id: shiftId, siteId: e.siteId, startsAt, endsAt, status: draft ? 'draft' : 'published', createdBy: manager.id });
        assignments.push({ shiftId, userId: e.id, status: 'confirmed' });
        stats.shifts++;
        if (draft) stats.drafts++;
        // Formation, shift à venir ou brouillon (jamais travaillé tant qu'il
        // n'est pas publié) : pas de pointage.
        if (training || draft || startsAt > NOW) continue;

        // Imprévus, rares.
        if (chance(0.006)) {
          stats.noShow++;
          continue; // shift sans aucun pointage
        }
        const source = pick(SOURCES);
        const at = (minutes: number) => brussels(year, month, d, minutes);
        // Jamais de pointage dans le futur : un shift en cours n'a que ce qui
        // est déjà passé.
        const clock = (type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end', when: Date) => {
          if (when > NOW) return;
          // Décembre : identifiant fixe, pour n'effacer au prochain lancement
          // que nos propres pointages (jamais un pointage fait à la main).
          const id = opts.stable ? stableId(`entry:${shiftId}:${type}`) : undefined;
          entries.push({ ...(id ? { id } : {}), userId: e.id, siteId: e.siteId, type, timestamp: when, source });
        };
        const lateBy = chance(0.04) ? 10 + Math.floor(random() * 25) : 0;
        if (lateBy) stats.late++;
        clock('clock_in', at(slot[0] - 4 + jitter(3) + lateBy));
        const length = slot[1] - slot[0];
        if (length > 6 * 60) {
          const breakAt = slot[0] + Math.floor(length / 2) - 15 + jitter(20);
          clock('break_start', at(breakAt));
          clock('break_end', at(breakAt + 30 + jitter(4)));
        }
        if (chance(0.008)) {
          stats.missingOut++;
          continue; // départ oublié
        }
        const overtime = chance(0.035) ? 45 + Math.floor(random() * 90) : 0;
        if (overtime) stats.overtime++;
        clock('clock_out', at(slot[1] + 2 + Math.abs(jitter(6)) + overtime));
      }
    }
  };

  for (const { year, month } of MONTHS) generate(year, month, employees);

  // Décembre : seulement ceux qui n'ont pas déjà leur mois (scénario paie),
  // sans toucher à leurs shifts existants.
  // Bornes du mois en dates (absences, à minuit UTC) et en instants locaux
  // (shifts : un shift du 1er à 00:30 à Bruxelles est le 30 novembre en UTC).
  const decStart = new Date(Date.UTC(DECEMBER.year, DECEMBER.month - 1, 1));
  const decEnd = new Date(Date.UTC(DECEMBER.year, DECEMBER.month, 1));
  const decLocalStart = brussels(DECEMBER.year, DECEMBER.month, 1, 0);
  const decLocalEnd = brussels(DECEMBER.year, DECEMBER.month + 1, 1, 0);
  const decIds = (people: Employee[]) => {
    const list: string[] = [];
    for (const e of people) for (let d = 1; d <= 31; d++) list.push(stableId(`shift:${e.id}:${DECEMBER.year}-${DECEMBER.month}-${d}`));
    return list;
  };
  // Nettoyage de nos shifts de décembre d'un lancement précédent.
  const previousDec = decIds(employees);
  const ownEntries = previousDec.flatMap((shiftId) =>
    (['clock_in', 'clock_out', 'break_start', 'break_end'] as const).map((type) => stableId(`entry:${shiftId}:${type}`)),
  );
  await purgeTimeEntriesWithReplacements(ownEntries);
  await deleteMarketRows(previousDec);
  await prisma.shiftAssignment.deleteMany({ where: { shiftId: { in: previousDec } } });
  await prisma.shift.deleteMany({ where: { id: { in: previousDec } } });
  const decAbsenceIds = employees.map((e) => stableId(`absence:${e.id}:${DECEMBER.year}-${DECEMBER.month}`));
  await prisma.absence.deleteMany({ where: { id: { in: decAbsenceIds } } });

  const existing = await prisma.shiftAssignment.findMany({
    where: { userId: { in: ids }, status: { not: 'cancelled' }, shift: { startsAt: { gte: decLocalStart, lt: decLocalEnd } } },
    select: { userId: true, shift: { select: { startsAt: true } } },
  });
  const keep = new Set<string>();
  const countByUser = new Map<string, number>();
  for (const a of existing) {
    const day = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', day: 'numeric' }).format(a.shift.startsAt));
    keep.add(`${a.userId}|${day}`);
    countByUser.set(a.userId, (countByUser.get(a.userId) ?? 0) + 1);
  }
  // Absences déjà encodées en décembre : leurs jours restent sans shift, et
  // aucune absence générée ne les chevauche.
  await markExistingAbsences(decStart, decEnd);
  const decPeople = employees.filter((e) => (countByUser.get(e.id) ?? 0) < FULL_MONTH_SHIFTS);
  // Quelques absences de décembre (identifiants fixes) : une maladie passée,
  // des congés de fin d'année.
  const decAbsence = (e: Employee | undefined, type: string, from: number, to: number, note: string | null = null) => {
    if (!e) return;
    for (let d = from; d <= to; d++) if (keep.has(`${e.id}|${d}`)) return; // pas sur un jour déjà planifié
    const before = absences.length;
    if (!absence(e, type, DECEMBER.year, DECEMBER.month, from, to, note)) return;
    absences[before].id = stableId(`absence:${e.id}:${DECEMBER.year}-${DECEMBER.month}`);
  };
  const decFull = decPeople.filter((e) => e.contract === 'full_time');
  decAbsence(decFull[0], 'sick', 1, 2);
  decAbsence(decFull[2], 'annual_leave', 21, 24, 'Congés de fin d’année');
  decAbsence(decFull[4], 'annual_leave', 28, 31, 'Congés de fin d’année');
  generate(DECEMBER.year, DECEMBER.month, decPeople, { keep, publishedUntil: DECEMBER.publishedUntil, closed: DECEMBER.closed, stable: true });

  await prisma.shift.createMany({ data: shifts });
  await prisma.shiftAssignment.createMany({ data: assignments });
  await prisma.timeEntry.createMany({ data: entries });
  await prisma.absence.createMany({ data: absences });

  console.log(`Historique septembre-octobre 2026 : ${employees.length} employés (${filled} contrats complétés) ; décembre : ${decPeople.length} employés complétés.`);
  console.log(
    `${stats.shifts} shifts (${stats.drafts} brouillons), ${entries.length} pointages, ${absences.length} absences acceptées — ` +
      `imprévus : ${stats.late} retards, ${stats.overtime} heures sup, ${stats.missingOut} départs oubliés, ${stats.noShow} shifts sans pointage.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
