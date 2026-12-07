import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TimeEntry } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { addDaysToDate, localDate, zonedMidnight } from '../dashboard/dashboard-time';
import type { CorrectTimeEntryDto } from './dto/correct-time-entry.dto';

const HOUR = 3_600_000;
const DEFAULT_TZ = 'Europe/Brussels';
// La journée affichée va jusqu'au lendemain midi : le départ d'un shift de
// nuit fait partie de la journée où il a commencé.
const DAY_VIEW_HOURS = 36;

function snapshot(entry: Pick<TimeEntry, 'id' | 'userId' | 'siteId' | 'type' | 'timestamp' | 'source'>) {
  return {
    id: entry.id,
    userId: entry.userId,
    siteId: entry.siteId,
    type: entry.type,
    timestamp: entry.timestamp.toISOString(),
    source: entry.source,
  };
}

// Couche de corrections du pointage (décision #52). Le pointage brut n'est
// jamais modifié ni supprimé — la base le refuse (trigger) : une correction
// l'écarte ou le remplace par un pointage manuel, et chaque geste est écrit
// dans le journal d'audit (avant / après, motif, auteur).
@Injectable()
export class TimeEntryCorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private async findEntry(companyId: string, id: string) {
    const entry = await this.prisma.timeEntry.findFirst({
      where: { id, site: { companyId } },
      include: { site: { select: { timezone: true } }, correction: true },
    });
    if (!entry) throw new NotFoundException('Pointage introuvable');
    return entry;
  }

  private audit(tx: Prisma.TransactionClient, user: AuthenticatedUser, action: string, entryId: string, payload: Prisma.InputJsonValue) {
    return tx.auditLog.create({
      data: { companyId: user.companyId, actorId: user.userId, action, targetTable: 'time_entries', targetId: entryId, payload },
    });
  }

  // Remplace un pointage par un pointage manuel à la bonne heure (et/ou du
  // bon type). L'heure est celle du site, le jour du pointage d'origine.
  async correct(user: AuthenticatedUser, id: string, dto: CorrectTimeEntryDto, now = new Date()) {
    const entry = await this.findEntry(user.companyId, id);
    if (entry.correction) throw new ConflictException('Ce pointage a déjà été corrigé ou écarté');
    const tz = entry.site.timezone ?? DEFAULT_TZ;
    const day = localDate(entry.timestamp, tz);
    const [h, m] = dto.time.split(':').map(Number);
    const midnight = zonedMidnight(dto.nextDay ? addDaysToDate(day, 1) : day, tz).getTime();
    const timestamp = new Date(midnight + (h * 60 + m) * 60_000);
    const type = dto.type ?? entry.type;
    if (timestamp > now) throw new BadRequestException("Cette heure n'est pas encore passée");
    if (timestamp.getTime() === entry.timestamp.getTime() && type === entry.type) {
      throw new BadRequestException('Rien à corriger : même heure et même type');
    }
    const reason = dto.reason.trim();

    const replacement = await this.prisma.$transaction(async (tx) => {
      const created = await tx.timeEntry.create({
        data: {
          userId: entry.userId,
          siteId: entry.siteId,
          type,
          timestamp,
          source: 'manual_by_manager',
          createdBy: user.userId,
          creationReason: reason,
        },
      });
      await tx.timeEntryCorrection.create({
        data: {
          companyId: user.companyId,
          timeEntryId: entry.id,
          kind: 'replace',
          replacementEntryId: created.id,
          reason,
          createdBy: user.userId,
        },
      });
      await this.audit(tx, user, 'time_entry_corrected', entry.id, { before: snapshot(entry), after: snapshot(created), reason });
      return created;
    });
    this.realtime.emitToCompany(user.companyId, 'time-entries:changed');
    return replacement;
  }

  // Écarte un pointage (double scan, mauvaise personne) : il ne compte plus.
  async void(user: AuthenticatedUser, id: string, reason: string) {
    const entry = await this.findEntry(user.companyId, id);
    if (entry.correction) throw new ConflictException('Ce pointage a déjà été corrigé ou écarté');
    await this.prisma.$transaction(async (tx) => {
      await tx.timeEntryCorrection.create({
        data: { companyId: user.companyId, timeEntryId: entry.id, kind: 'void', reason: reason.trim(), createdBy: user.userId },
      });
      await this.audit(tx, user, 'time_entry_voided', entry.id, { before: snapshot(entry), reason: reason.trim() });
    });
    this.realtime.emitToCompany(user.companyId, 'time-entries:changed');
    return { ok: true };
  }

  // Annule la correction : le pointage d'origine compte de nouveau, et le
  // pointage qui le remplaçait (s'il y en avait un) est écarté à son tour.
  async restore(user: AuthenticatedUser, id: string, reason: string) {
    const entry = await this.findEntry(user.companyId, id);
    const correction = entry.correction;
    if (!correction) throw new ConflictException("Ce pointage n'est pas corrigé");
    if (correction.replacementEntryId) {
      const replacement = await this.prisma.timeEntryCorrection.findUnique({ where: { timeEntryId: correction.replacementEntryId } });
      if (replacement) throw new ConflictException('La correction a elle-même été corrigée : annulez d\'abord la plus récente');
    }
    const motive = reason.trim();
    await this.prisma.$transaction(async (tx) => {
      await tx.timeEntryCorrection.delete({ where: { id: correction.id } });
      if (correction.replacementEntryId) {
        await tx.timeEntryCorrection.create({
          data: {
            companyId: user.companyId,
            timeEntryId: correction.replacementEntryId,
            kind: 'void',
            reason: `Correction annulée : ${motive}`,
            createdBy: user.userId,
          },
        });
      }
      await this.audit(tx, user, 'time_entry_restored', entry.id, {
        restored: snapshot(entry),
        undone: { kind: correction.kind, reason: correction.reason, by: correction.createdBy, at: correction.createdAt.toISOString() },
        voidedReplacementId: correction.replacementEntryId,
        reason: motive,
      });
    });
    this.realtime.emitToCompany(user.companyId, 'time-entries:changed');
    return { ok: true };
  }

  // Tous les pointages d'un employé pour une journée locale du site, avec
  // leurs corrections — pour la fenêtre « Pointages » de Prestations.
  async day(companyId: string, userId: string, siteId: string, date: string) {
    const site = await this.prisma.site.findFirst({ where: { id: siteId, companyId }, select: { timezone: true } });
    if (!site) throw new NotFoundException('Site introuvable');
    const tz = site.timezone ?? DEFAULT_TZ;
    const start = zonedMidnight(date, tz);
    const entries = await this.prisma.timeEntry.findMany({
      where: { userId, siteId, timestamp: { gte: start, lt: new Date(start.getTime() + DAY_VIEW_HOURS * HOUR) } },
      orderBy: [{ timestamp: 'asc' }, { createdAt: 'asc' }],
      include: {
        createdByUser: { select: { firstName: true, lastName: true } },
        device: { select: { deviceLabel: true } },
        correction: { include: { createdByUser: { select: { firstName: true, lastName: true } } } },
        replaces: { select: { timeEntryId: true } },
      },
    });
    const name = (u: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}` : null);
    return {
      timezone: tz,
      date,
      entries: entries.map((e) => ({
        id: e.id,
        type: e.type,
        timestamp: e.timestamp.toISOString(),
        source: e.source,
        nextDay: localDate(e.timestamp, tz) !== date,
        deviceLabel: e.device?.deviceLabel ?? null,
        createdByName: name(e.createdByUser),
        creationReason: e.creationReason,
        recordedAt: e.createdAt.toISOString(),
        capturedOffline: e.capturedOffline,
        replacesEntryId: e.replaces?.timeEntryId ?? null,
        correction: e.correction
          ? {
              kind: e.correction.kind,
              reason: e.correction.reason,
              replacementEntryId: e.correction.replacementEntryId,
              byName: name(e.correction.createdByUser),
              at: e.correction.createdAt.toISOString(),
            }
          : null,
      })),
    };
  }
}
