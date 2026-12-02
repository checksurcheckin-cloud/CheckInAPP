import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

// Scénario de démo « paie » (décisions #42 à #46), à lancer APRÈS seed.ts,
// UNIQUEMENT sur une base locale : il refuse toute autre base.
//
// Sur le mois précédent (complet) et le mois en cours (shifts jusqu'à la fin
// du mois, pointages seulement jusqu'à maintenant), il met en place de quoi
// tester toute la chaîne pointage -> prestations -> anomalies -> clôture ->
// export :
// - un compte admin (admin@test.local / password123) ;
// - statut ouvrier/employé, contrat et matricule secrétariat des employés —
//   sauf Lucas Petit, laissé sans matricule (bloque l'export, à compléter
//   dans Équipe) ;
// - les codes de paie d'un secrétariat fictif — sauf SUPP_SAM, laissé vide
//   (bloque l'export, à compléter dans Codes de paie) ;
// - des cas précis : heures sup, oubli de départ, pointage sans shift,
//   nuit du samedi au dimanche, 11 novembre presté, shift sans pointage,
//   maladie et petit chômage acceptés, une demande de congé en attente.

const prisma = new PrismaClient();

const url = process.env.DATABASE_URL ?? '';
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error('Refusé : ce scénario de démo ne tourne que sur une base locale (DATABASE_URL vers localhost).');
  process.exit(1);
}

// Heures de Bruxelles (UTC+1 en hiver, UTC+2 en été) pour un mois donné.
function monthHelpers(year: number, month: number) {
  const mm = String(month).padStart(2, '0');
  const day = (d: number) => `${year}-${mm}-${String(d).padStart(2, '0')}`;
  const brussels = (d: number, h: number, m = 0): Date => {
    const probe = new Date(Date.UTC(year, month - 1, d, 12));
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', hourCycle: 'h23' }).format(probe);
    const offset = Number(local) - 12;
    return new Date(Date.UTC(year, month - 1, d, h - offset, m));
  };
  return { mm, day, brussels };
}

const now = new Date();
const current = { year: now.getFullYear(), month: now.getMonth() + 1 };
const previous = now.getMonth() === 0 ? { year: now.getFullYear() - 1, month: 12 } : { year: now.getFullYear(), month: now.getMonth() };

const PROFILES: { email: string; contractType: string; hours?: number; payrollStatus: string; id: string | null }[] = [
  { email: 'employee@test.local', contractType: 'full_time', payrollStatus: 'white_collar', id: '000101' },
  { email: 'thomas.lefevre@test.local', contractType: 'full_time', payrollStatus: 'white_collar', id: '000102' },
  { email: 'sophie.vandamme@test.local', contractType: 'part_time', hours: 24, payrollStatus: 'white_collar', id: '000103' },
  { email: 'karim.benali@test.local', contractType: 'full_time', payrollStatus: 'blue_collar', id: '000104' },
  { email: 'julie.meunier@test.local', contractType: 'student', payrollStatus: 'white_collar', id: '000105' },
  { email: 'nabil.amrani@test.local', contractType: 'full_time', payrollStatus: 'blue_collar', id: '000106' },
  { email: 'amelie.dubois@test.local', contractType: 'part_time', hours: 30, payrollStatus: 'white_collar', id: '000107' },
  { email: 'lucas.petit@test.local', contractType: 'flexi_job', payrollStatus: 'white_collar', id: null },
];

// Codes d'un secrétariat social fictif. SUPP_SAM volontairement absent.
const MAPPINGS: { code: string; status?: string; externalCode: string; externalLabel: string; exportUnit: string }[] = [
  { code: 'PREST_NORM', externalCode: '1000', externalLabel: 'Prestations', exportUnit: 'hours_decimal' },
  { code: 'PREST_NORM', status: 'student', externalCode: '1050', externalLabel: 'Prestations étudiant', exportUnit: 'hours_hhmm' },
  { code: 'PREST_NORM', status: 'flexi_job', externalCode: '1060', externalLabel: 'Prestations flexi', exportUnit: 'hours_decimal' },
  { code: 'PREST_FORM', externalCode: '1020', externalLabel: 'Formation', exportUnit: 'hours_decimal' },
  { code: 'HCOMP', externalCode: '1150', externalLabel: 'Heures complémentaires', exportUnit: 'hours_decimal' },
  { code: 'HS', externalCode: '1100', externalLabel: 'Heures sup. 50 %', exportUnit: 'hours_decimal' },
  { code: 'HS_VOL', externalCode: '1110', externalLabel: 'Heures sup. volontaires', exportUnit: 'hours_decimal' },
  { code: 'SUPP_NUIT', externalCode: '1210', externalLabel: 'Prime de nuit', exportUnit: 'hours_decimal' },
  { code: 'SUPP_DIM', externalCode: '1300', externalLabel: 'Supplément dimanche', exportUnit: 'hours_decimal' },
  { code: 'SUPP_FERIE', externalCode: '1310', externalLabel: 'Jour férié presté', exportUnit: 'hours_decimal' },
  { code: 'CONGE_LEGAL', externalCode: '4000', externalLabel: 'Vacances légales', exportUnit: 'days' },
  { code: 'FERIE', externalCode: '4100', externalLabel: 'Jour férié', exportUnit: 'days' },
  { code: 'MALADIE', externalCode: '5000', externalLabel: 'Maladie', exportUnit: 'days' },
  { code: 'ACC_TRAV', externalCode: '5100', externalLabel: 'Accident du travail', exportUnit: 'days' },
  { code: 'PETIT_CHOM', externalCode: '6000', externalLabel: 'Petit chômage', exportUnit: 'days' },
  { code: 'ABS_NON_REM', externalCode: '7000', externalLabel: 'Absence non rémunérée', exportUnit: 'hours_decimal' },
  { code: 'ABS_INJ', externalCode: '7100', externalLabel: 'Absence injustifiée', exportUnit: 'hours_decimal' },
];

async function main() {
  const company = await prisma.company.findFirst({ where: { name: 'Horaires Demo' } });
  if (!company) throw new Error('Lancez d’abord prisma/seed.ts');
  await prisma.company.update({ where: { id: company.id }, data: { jointCommittee: '201' } });
  const sites = await prisma.site.findMany({ where: { companyId: company.id }, orderBy: { name: 'asc' } });
  const site = sites[0];
  const manager = await prisma.user.findFirstOrThrow({ where: { email: 'manager@test.local' } });

  const admin = await prisma.user.upsert({
    where: { email: 'admin@test.local' },
    update: { role: 'admin', companyId: company.id },
    create: {
      companyId: company.id,
      email: 'admin@test.local',
      passwordHash: await bcrypt.hash('password123', 12),
      firstName: 'Alex',
      lastName: 'Admin',
      role: 'admin',
      status: 'active',
    },
  });

  const users = new Map<string, string>();
  for (const p of PROFILES) {
    const u = await prisma.user.update({
      where: { email: p.email },
      data: {
        contractType: p.contractType as never,
        weeklyContractHours: p.hours ?? null,
        payrollStatus: p.payrollStatus as never,
        externalPayrollId: p.id,
        siteId: site.id,
      },
    });
    users.set(p.email, u.id);
  }
  const id = (email: string) => users.get(email)!;

  // Repartir propre sur les données paie.
  await prisma.payrollExport.deleteMany({ where: { companyId: company.id } });
  await prisma.payPeriod.deleteMany({ where: { companyId: company.id } });
  await prisma.workAnomalyAck.deleteMany({ where: { companyId: company.id } });
  await prisma.workEntryAudit.deleteMany({ where: { companyId: company.id } });
  await prisma.workEntry.deleteMany({ where: { companyId: company.id } });
  await prisma.absence.deleteMany({ where: { companyId: company.id } });
  await prisma.payCodeMapping.deleteMany({ where: { companyId: company.id } });

  for (const m of MAPPINGS) {
    await prisma.payCodeMapping.create({
      data: {
        companyId: company.id,
        code: m.code,
        status: m.status ?? 'all',
        externalCode: m.externalCode,
        externalLabel: m.externalLabel,
        exportUnit: m.exportUnit,
        updatedBy: admin.id,
      },
    });
  }

  const ctx = { companyId: company.id, siteId: site.id, managerId: manager.id, id };
  const nov = await seedMonth(ctx, previous.year, previous.month, false);
  const dec = await seedMonth(ctx, current.year, current.month, true);

  // Demande de congé en attente (mois en cours + 3 semaines).
  const next = new Date(now.getTime() + 21 * 86_400_000);
  await prisma.absence.create({
    data: {
      companyId: company.id,
      userId: id('thomas.lefevre@test.local'),
      type: 'annual_leave',
      status: 'requested',
      startDate: new Date(Date.UTC(next.getFullYear(), next.getMonth(), next.getDate())),
      endDate: new Date(Date.UTC(next.getFullYear(), next.getMonth(), next.getDate() + 4)),
      note: 'Vacances en famille',
      requestedBy: id('thomas.lefevre@test.local'),
    },
  });

  console.log(`Scénario paie prêt : ${nov} journées ordinaires sur ${previous.month}/${previous.year}, ${dec} sur ${current.month}/${current.year} (+ cas particuliers).`);
  console.log('Admin : admin@test.local / password123 — Manager : manager@test.local / password123');
}

interface MonthContext {
  companyId: string;
  siteId: string;
  managerId: string;
  id: (email: string) => string;
}

// Un mois du scénario. `inProgress` : mois en cours — shifts sur tout le
// mois, mais aucun pointage dans le futur.
async function seedMonth({ companyId, siteId, managerId, id }: MonthContext, year: number, month: number, inProgress: boolean) {
  const { day, brussels } = monthHelpers(year, month);
  const from = new Date(`${day(1)}T00:00:00Z`);
  const to = new Date(Date.UTC(year, month, 1));
  const site = { id: siteId };
  const manager = { id: managerId };
  const company = { id: companyId };
  const scenarioUsers = PROFILES.map((p) => id(p.email));

  // Les jours du scénario sont nettoyés pour ces employés (shifts et
  // pointages du jeu de base), puis recréés à l'identique à chaque lancement.
  const oldAssignments = await prisma.shiftAssignment.findMany({
    where: { userId: { in: scenarioUsers }, shift: { startsAt: { gte: from, lt: to } } },
    select: { id: true, shiftId: true },
  });
  const offers = await prisma.shiftOffer.findMany({ where: { shiftAssignmentId: { in: oldAssignments.map((a) => a.id) } }, select: { id: true } });
  await prisma.shiftOfferCandidate.deleteMany({ where: { offerId: { in: offers.map((o) => o.id) } } });
  await prisma.shiftOffer.deleteMany({ where: { id: { in: offers.map((o) => o.id) } } });
  await prisma.shiftAssignment.deleteMany({ where: { id: { in: oldAssignments.map((a) => a.id) } } });
  await prisma.shiftApplication.deleteMany({ where: { shiftId: { in: oldAssignments.map((a) => a.shiftId) } } });
  await prisma.shift.deleteMany({ where: { id: { in: oldAssignments.map((a) => a.shiftId) }, assignments: { none: {} } } });
  await prisma.timeEntry.deleteMany({ where: { userId: { in: scenarioUsers }, timestamp: { gte: from, lt: to } } });
  const openShifts = { siteId: site.id, startsAt: { gte: from, lt: to }, assignments: { none: {} } };
  await prisma.shiftApplication.deleteMany({ where: { shift: openShifts } });
  await prisma.shift.deleteMany({ where: openShifts });

  // Mois en cours : planning publié jusqu'au 13, brouillon au-delà.
  const statusFor = (d: number) => (inProgress && d > 13 ? 'draft' : 'published');
  const shift = async (email: string | null, d: number, startH: number, endH: number, endDay = d) => {
    const s = await prisma.shift.create({
      data: { siteId: site.id, startsAt: brussels(d, startH), endsAt: brussels(endDay, endH), status: statusFor(d), createdBy: manager.id },
    });
    if (email) await prisma.shiftAssignment.create({ data: { shiftId: s.id, userId: id(email), status: 'confirmed' } });
  };
  const clock = async (email: string, type: string, at: Date) => {
    if (at > now) return; // jamais de pointage dans le futur
    await prisma.timeEntry.create({ data: { userId: id(email), siteId: site.id, type: type as never, timestamp: at, source: 'badge_scan' } });
  };
  const workday = async (email: string, d: number, startH: number, endH: number, opts: { breakAt?: number; outH?: number; outM?: number } = {}) => {
    await clock(email, 'clock_in', brussels(d, startH, 2));
    if (opts.breakAt) {
      await clock(email, 'break_start', brussels(d, opts.breakAt));
      await clock(email, 'break_end', brussels(d, opts.breakAt, 30));
    }
    await clock(email, 'clock_out', brussels(d, opts.outH ?? endH, opts.outM ?? 1));
  };

  // Semaine ordinaire pour tout le monde : lun.-ven. 9 h - 17 h 30 (30 min
  // de pause) les jours ouvrables du mois, hors cas particuliers.
  const special = new Set<string>();
  const mark = (email: string, d: number) => special.add(`${email}|${d}`);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

  // Absences acceptées (leurs jours ne reçoivent pas de journée ordinaire).
  const absence = async (email: string, type: string, start: number, end: number, status: string, note?: string) => {
    await prisma.absence.create({
      data: {
        companyId: company.id,
        userId: id(email),
        type: type as never,
        status: status as never,
        startDate: new Date(`${day(start)}T00:00:00Z`),
        endDate: new Date(`${day(end)}T00:00:00Z`),
        note: note ?? null,
        certificateReceived: type === 'sick',
        requestedBy: status === 'requested' ? id(email) : manager.id,
        ...(status === 'approved' ? { decidedBy: manager.id, decidedAt: new Date() } : {}),
      },
    });
    for (let d = start; d <= end; d++) mark(email, d);
  };
  if (!inProgress) {
    // 1. Heures sup : Thomas, prévu 9-17, reste jusqu'à 19 h.
    mark('thomas.lefevre@test.local', 10);
    await shift('thomas.lefevre@test.local', 10, 9, 17);
    await workday('thomas.lefevre@test.local', 10, 9, 17, { breakAt: 13, outH: 19 });
    // 2. Oubli de départ : Karim pointe l'arrivée, jamais le départ.
    mark('karim.benali@test.local', 12);
    await shift('karim.benali@test.local', 12, 8, 16);
    await clock('karim.benali@test.local', 'clock_in', brussels(12, 8, 3));
    // 3. Pointage sans shift : Julie (étudiante) vient le samedi 14 sans être prévue.
    mark('julie.meunier@test.local', 14);
    await workday('julie.meunier@test.local', 14, 10, 14);
    // 4. Nuit du samedi au dimanche : Sophie 18 h -> 2 h.
    mark('sophie.vandamme@test.local', 21);
    await shift('sophie.vandamme@test.local', 21, 18, 2, 22);
    await clock('sophie.vandamme@test.local', 'clock_in', brussels(21, 17, 58));
    await clock('sophie.vandamme@test.local', 'clock_out', brussels(22, 2, 4));
    // 5. 11 novembre (férié) presté : Nabil 9-13.
    if (month === 11) {
      mark('nabil.amrani@test.local', 11);
      await shift('nabil.amrani@test.local', 11, 9, 13);
      await workday('nabil.amrani@test.local', 11, 9, 13);
    }
    // 6. Shift sans aucun pointage : Eric le 26.
    mark('employee@test.local', 26);
    await shift('employee@test.local', 26, 9, 17);

    await absence('amelie.dubois@test.local', 'sick', 17, 20, 'approved');
    await absence('lucas.petit@test.local', 'family_leave', 24, 24, 'approved', 'Mariage');
  } else {
    // Mois en cours (au 2 décembre : seuls les 1er et 2 sont passés).
    // 1. Heures sup : Thomas, prévu 9-17, reste jusqu'à 19 h le 1er.
    mark('thomas.lefevre@test.local', 1);
    await shift('thomas.lefevre@test.local', 1, 9, 17);
    await workday('thomas.lefevre@test.local', 1, 9, 17, { breakAt: 13, outH: 19 });
    // 2. Oubli de départ : Karim le 1er.
    mark('karim.benali@test.local', 1);
    await shift('karim.benali@test.local', 1, 8, 16);
    await clock('karim.benali@test.local', 'clock_in', brussels(1, 8, 3));
    // 3. Pointage sans shift : Julie vient le 2 de 14 h à 18 h.
    mark('julie.meunier@test.local', 2);
    await workday('julie.meunier@test.local', 2, 14, 18);
    // 4. Shift sans aucun pointage : Eric le 2.
    mark('employee@test.local', 2);
    await shift('employee@test.local', 2, 9, 17);
    // 5. Malade du 2 au 4 : Sophie. Son shift du 3, déjà planifié, devient
    //    « à couvrir ».
    await absence('sophie.vandamme@test.local', 'sick', 2, 4, 'approved');
    await shift('sophie.vandamme@test.local', 3, 9, 17);
    // 6. Congés de fin d'année acceptés : Karim du 28 au 31.
    await absence('karim.benali@test.local', 'annual_leave', 28, 31, 'approved', 'Congés de fin d’année');
    // 7. Créneaux libres sur le Shift market : samedi 5 et samedi 12.
    await shift(null, 5, 10, 18);
    await shift(null, 5, 12, 20);
    await shift(null, 12, 10, 18);
    // 8. Samedi 19, nuit (brouillon) : Lucas 20 h -> 2 h.
    await shift('lucas.petit@test.local', 19, 20, 2, 20);
  }

  // Le reste du mois : journées ordinaires, prévues et pointées.
  let ordinary = 0;
  const holidays = month === 11 ? [1, 11] : month === 12 ? [25] : [];
  for (let d = 1; d <= lastDay; d++) {
    const weekday = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    if (holidays.includes(d)) continue;
    for (const p of PROFILES) {
      if (special.has(`${p.email}|${d}`)) continue;
      // Les temps partiels et l'étudiante ne viennent pas tous les jours.
      if (p.contractType !== 'full_time' && d % 2 === 0) continue;
      await shift(p.email, d, 9, 17);
      await workday(p.email, d, 9, 17, { breakAt: 13 });
      ordinary++;
    }
  }

  return ordinary;
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
