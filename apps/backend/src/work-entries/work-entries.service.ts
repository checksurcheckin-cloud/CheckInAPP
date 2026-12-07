import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorkEntry } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { addDaysToDate, localDate, weekdayOfDate, zonedMidnight } from '../dashboard/dashboard-time';
import { PAY_CODE_CATALOG } from '../pay-codes/pay-code-catalog';
import { ClockEvent, MAX_SESSION_HOURS, buildSessions, sessionMinutes, toHours } from './work-compute';
import { CreateWorkEntryDto, RegularizeDto, UpdateWorkEntryDto, WorkEntryRangeDto } from './dto/work-entry.dto';
import { ACTIVE_ENTRY } from '../time-entries/active-entry';

const HOUR = 3_600_000;
const MAX_RANGE_DAYS = 62;
// Au-delà de cet écart avec le planning, des heures sup sont possibles :
// signalées, jamais déduites (décision #44 — le manager choisit le code).
export const OVERTIME_THRESHOLD_MINUTES = 15;
// Codes d'heures sup : une ligne avec l'un d'eux règle l'anomalie
// « heures sup possibles » du jour.
export const OVERTIME_CODES = ['HS', 'HS_VOL', 'HS_HORECA'];

const SOURCE_LABEL = {
  clock: { create: 'Calcul depuis le pointage', update: 'Recalcul depuis le pointage' },
  schedule: { create: 'Calcul depuis l’horaire', update: 'Recalcul depuis l’horaire' },
  absence: { create: 'Calcul depuis les absences', update: 'Recalcul depuis les absences' },
} as const;

const CATALOG = new Map(PAY_CODE_CATALOG.map((c) => [c.code, c]));
// Absence acceptée (décision #42) -> code de prestation.
const ABSENCE_CODE = new Map(PAY_CODE_CATALOG.filter((c) => c.absenceType).map((c) => [c.absenceType!, c.code]));

type WorkSource = 'clock' | 'schedule';
type SiteInfo = { id: string; name: string; timezone: string; workSource: WorkSource };

interface Desired {
  key: string;
  userId: string;
  siteId: string | null;
  date: string;
  code: string;
  quantity: number;
  unit: 'hours' | 'days';
  reason: string | null;
  meta: Prisma.InputJsonValue;
  // D'où vient la ligne (texte de l'historique).
  source: 'clock' | 'schedule' | 'absence';
}

export type AnomalyKind = 'missing_clock_out' | 'shift_without_clock_in' | 'clock_in_without_shift' | 'overtime_possible';

export interface Anomaly {
  // type:employé:jour — sert à la marquer « traitée ».
  key: string;
  kind: AnomalyKind;
  userId: string;
  name: string;
  siteId: string;
  siteName: string;
  date: string;
  detail: string;
  // Pour aller à la ligne concernée.
  shiftId?: string;
  workedMinutes?: number;
  plannedMinutes?: number;
  // Horaire prévu ce jour-là (HH:mm, heure du site) et arrivée pointée,
  // pour pré-remplir la régularisation.
  plannedStart?: string;
  plannedEnd?: string;
  clockInAt?: string;
  // Marquée « traitée » par un manager (ne bloque plus la clôture).
  acknowledged?: { comment: string; by: string; at: Date };
}

export interface SiteChecklist {
  siteId: string;
  siteName: string;
  drafts: number;
  // Prestations que le calcul produirait mais qui n'existent pas encore.
  notComputed: number;
  // Anomalies ni résolues ni marquées « traitée ».
  openAnomalies: number;
}

export interface ClosingChecklist {
  // Par magasin (seulement ceux qui ont quelque chose) : chacun clôture son
  // mois.
  bySite: SiteChecklist[];
  // Prestations sans magasin (employé rattaché à aucun magasin) : elles ne
  // seraient dans aucune clôture ni aucun export, donc elles bloquent la
  // clôture de tous les magasins tant qu'elles ne sont pas rattachées.
  unassigned: { drafts: number; notComputed: number; employees: string[] };
}

const USER_SELECT = { select: { id: true, firstName: true, lastName: true, siteId: true, contractType: true, payrollStatus: true } } as const;

// Prestations (décision #44) : du pointage brut aux heures par code de paie,
// corrigées et validées par le manager. Le pointage brut n'est jamais modifié
// ici ; chaque correction est tracée dans WorkEntryAudit.
@Injectable()
export class WorkEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly siteScope: SiteScopeService,
  ) {}

  async list(user: AuthenticatedUser, query: WorkEntryRangeDto & { userId?: string }) {
    const { from, to } = this.range(query.from, query.to);
    const sites = await this.sites(user, query.siteId);
    const siteIds = sites.map((s) => s.id);
    return this.prisma.workEntry.findMany({
      where: {
        companyId: user.companyId,
        date: { gte: dayUtc(from), lte: dayUtc(to) },
        ...(query.userId ? { userId: query.userId } : {}),
        OR: [{ siteId: { in: siteIds } }, { siteId: null, user: { OR: [{ siteId: null }, { siteId: { in: siteIds } }] } }],
      },
      include: { user: USER_SELECT },
      orderBy: [{ date: 'asc' }, { code: 'asc' }],
    });
  }

  async anomalies(user: AuthenticatedUser, query: WorkEntryRangeDto): Promise<Anomaly[]> {
    const { from, to } = this.range(query.from, query.to);
    const sites = await this.sites(user, query.siteId);
    const { anomalies } = await this.analyze(user.companyId, sites, from, to);
    return this.withAcks(user.companyId, anomalies);
  }

  // Anomalie légitime (pointage sans shift prévu, heures sup non reconnues…)
  // : marquée « traitée » avec un motif, elle ne bloque plus la clôture.
  async acknowledge(user: AuthenticatedUser, key: string, comment: string, siteId?: string) {
    const match = /^(missing_clock_out|shift_without_clock_in|clock_in_without_shift|overtime_possible):([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/.exec(key);
    if (!match) throw new BadRequestException('Anomalie inconnue');
    const owner = await this.prisma.user.findFirst({ where: { id: match[2], companyId: user.companyId }, select: { id: true } });
    if (!owner) throw new NotFoundException('Utilisateur introuvable');
    if (siteId && !(await this.prisma.site.findFirst({ where: { id: siteId, companyId: user.companyId }, select: { id: true } }))) {
      throw new NotFoundException('Site introuvable');
    }
    await this.ensureOpen(user.companyId, [{ date: match[3], siteId: siteId ?? null }]);
    await this.prisma.workAnomalyAck.upsert({
      where: { companyId_key: { companyId: user.companyId, key } },
      create: { companyId: user.companyId, key, comment: comment.trim(), by: user.userId },
      update: { comment: comment.trim(), by: user.userId, at: new Date() },
    });
    this.changed(user.companyId);
    return { key };
  }

  // Ce qui empêche de clôturer [from, to], magasin par magasin
  // (décision #45). Calculé pour toute l'entreprise en une fois.
  async closingChecklist(companyId: string, from: string, to: string): Promise<ClosingChecklist> {
    const sites = (
      await this.prisma.site.findMany({ where: { companyId }, select: { id: true, name: true, timezone: true, workSource: true } })
    ).map((s) => ({ ...s, timezone: s.timezone ?? 'Europe/Brussels' }));
    const [{ desired, anomalies }, draftEntries] = await Promise.all([
      this.analyze(companyId, sites, from, to),
      this.prisma.workEntry.findMany({
        where: { companyId, status: 'draft', date: { gte: dayUtc(from), lte: dayUtc(to) } },
        select: { siteId: true, userId: true },
      }),
    ]);
    const existing = await this.prisma.workEntry.findMany({
      where: { companyId, sourceKey: { in: desired.map((d) => d.key) } },
      select: { sourceKey: true },
    });
    const have = new Set(existing.map((e) => e.sourceKey));
    const missing = desired.filter((d) => !have.has(d.key));
    const open = (await this.withAcks(companyId, anomalies)).filter((a) => !a.acknowledged);

    const nameOf = new Map(sites.map((s) => [s.id, s.name]));
    const bySite = new Map<string, SiteChecklist>();
    const unassigned = { drafts: 0, notComputed: 0, userIds: new Set<string>() };
    const bump = (siteId: string | null, userId: string, field: 'drafts' | 'notComputed' | 'openAnomalies') => {
      if (!siteId) {
        if (field !== 'openAnomalies') unassigned[field]++;
        unassigned.userIds.add(userId);
        return;
      }
      const row = bySite.get(siteId) ?? { siteId, siteName: nameOf.get(siteId) ?? '', drafts: 0, notComputed: 0, openAnomalies: 0 };
      row[field]++;
      bySite.set(siteId, row);
    };
    draftEntries.forEach((e) => bump(e.siteId, e.userId, 'drafts'));
    missing.forEach((d) => bump(d.siteId, d.userId, 'notComputed'));
    open.forEach((a) => bump(a.siteId, a.userId, 'openAnomalies'));
    const people = unassigned.userIds.size
      ? await this.prisma.user.findMany({
          where: { companyId, id: { in: [...unassigned.userIds] } },
          select: { firstName: true, lastName: true },
        })
      : [];

    return {
      bySite: [...bySite.values()].sort((a, b) => a.siteName.localeCompare(b.siteName)),
      unassigned: {
        drafts: unassigned.drafts,
        notComputed: unassigned.notComputed,
        employees: people.map((u) => `${u.firstName} ${u.lastName}`).sort(),
      },
    };
  }

  private async withAcks(companyId: string, anomalies: Anomaly[]): Promise<Anomaly[]> {
    if (anomalies.length === 0) return anomalies;
    const acks = await this.prisma.workAnomalyAck.findMany({
      where: { companyId, key: { in: anomalies.map((a) => a.key) } },
    });
    const byKey = new Map(acks.map((a) => [a.key, a]));
    return anomalies.map((a) => {
      const ack = byKey.get(a.key);
      return ack ? { ...a, acknowledged: { comment: ack.comment, by: ack.by, at: ack.at } } : a;
    });
  }

  // (Re)calcule les prestations de la période depuis le pointage — ou
  // l'horaire publié pour un magasin en mode horaire (décision #47) — et les
  // absences acceptées. Ne touche qu'aux lignes calculées encore en
  // brouillon : une ligne validée, corrigée à la main ou écartée reste telle
  // quelle.
  async recompute(user: AuthenticatedUser, query: WorkEntryRangeDto) {
    const { from, to } = this.range(query.from, query.to);
    const closed = await this.closedSites(user.companyId, [from, to]);
    const lockedAnywhere = (siteId: string | null) =>
      [...closed.keys()].some((month) => this.isLocked(closed, `${month}-01`, siteId));
    const scoped = await this.sites(user, query.siteId);
    // Les magasins clôturés sont laissés tels quels ; un seul magasin demandé
    // et clôturé = refus explicite.
    const sites = scoped.filter((s) => !lockedAnywhere(s.id));
    const skippedSites = scoped.filter((s) => lockedAnywhere(s.id)).map((s) => s.name);
    if (sites.length === 0 && scoped.length > 0) {
      throw new ConflictException(
        `La période de ${skippedSites.join(', ')} est clôturée : plus aucune prestation ne peut y être recalculée sans réouverture par un admin.`,
      );
    }
    const siteIds = sites.map((s) => s.id);
    const analysis = await this.analyze(user.companyId, sites, from, to);
    const scopeUserIds = analysis.scopeUserIds;
    // Une absence peut tomber sur le magasin d'un employé hors de ceux
    // calculés ici : jamais dans un magasin clôturé.
    const desired = analysis.desired.filter((d) => !this.isLocked(closed, d.date, d.siteId));

    const existing = await this.prisma.workEntry.findMany({
      where: {
        companyId: user.companyId,
        date: { gte: dayUtc(from), lte: dayUtc(to) },
        OR: [{ siteId: { in: siteIds } }, { siteId: null, userId: { in: [...scopeUserIds] } }],
      },
    });
    // Toutes les lignes portant une clé de calcul, même hors périmètre de
    // site (une ligne corrigée à la main garde sa clé et n'est pas recréée).
    const byKey = new Map(
      (
        await this.prisma.workEntry.findMany({
          where: { companyId: user.companyId, sourceKey: { in: desired.map((d) => d.key) } },
        })
      ).map((e) => [e.sourceKey!, e]),
    );

    let created = 0;
    let updated = 0;
    let removed = 0;
    for (const d of desired) {
      const current = byKey.get(d.key);
      if (!current) {
        const entry = await this.prisma.workEntry.create({
          data: {
            companyId: user.companyId,
            userId: d.userId,
            siteId: d.siteId,
            date: dayUtc(d.date),
            code: d.code,
            quantity: d.quantity,
            unit: d.unit,
            reason: d.reason,
            origin: 'computed',
            status: 'draft',
            sourceKey: d.key,
            meta: d.meta,
          },
        });
        await this.audit(user, entry.id, 'create', null, snapshot(entry), SOURCE_LABEL[d.source].create);
        created++;
      } else if (current.origin === 'computed' && current.status === 'draft') {
        if (
          current.siteId !== d.siteId ||
          current.quantity !== d.quantity ||
          current.reason !== d.reason ||
          JSON.stringify(current.meta) !== JSON.stringify(d.meta)
        ) {
          const entry = await this.prisma.workEntry.update({
            where: { id: current.id },
            data: { quantity: d.quantity, meta: d.meta, siteId: d.siteId, reason: d.reason },
          });
          await this.audit(user, entry.id, 'update', snapshot(current), snapshot(entry), SOURCE_LABEL[d.source].update);
          updated++;
        }
      }
    }
    // Lignes calculées en brouillon qui ne correspondent plus à rien
    // (pointage corrigé, absence annulée) : retirées.
    const wanted = new Set(desired.map((d) => d.key));
    for (const e of existing) {
      if (e.origin !== 'computed' || e.status !== 'draft' || (e.sourceKey && wanted.has(e.sourceKey))) continue;
      if (this.isLocked(closed, utcKey(e.date), e.siteId)) continue;
      await this.prisma.workEntry.delete({ where: { id: e.id } });
      await this.audit(user, e.id, 'delete', snapshot(e), null, 'Recalcul : plus de pointage, de shift ni d’absence correspondants');
      removed++;
    }
    if (created + updated + removed > 0) this.changed(user.companyId);
    return { created, updated, removed, skippedSites };
  }

  async create(user: AuthenticatedUser, dto: CreateWorkEntryDto) {
    const definition = this.definition(dto.code, dto.unit, dto.reason);
    const employee = await this.prisma.user.findFirst({
      where: { id: dto.userId, companyId: user.companyId },
      select: { id: true, siteId: true },
    });
    if (!employee) throw new NotFoundException('Utilisateur introuvable');
    const siteId = dto.siteId ?? employee.siteId;
    // Clôture et export par magasin : une prestation doit en avoir un.
    if (!siteId) throw new BadRequestException('Choisissez le magasin de cette prestation (employé rattaché à aucun magasin)');
    if (dto.siteId && !(await this.prisma.site.findFirst({ where: { id: dto.siteId, companyId: user.companyId }, select: { id: true } }))) {
      throw new NotFoundException('Site introuvable');
    }
    await this.ensureOpen(user.companyId, [{ date: dto.date, siteId }]);
    const entry = await this.prisma.workEntry.create({
      data: {
        companyId: user.companyId,
        userId: employee.id,
        siteId,
        date: dayUtc(dto.date),
        code: definition.code,
        quantity: dto.quantity,
        unit: dto.unit,
        reason: dto.reason?.trim() || null,
        origin: 'manual',
        status: 'draft',
      },
    });
    await this.audit(user, entry.id, 'create', null, snapshot(entry), dto.comment);
    this.changed(user.companyId);
    return entry;
  }

  // Correction d'une ligne en brouillon : elle devient « manuelle » et le
  // recalcul ne l'écrase plus. Motif obligatoire (DTO).
  async update(user: AuthenticatedUser, id: string, dto: UpdateWorkEntryDto) {
    const current = await this.findOwned(user.companyId, id);
    await this.ensureOpen(user.companyId, [{ date: utcKey(current.date), siteId: current.siteId }]);
    if (current.status !== 'draft') {
      throw new BadRequestException('Seule une prestation en brouillon se corrige (dévalidez-la d’abord)');
    }
    const code = dto.code ?? current.code;
    const unit = (dto.unit ?? current.unit) as 'hours' | 'days';
    const reason = dto.reason !== undefined ? dto.reason : current.reason;
    this.definition(code, unit, reason ?? undefined);
    const entry = await this.prisma.workEntry.update({
      where: { id },
      data: {
        code,
        unit,
        quantity: dto.quantity ?? current.quantity,
        reason: reason?.trim() || null,
        origin: 'manual',
      },
    });
    await this.audit(user, id, 'update', snapshot(current), snapshot(entry), dto.comment);
    this.changed(user.companyId);
    return entry;
  }

  // Écartée (pointage erroné, doublon…) : gardée en « dismissed » pour que le
  // recalcul ne la recrée pas, et pour l'historique.
  async dismiss(user: AuthenticatedUser, id: string, comment: string) {
    const current = await this.findOwned(user.companyId, id);
    await this.ensureOpen(user.companyId, [{ date: utcKey(current.date), siteId: current.siteId }]);
    if (current.status !== 'draft') throw new BadRequestException('Seule une prestation en brouillon peut être écartée');
    const entry = await this.prisma.workEntry.update({ where: { id }, data: { status: 'dismissed' } });
    await this.audit(user, id, 'dismiss', snapshot(current), snapshot(entry), comment);
    this.changed(user.companyId);
    return entry;
  }

  async validate(user: AuthenticatedUser, ids: string[]) {
    const entries = await this.prisma.workEntry.findMany({
      where: { id: { in: ids }, companyId: user.companyId, status: 'draft' },
    });
    await this.ensureOpen(user.companyId, entries.map((e) => ({ date: utcKey(e.date), siteId: e.siteId })));
    const now = new Date();
    for (const e of entries) {
      const entry = await this.prisma.workEntry.update({
        where: { id: e.id },
        data: { status: 'validated', validatedBy: user.userId, validatedAt: now },
      });
      await this.audit(user, e.id, 'validate', snapshot(e), snapshot(entry), null);
    }
    if (entries.length > 0) this.changed(user.companyId);
    return { validated: entries.length };
  }

  async unvalidate(user: AuthenticatedUser, id: string, comment: string) {
    const current = await this.findOwned(user.companyId, id);
    await this.ensureOpen(user.companyId, [{ date: utcKey(current.date), siteId: current.siteId }]);
    if (current.status !== 'validated') throw new BadRequestException("Cette prestation n'est pas validée");
    const entry = await this.prisma.workEntry.update({
      where: { id },
      data: { status: 'draft', validatedBy: null, validatedAt: null },
    });
    await this.audit(user, id, 'unvalidate', snapshot(current), snapshot(entry), comment);
    this.changed(user.companyId);
    return entry;
  }

  async history(companyId: string, id: string) {
    await this.findOwned(companyId, id);
    return this.prisma.workEntryAudit.findMany({ where: { companyId, workEntryId: id }, orderBy: { at: 'asc' } });
  }

  // Régularisation d'une anomalie de pointage (décision #44) : on AJOUTE des
  // pointages « manuel » (source manual_by_manager, auteur, motif, heure
  // d'enregistrement serveur dans createdAt) — le pointage d'origine n'est
  // jamais modifié — ou une prestation d'absence injustifiée, puis le jour
  // est recalculé : l'anomalie disparaît d'elle-même.
  async regularize(user: AuthenticatedUser, dto: RegularizeDto) {
    await this.ensureOpen(user.companyId, [{ date: dto.date, siteId: dto.siteId }]);
    const [site, employee] = await Promise.all([
      this.prisma.site.findFirst({ where: { id: dto.siteId, companyId: user.companyId } }),
      this.prisma.user.findFirst({ where: { id: dto.userId, companyId: user.companyId }, select: { id: true } }),
    ]);
    if (!site) throw new NotFoundException('Site introuvable');
    if (!employee) throw new NotFoundException('Utilisateur introuvable');
    const tz = site.timezone ?? 'Europe/Brussels';
    const midnight = zonedMidnight(dto.date, tz).getTime();
    const at = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return new Date(midnight + (h * 60 + m) * 60_000);
    };
    // Pointage ajouté par le manager : tracé dans le journal d'audit, dans la
    // même transaction (décision #52).
    const manual = (type: 'clock_in' | 'clock_out', timestamp: Date) =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.timeEntry.create({
          data: {
            userId: dto.userId,
            siteId: dto.siteId,
            type,
            timestamp,
            source: 'manual_by_manager',
            createdBy: user.userId,
            creationReason: dto.comment.trim(),
          },
        });
        await tx.auditLog.create({
          data: {
            companyId: user.companyId,
            actorId: user.userId,
            action: 'time_entry_regularized',
            targetTable: 'time_entries',
            targetId: created.id,
            payload: { userId: dto.userId, siteId: dto.siteId, type, timestamp: timestamp.toISOString(), reason: dto.comment.trim(), anomaly: dto.action },
          },
        });
        return created;
      });

    if (dto.action === 'clock_out') {
      // Le départ oublié : la dernière arrivée de ce jour-là restée ouverte.
      const dayEnd = midnight + 24 * HOUR;
      const events = await this.prisma.timeEntry.findMany({
        where: {
          ...ACTIVE_ENTRY, userId: dto.userId, siteId: dto.siteId, timestamp: { gte: new Date(midnight), lt: new Date(dayEnd + MAX_SESSION_HOURS * HOUR) } },
        orderBy: { timestamp: 'asc' },
        select: { type: true, timestamp: true },
      });
      const clockIns = events.filter((e) => e.type === 'clock_in' && e.timestamp.getTime() < dayEnd);
      const open = [...clockIns].reverse().find((ci) => {
        const next = events.find((e) => e.timestamp > ci.timestamp && (e.type === 'clock_in' || e.type === 'clock_out'));
        return !next || next.type === 'clock_in';
      });
      if (!open) throw new BadRequestException('Aucune arrivée sans départ ce jour-là');
      let out = at(dto.clockOut!);
      // Départ « avant » l'arrivée : c'était le lendemain (nuit).
      if (out <= open.timestamp) out = new Date(out.getTime() + 24 * HOUR);
      const nextIn = events.find((e) => e.type === 'clock_in' && e.timestamp > open.timestamp);
      if (nextIn && out >= nextIn.timestamp) throw new BadRequestException("Ce départ tombe après l'arrivée suivante");
      if (out.getTime() - open.timestamp.getTime() > MAX_SESSION_HOURS * HOUR) {
        throw new BadRequestException(`Plus de ${MAX_SESSION_HOURS} h après l'arrivée : vérifiez l'heure`);
      }
      await manual('clock_out', out);
    } else if (dto.action === 'worked') {
      const inAt = at(dto.clockIn!);
      let outAt = at(dto.clockOut!);
      if (outAt <= inAt) outAt = new Date(outAt.getTime() + 24 * HOUR);
      if (outAt.getTime() - inAt.getTime() > MAX_SESSION_HOURS * HOUR) {
        throw new BadRequestException(`Plus de ${MAX_SESSION_HOURS} h de présence : vérifiez les heures`);
      }
      const overlap = await this.prisma.timeEntry.findFirst({
        where: {
          ...ACTIVE_ENTRY, userId: dto.userId, timestamp: { gte: inAt, lte: outAt } },
      });
      if (overlap) throw new BadRequestException('Des pointages existent déjà sur ce créneau');
      await manual('clock_in', inAt);
      await manual('clock_out', outAt);
    } else {
      // Absence injustifiée : les heures prévues, en prestation manuelle.
      await this.create(user, {
        userId: dto.userId,
        siteId: dto.siteId,
        date: dto.date,
        code: 'ABS_INJ',
        quantity: dto.hours!,
        unit: 'hours',
        comment: dto.comment,
      });
    }
    this.realtime.emitToCompany(user.companyId, 'time-entries:changed');
    return this.recompute(user, { from: dto.date, to: dto.date, siteId: dto.siteId });
  }

  // Employés concernés par une écriture (contrôleur -> SiteScopeService).
  async ownerOf(companyId: string, id: string) {
    return (await this.findOwned(companyId, id)).userId;
  }

  async ownersOf(companyId: string, ids: string[]) {
    const rows = await this.prisma.workEntry.findMany({
      where: { id: { in: ids }, companyId },
      select: { userId: true },
      distinct: ['userId'],
    });
    return rows.map((r) => r.userId);
  }

  // ---- Calcul -------------------------------------------------------------

  private async analyze(companyId: string, sites: SiteInfo[], from: string, to: string) {
    const siteIds = sites.map((s) => s.id);
    // Magasins en mode horaire (décision #47) : prestations = shifts publiés,
    // pointage ignoré, donc aucune anomalie de pointage.
    const clockSiteIds = sites.filter((s) => s.workSource !== 'schedule').map((s) => s.id);
    const fromSchedule = (siteId: string) => !clockSiteIds.includes(siteId);
    const siteById = new Map(sites.map((s) => [s.id, s]));
    const tzOf = (siteId: string) => siteById.get(siteId)?.timezone ?? 'Europe/Brussels';
    const refTz = sites[0]?.timezone ?? 'Europe/Brussels';
    const start = zonedMidnight(from, refTz);
    const end = zonedMidnight(addDaysToDate(to, 1), refTz);
    const now = new Date();

    const [events, shifts, users] = await Promise.all([
      this.prisma.timeEntry.findMany({
        where: {
          ...ACTIVE_ENTRY,
          siteId: { in: clockSiteIds },
          timestamp: { gte: new Date(start.getTime() - 2 * HOUR), lt: new Date(end.getTime() + MAX_SESSION_HOURS * HOUR) },
        },
        select: { id: true, userId: true, siteId: true, type: true, timestamp: true },
        orderBy: { timestamp: 'asc' },
      }),
      this.prisma.shift.findMany({
        where: {
          siteId: { in: siteIds },
          status: 'published',
          startsAt: { gte: new Date(start.getTime() - 24 * HOUR), lt: new Date(end.getTime() + 24 * HOUR) },
        },
        select: {
          id: true,
          siteId: true,
          startsAt: true,
          endsAt: true,
          assignments: { where: { status: { not: 'cancelled' } }, select: { userId: true } },
        },
      }),
      this.prisma.user.findMany({
        where: { companyId },
        select: { id: true, firstName: true, lastName: true, siteId: true },
      }),
    ]);
    const nameOf = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
    const inRange = (date: string) => date >= from && date <= to;
    // Heures sup déjà reconnues (ligne HS…) : l'anomalie du jour est réglée.
    const recognizedOvertime = new Set(
      (
        await this.prisma.workEntry.findMany({
          where: { companyId, code: { in: OVERTIME_CODES }, status: { not: 'dismissed' }, date: { gte: dayUtc(from), lte: dayUtc(to) } },
          select: { userId: true, date: true },
        })
      ).map((e) => `${e.userId}|${utcKey(e.date)}`),
    );

    // Prévu : minutes planifiées par employé et par jour local.
    const planned = new Map<string, { minutes: number; siteId: string; shiftIds: string[] }>();
    const shiftDays: { shiftId: string; userId: string; siteId: string; date: string; startsAt: Date; endsAt: Date }[] = [];
    for (const s of shifts) {
      const date = localDate(s.startsAt, tzOf(s.siteId));
      if (!inRange(date)) continue;
      for (const a of s.assignments) {
        const k = `${a.userId}|${date}`;
        const p = planned.get(k) ?? { minutes: 0, siteId: s.siteId, shiftIds: [] };
        p.minutes += Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
        p.shiftIds.push(s.id);
        planned.set(k, p);
        shiftDays.push({ shiftId: s.id, userId: a.userId, siteId: s.siteId, date, startsAt: s.startsAt, endsAt: s.endsAt });
      }
    }

    // Réel : sessions par employé et par site, agrégées par jour.
    type Day = { siteId: string; worked: number; night: number; sunday: number; saturday: number; holiday: number };
    const days = new Map<string, Day>();
    const anomalies: Anomaly[] = [];
    const grouped = new Map<string, ClockEvent[]>();
    for (const e of events) {
      const k = `${e.userId}|${e.siteId}`;
      grouped.set(k, [...(grouped.get(k) ?? []), e as ClockEvent]);
    }
    // Jours où l'employé a au moins pointé une arrivée (même sans départ) :
    // un shift ces jours-là n'est pas « sans pointage ».
    const clockedDays = new Set<string>();
    for (const [k, list] of grouped) {
      const [userId, siteId] = k.split('|');
      for (const e of list) {
        if (e.type === 'clock_in') clockedDays.add(`${userId}|${localDate(e.timestamp, tzOf(siteId))}`);
      }
      const { sessions, missingClockOuts } = buildSessions(list, now);
      for (const m of missingClockOuts) {
        const date = localDate(m.at, tzOf(siteId));
        if (!inRange(date)) continue;
        anomalies.push({
          key: `missing_clock_out:${userId}:${date}`,
          kind: 'missing_clock_out',
          userId,
          name: nameOf.get(userId) ?? 'Employé',
          siteId,
          siteName: siteById.get(siteId)?.name ?? '',
          date,
          detail: `Arrivée à ${timeLabel(m.at, tzOf(siteId))} sans départ pointé : aucune prestation calculée.`,
          clockInAt: timeLabel(m.at, tzOf(siteId)),
          ...(() => {
            const sd = shiftDays.find((x) => x.userId === userId && x.date === date);
            return sd ? { plannedStart: timeLabel(sd.startsAt, tzOf(siteId)), plannedEnd: timeLabel(sd.endsAt, tzOf(siteId)) } : {};
          })(),
        });
      }
      for (const session of sessions) {
        const m = sessionMinutes(session, tzOf(siteId));
        if (!inRange(m.date)) continue;
        const dk = `${userId}|${m.date}`;
        const d = days.get(dk) ?? { siteId, worked: 0, night: 0, sunday: 0, saturday: 0, holiday: 0 };
        d.worked += m.worked;
        d.night += m.night;
        d.sunday += m.sunday;
        d.saturday += m.saturday;
        d.holiday += m.holiday;
        days.set(dk, d);
      }
    }

    // Horaire (magasins en mode horaire) : chaque shift publié, assigné et
    // terminé compte comme une session sans pause.
    const scheduled = new Map<string, Day>();
    for (const sd of shiftDays) {
      if (!fromSchedule(sd.siteId) || sd.endsAt > now) continue;
      const m = sessionMinutes({ start: sd.startsAt, end: sd.endsAt, breaks: [], clockInId: '', clockOutId: '' }, tzOf(sd.siteId));
      const dk = `${sd.userId}|${sd.date}`;
      const d = scheduled.get(dk) ?? { siteId: sd.siteId, worked: 0, night: 0, sunday: 0, saturday: 0, holiday: 0 };
      d.worked += m.worked;
      d.night += m.night;
      d.sunday += m.sunday;
      d.saturday += m.saturday;
      d.holiday += m.holiday;
      scheduled.set(dk, d);
    }

    // Absences acceptées (décision #42) des employés de ces magasins.
    const scopeUserIds = new Set<string>([
      ...users.filter((u) => u.siteId === null || siteIds.includes(u.siteId)).map((u) => u.id),
      ...[...days.keys(), ...scheduled.keys()].map((k) => k.split('|')[0]),
    ]);
    const absences = await this.prisma.absence.findMany({
      where: {
        companyId,
        status: 'approved',
        userId: { in: [...scopeUserIds] },
        startDate: { lte: dayUtc(to) },
        endDate: { gte: dayUtc(from) },
      },
      select: { userId: true, type: true, startDate: true, endDate: true, note: true },
    });
    const absentOn = new Set<string>();
    for (const a of absences) {
      for (let date = maxDate(utcKey(a.startDate), from); date <= minDate(utcKey(a.endDate), to); date = addDaysToDate(date, 1)) {
        absentOn.add(`${a.userId}|${date}`);
      }
    }
    // Un jour d'absence acceptée, le shift prévu n'est pas presté : c'est
    // l'absence qui est comptée (le shift reste « à couvrir »).
    for (const dk of absentOn) scheduled.delete(dk);

    const desired: Desired[] = [];
    const push = (
      userId: string,
      siteId: string | null,
      date: string,
      code: string,
      quantity: number,
      unit: 'hours' | 'days',
      meta: Prisma.InputJsonValue = {},
      reason: string | null = null,
      source: Desired['source'] = 'clock',
    ) => {
      if (quantity <= 0) return;
      desired.push({ key: `${userId}:${date}:${code}`, userId, siteId, date, code, quantity, unit, reason, meta, source });
    };

    for (const [dk, d] of scheduled) {
      const [userId, date] = dk.split('|');
      // Pointage et horaire le même jour (deux magasins) : le pointage du
      // premier fait foi, l'horaire de l'autre s'y ajoute.
      const clocked = days.get(dk);
      if (clocked) {
        clocked.worked += d.worked;
        clocked.night += d.night;
        clocked.sunday += d.sunday;
        clocked.saturday += d.saturday;
        clocked.holiday += d.holiday;
        continue;
      }
      const meta = { workedMinutes: d.worked, plannedMinutes: d.worked, fromSchedule: true };
      push(userId, d.siteId, date, 'PREST_NORM', toHours(d.worked), 'hours', meta, null, 'schedule');
      push(userId, d.siteId, date, 'SUPP_NUIT', toHours(d.night), 'hours', {}, null, 'schedule');
      push(userId, d.siteId, date, 'SUPP_DIM', toHours(d.sunday), 'hours', {}, null, 'schedule');
      push(userId, d.siteId, date, 'SUPP_SAM', toHours(d.saturday), 'hours', {}, null, 'schedule');
      push(userId, d.siteId, date, 'SUPP_FERIE', toHours(d.holiday), 'hours', {}, null, 'schedule');
    }

    for (const [dk, d] of days) {
      const [userId, date] = dk.split('|');
      const plan = planned.get(dk);
      const plannedMinutes = plan?.minutes ?? 0;
      const overtime = plannedMinutes > 0 ? d.worked - plannedMinutes : 0;
      const meta = {
        workedMinutes: d.worked,
        plannedMinutes,
        ...(overtime > OVERTIME_THRESHOLD_MINUTES ? { overtimeMinutes: overtime } : {}),
        ...(plannedMinutes === 0 ? { noShift: true } : {}),
      };
      push(userId, d.siteId, date, 'PREST_NORM', toHours(d.worked), 'hours', meta);
      push(userId, d.siteId, date, 'SUPP_NUIT', toHours(d.night), 'hours');
      push(userId, d.siteId, date, 'SUPP_DIM', toHours(d.sunday), 'hours');
      push(userId, d.siteId, date, 'SUPP_SAM', toHours(d.saturday), 'hours');
      push(userId, d.siteId, date, 'SUPP_FERIE', toHours(d.holiday), 'hours');
      const site = siteById.get(d.siteId);
      if (overtime > OVERTIME_THRESHOLD_MINUTES && !recognizedOvertime.has(dk)) {
        anomalies.push({
          key: `overtime_possible:${userId}:${date}`,
          kind: 'overtime_possible',
          userId,
          name: nameOf.get(userId) ?? 'Employé',
          siteId: d.siteId,
          siteName: site?.name ?? '',
          date,
          detail: `${hm(d.worked)} prestées pour ${hm(plannedMinutes)} prévues : ${hm(overtime)} d'heures sup possibles (à reconnaître ou non).`,
          workedMinutes: d.worked,
          plannedMinutes,
        });
      }
      if (plannedMinutes === 0) {
        anomalies.push({
          key: `clock_in_without_shift:${userId}:${date}`,
          kind: 'clock_in_without_shift',
          userId,
          name: nameOf.get(userId) ?? 'Employé',
          siteId: d.siteId,
          siteName: site?.name ?? '',
          date,
          detail: `${hm(d.worked)} pointées sans shift prévu ce jour-là.`,
          workedMinutes: d.worked,
        });
      }
    }

    for (const a of absences) {
      const code = ABSENCE_CODE.get(a.type);
      const userSite = users.find((u) => u.id === a.userId)?.siteId ?? null;
      for (let date = maxDate(utcKey(a.startDate), from); date <= minDate(utcKey(a.endDate), to); date = addDaysToDate(date, 1)) {
        if (!code) continue;
        const plan = planned.get(`${a.userId}|${date}`);
        const definition = CATALOG.get(code)!;
        if (definition.unit === 'hours') {
          // Formation pendant le temps de travail : les heures prévues.
          if (plan) push(a.userId, plan.siteId, date, code, toHours(plan.minutes), 'hours', { fromAbsence: true }, null, 'absence');
          continue;
        }
        // Un jour d'absence = un jour ouvrable (lundi-vendredi) ou un jour où
        // un shift était prévu.
        if (weekdayOfDate(date) < 5 || plan) {
          // Motif exporté (petit chômage…) : la note de l'absence.
          const reason = definition.requiresReason ? a.note?.trim() || null : null;
          push(a.userId, plan?.siteId ?? userSite, date, code, 1, 'days', { fromAbsence: true }, reason, 'absence');
        }
      }
    }

    // Shift prévu, terminé, sans aucun pointage ni absence.
    for (const sd of shiftDays) {
      if (sd.endsAt > now || fromSchedule(sd.siteId)) continue;
      const k = `${sd.userId}|${sd.date}`;
      if (days.has(k) || clockedDays.has(k) || absentOn.has(k)) continue;
      anomalies.push({
        key: `shift_without_clock_in:${sd.userId}:${sd.date}`,
        kind: 'shift_without_clock_in',
        plannedStart: timeLabel(sd.startsAt, tzOf(sd.siteId)),
        plannedEnd: timeLabel(sd.endsAt, tzOf(sd.siteId)),
        plannedMinutes: Math.round((sd.endsAt.getTime() - sd.startsAt.getTime()) / 60_000),
        userId: sd.userId,
        name: nameOf.get(sd.userId) ?? 'Employé',
        siteId: sd.siteId,
        siteName: siteById.get(sd.siteId)?.name ?? '',
        date: sd.date,
        detail: 'Shift prévu sans aucun pointage ni absence encodée.',
        shiftId: sd.shiftId,
      });
    }

    anomalies.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    return { desired, anomalies, scopeUserIds };
  }

  // ---- Utilitaires ---------------------------------------------------------

  private async sites(user: AuthenticatedUser, siteId?: string): Promise<SiteInfo[]> {
    const scope = await this.siteScope.managedSiteIds(user);
    const sites = await this.prisma.site.findMany({
      where: { companyId: user.companyId, ...(scope ? { id: { in: scope } } : {}) },
      select: { id: true, name: true, timezone: true, workSource: true },
      orderBy: { name: 'asc' },
    });
    const all = sites.map((s) => ({ ...s, timezone: s.timezone ?? 'Europe/Brussels' }));
    if (!siteId) return all;
    const site = all.find((s) => s.id === siteId);
    if (!site) {
      const exists = await this.prisma.site.findFirst({ where: { id: siteId, companyId: user.companyId } });
      if (!exists) throw new NotFoundException('Site introuvable');
      await this.siteScope.ensureSite(user, siteId);
    }
    return site ? [site] : [];
  }

  // Verrou de clôture (décision #45), appliqué côté serveur et par magasin :
  // aucune écriture sur une prestation d'un magasin dont le mois est
  // clôturé. Une prestation sans magasin est verrouillée dès qu'un magasin
  // a clôturé ce mois (elle ne peut de toute façon pas y être, voir
  // closingChecklist).
  async ensureOpen(companyId: string, items: { date: string; siteId: string | null }[]) {
    if (items.length === 0) return;
    const closed = await this.closedSites(companyId, items.map((i) => i.date));
    const hit = items.find((i) => this.isLocked(closed, i.date, i.siteId));
    if (hit) {
      const names = hit.siteId
        ? (await this.prisma.site.findFirst({ where: { id: hit.siteId, companyId }, select: { name: true } }))?.name
        : null;
      throw new ConflictException(
        `La période ${monthLabel(hit.date.slice(0, 7))}${names ? ` de ${names}` : ''} est clôturée : plus aucune prestation ne peut y être modifiée sans réouverture par un admin.`,
      );
    }
  }

  // Magasins clôturés, par mois, pour les mois couverts par ces dates.
  async closedSites(companyId: string, dates: string[]): Promise<Map<string, Set<string>>> {
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))].sort();
    const map = new Map<string, Set<string>>();
    if (months.length === 0) return map;
    // Une période qui couvre plusieurs mois : tous ceux du milieu aussi.
    const all: string[] = [];
    for (let m = months[0]; m <= months[months.length - 1]; m = nextMonth(m)) all.push(m);
    const rows = await this.prisma.payPeriod.findMany({
      where: { companyId, month: { in: all }, status: 'closed' },
      select: { month: true, siteId: true },
    });
    for (const r of rows) map.set(r.month, (map.get(r.month) ?? new Set()).add(r.siteId));
    return map;
  }

  private isLocked(closed: Map<string, Set<string>>, date: string, siteId: string | null) {
    const sites = closed.get(date.slice(0, 7));
    if (!sites || sites.size === 0) return false;
    return siteId === null ? true : sites.has(siteId);
  }

  private range(from: string, to: string) {
    const today = localDate(new Date(), 'Europe/Brussels');
    const end = to > today ? today : to;
    if (end < from) throw new BadRequestException('Période invalide');
    const days = Math.round((Date.parse(end) - Date.parse(from)) / 86_400_000) + 1;
    if (days > MAX_RANGE_DAYS) throw new BadRequestException(`Période trop longue (${MAX_RANGE_DAYS} jours maximum)`);
    return { from, to: end };
  }

  private definition(code: string, unit: 'hours' | 'days', reason?: string) {
    const definition = CATALOG.get(code);
    if (!definition) throw new BadRequestException(`Code de prestation inconnu : ${code}`);
    if ((definition.unit === 'hours' && unit !== 'hours') || (definition.unit === 'days' && unit !== 'days')) {
      throw new BadRequestException(`Unité incompatible avec ${code}`);
    }
    if (definition.requiresReason && !reason?.trim()) {
      throw new BadRequestException(`Le motif est obligatoire pour ${code}`);
    }
    return definition;
  }

  private async findOwned(companyId: string, id: string) {
    const entry = await this.prisma.workEntry.findFirst({ where: { id, companyId } });
    if (!entry) throw new NotFoundException('Prestation introuvable');
    return entry;
  }

  private async audit(
    user: AuthenticatedUser,
    workEntryId: string,
    action: string,
    before: Prisma.InputJsonValue | null,
    after: Prisma.InputJsonValue | null,
    comment: string | null | undefined,
  ) {
    await this.prisma.workEntryAudit.create({
      data: {
        companyId: user.companyId,
        workEntryId,
        action,
        before: before ?? Prisma.JsonNull,
        after: after ?? Prisma.JsonNull,
        by: user.userId,
        comment: comment?.trim() || null,
      },
    });
  }

  private changed(companyId: string) {
    this.realtime.emitToCompany(companyId, 'work-entries:changed');
  }
}

function dayUtc(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

function utcKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

const maxDate = (a: string, b: string) => (a > b ? a : b);

function nextMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('fr-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
const minDate = (a: string, b: string) => (a < b ? a : b);

function hm(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`;
}

function timeLabel(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('fr-BE', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

function snapshot(e: WorkEntry): Prisma.InputJsonValue {
  return {
    code: e.code,
    quantity: e.quantity,
    unit: e.unit,
    reason: e.reason,
    status: e.status,
    origin: e.origin,
    date: utcKey(e.date),
  };
}
