import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { localDate } from '../dashboard/dashboard-time';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { ClosingChecklist, WorkEntriesService, monthLabel } from '../work-entries/work-entries.service';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export type PayPeriodStatus = 'open' | 'in_review' | 'closed' | 'reopened';

function bounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

type PeriodRow = {
  siteId: string;
  status: string;
  closedBy: string | null;
  closedAt: Date | null;
  reopenedBy: string | null;
  reopenedAt: Date | null;
  reopenReason: string | null;
};

// Périodes de paie (décision #45), PAR MAGASIN : chaque magasin passe son
// mois d'ouvert → en revue → clôturé, réouverture tracée. La clôture d'un
// magasin est refusée tant qu'il lui reste un brouillon, une prestation non
// calculée ou une anomalie non traitée (ou qu'une prestation sans magasin
// existe ce mois-là) ; clôturé, plus aucune prestation de ce magasin et de
// ce mois ne bouge (WorkEntriesService.ensureOpen).
@Injectable()
export class PayPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly workEntries: WorkEntriesService,
    private readonly siteScope: SiteScopeService,
  ) {}

  // Le mois de chaque magasin visible par l'utilisateur (manager limité :
  // ses magasins, décision #36).
  async list(user: AuthenticatedUser, month: string) {
    this.check(month);
    const scope = await this.siteScope.managedSiteIds(user);
    const sites = await this.prisma.site.findMany({
      where: { companyId: user.companyId, ...(scope ? { id: { in: scope } } : {}) },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const rows = await this.prisma.payPeriod.findMany({
      where: { companyId: user.companyId, month, siteId: { in: sites.map((s) => s.id) } },
    });
    const byId = new Map(rows.map((r) => [r.siteId, r]));
    const checklist = await this.checklist(user.companyId, month, sites.some((s) => byId.get(s.id)?.status !== 'closed'));
    return sites.map((site) => this.shape(month, site, byId.get(site.id) ?? null, checklist));
  }

  async get(companyId: string, siteId: string, month: string) {
    this.check(month);
    const site = await this.prisma.site.findFirst({ where: { id: siteId, companyId }, select: { id: true, name: true } });
    if (!site) throw new NotFoundException('Site introuvable');
    const row = await this.prisma.payPeriod.findUnique({ where: { companyId_siteId_month: { companyId, siteId, month } } });
    const checklist = await this.checklist(companyId, month, row?.status !== 'closed');
    return this.shape(month, site, row, checklist);
  }

  // L'admin annonce la clôture du magasin : les managers terminent leurs
  // validations.
  async review(user: AuthenticatedUser, siteId: string, month: string) {
    const current = await this.get(user.companyId, siteId, month);
    if (current.status === 'closed') throw new BadRequestException('Cette période est déjà clôturée');
    await this.upsert(user.companyId, siteId, month, { status: 'in_review' });
    this.changed(user.companyId);
    return this.get(user.companyId, siteId, month);
  }

  async close(user: AuthenticatedUser, siteId: string, month: string) {
    const current = await this.get(user.companyId, siteId, month);
    if (current.status === 'closed') throw new BadRequestException('Cette période est déjà clôturée');
    if (!current.ended) throw new ConflictException('Un mois ne se clôture qu’une fois terminé');
    const c = current.checklist!;
    const blocking = [
      c.notComputed > 0
        ? `${c.notComputed} pointage(s) pas encore transformé(s) en prestations — lancez « Calculer depuis le pointage »`
        : null,
      c.drafts > 0 ? `${c.drafts} prestation(s) encore en brouillon` : null,
      c.openAnomalies > 0 ? `${c.openAnomalies} anomalie(s) ni résolue(s) ni marquée(s) traitée(s)` : null,
      c.unassigned
        ? `des prestations sans magasin (${c.unassigned.employees.join(', ')}) — rattachez ces employés à un magasin dans Équipe, puis recalculez`
        : null,
    ].filter(Boolean);
    if (blocking.length > 0) {
      throw new ConflictException(`Clôture de ${current.siteName} impossible : ${blocking.join(' ; ')}.`);
    }
    await this.upsert(user.companyId, siteId, month, { status: 'closed', closedBy: user.userId, closedAt: new Date() });
    await this.prisma.auditLog.create({
      data: {
        companyId: user.companyId,
        actorId: user.userId,
        action: 'pay_period_closed',
        targetTable: 'pay_periods',
        payload: { month, siteId },
      },
    });
    this.changed(user.companyId);
    return this.get(user.companyId, siteId, month);
  }

  // Réservé à l'admin, motif obligatoire : les corrections suivantes
  // passent par l'historique des prestations, et le prochain export du
  // magasin sera un export rectificatif.
  async reopen(user: AuthenticatedUser, siteId: string, month: string, comment: string) {
    const current = await this.get(user.companyId, siteId, month);
    if (current.status !== 'closed') throw new BadRequestException("Cette période n'est pas clôturée");
    await this.upsert(user.companyId, siteId, month, {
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
        payload: { month, siteId, reason: comment.trim() },
      },
    });
    this.changed(user.companyId);
    return this.get(user.companyId, siteId, month);
  }

  // La liste de contrôle n'a de sens que pour un mois commencé ; calculée
  // une fois pour toute l'entreprise, puis lue magasin par magasin.
  private async checklist(companyId: string, month: string, needed: boolean): Promise<ClosingChecklist | null> {
    const { from, to } = bounds(month);
    const today = localDate(new Date(), 'Europe/Brussels');
    if (!needed || today < from) return null;
    return this.workEntries.closingChecklist(companyId, from, today > to ? to : today);
  }

  private shape(month: string, site: { id: string; name: string }, row: PeriodRow | null, checklist: ClosingChecklist | null) {
    const { from, to } = bounds(month);
    const today = localDate(new Date(), 'Europe/Brussels');
    const status: PayPeriodStatus = (row?.status as PayPeriodStatus) ?? 'open';
    const mine = checklist?.bySite.find((s) => s.siteId === site.id);
    const u = checklist?.unassigned;
    return {
      month,
      siteId: site.id,
      siteName: site.name,
      from,
      to,
      status,
      ended: today > to,
      closedBy: row?.closedBy ?? null,
      closedAt: row?.closedAt ?? null,
      reopenedBy: row?.reopenedBy ?? null,
      reopenedAt: row?.reopenedAt ?? null,
      reopenReason: row?.reopenReason ?? null,
      checklist:
        status === 'closed' || !checklist
          ? null
          : {
              drafts: mine?.drafts ?? 0,
              notComputed: mine?.notComputed ?? 0,
              openAnomalies: mine?.openAnomalies ?? 0,
              unassigned: u && u.drafts + u.notComputed > 0 ? { count: u.drafts + u.notComputed, employees: u.employees } : null,
            },
    };
  }

  private check(month: string) {
    if (!MONTH.test(month)) throw new BadRequestException('Mois invalide (YYYY-MM)');
  }

  private upsert(companyId: string, siteId: string, month: string, data: Record<string, unknown>) {
    return this.prisma.payPeriod.upsert({
      where: { companyId_siteId_month: { companyId, siteId, month } },
      create: { companyId, siteId, month, ...data },
      update: data,
    });
  }

  private changed(companyId: string) {
    this.realtime.emitToCompany(companyId, 'work-entries:changed');
  }
}

export { monthLabel };
