import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { localDate } from '../dashboard/dashboard-time';
import { WorkEntriesService, monthLabel } from '../work-entries/work-entries.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export type PayPeriodStatus = 'open' | 'in_review' | 'closed' | 'reopened';

function bounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

// Périodes de paie (décision #45) : un mois par entreprise, ouvert → en
// revue → clôturé, réouverture tracée. La clôture est refusée tant qu'il
// reste un brouillon, une prestation non calculée ou une anomalie non
// traitée ; clôturé, plus aucune prestation du mois ne bouge
// (WorkEntriesService.ensureOpen).
@Injectable()
export class PayPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly workEntries: WorkEntriesService,
  ) {}

  async get(companyId: string, month: string) {
    this.check(month);
    const row = await this.prisma.payPeriod.findUnique({ where: { companyId_month: { companyId, month } } });
    const { from, to } = bounds(month);
    const today = localDate(new Date(), 'Europe/Brussels');
    const ended = today > to;
    const status: PayPeriodStatus = (row?.status as PayPeriodStatus) ?? 'open';
    // La liste de contrôle n'a de sens que pour un mois commencé et pas
    // encore clôturé.
    const checklist =
      status !== 'closed' && today >= from ? await this.workEntries.closingChecklist(companyId, from, ended ? to : today) : null;
    return {
      month,
      from,
      to,
      status,
      ended,
      closedBy: row?.closedBy ?? null,
      closedAt: row?.closedAt ?? null,
      reopenedBy: row?.reopenedBy ?? null,
      reopenedAt: row?.reopenedAt ?? null,
      reopenReason: row?.reopenReason ?? null,
      checklist,
    };
  }

  // L'admin annonce la clôture : les managers terminent leurs validations.
  async review(user: AuthenticatedUser, month: string) {
    const current = await this.get(user.companyId, month);
    if (current.status === 'closed') throw new BadRequestException('Cette période est déjà clôturée');
    await this.upsert(user.companyId, month, { status: 'in_review' });
    this.changed(user.companyId);
    return this.get(user.companyId, month);
  }

  async close(user: AuthenticatedUser, month: string) {
    const current = await this.get(user.companyId, month);
    if (current.status === 'closed') throw new BadRequestException('Cette période est déjà clôturée');
    if (!current.ended) throw new ConflictException('Un mois ne se clôture qu’une fois terminé');
    const c = current.checklist!;
    const blocking = [
      c.notComputed > 0 ? `${c.notComputed} prestation(s) pas encore calculée(s) — lancez « Calculer depuis le pointage »` : null,
      c.drafts > 0 ? `${c.drafts} prestation(s) encore en brouillon` : null,
      c.openAnomalies > 0 ? `${c.openAnomalies} anomalie(s) ni résolue(s) ni marquée(s) traitée(s)` : null,
    ].filter(Boolean);
    if (blocking.length > 0) {
      throw new ConflictException(`Clôture impossible : ${blocking.join(' ; ')}.`);
    }
    await this.upsert(user.companyId, month, { status: 'closed', closedBy: user.userId, closedAt: new Date() });
    await this.prisma.auditLog.create({
      data: { companyId: user.companyId, actorId: user.userId, action: 'pay_period_closed', targetTable: 'pay_periods', payload: { month } },
    });
    this.changed(user.companyId);
    return this.get(user.companyId, month);
  }

  // Réservé à l'admin, motif obligatoire : les corrections suivantes
  // passent par l'historique des prestations, et le prochain export sera un
  // export rectificatif.
  async reopen(user: AuthenticatedUser, month: string, comment: string) {
    const current = await this.get(user.companyId, month);
    if (current.status !== 'closed') throw new BadRequestException("Cette période n'est pas clôturée");
    await this.upsert(user.companyId, month, {
      status: 'reopened',
      reopenedBy: user.userId,
      reopenedAt: new Date(),
      reopenReason: comment.trim(),
    });
    await this.prisma.auditLog.create({
      data: {
        companyId: user.companyId,
        actorId: user.userId,
        action: 'pay_period_reopened',
        targetTable: 'pay_periods',
        payload: { month, reason: comment.trim() },
      },
    });
    this.changed(user.companyId);
    return this.get(user.companyId, month);
  }

  private check(month: string) {
    if (!MONTH.test(month)) throw new BadRequestException('Mois invalide (YYYY-MM)');
  }

  private upsert(companyId: string, month: string, data: Record<string, unknown>) {
    return this.prisma.payPeriod.upsert({
      where: { companyId_month: { companyId, month } },
      create: { companyId, month, ...data },
      update: data,
    });
  }

  private changed(companyId: string) {
    this.realtime.emitToCompany(companyId, 'work-entries:changed');
  }
}

export { monthLabel };
