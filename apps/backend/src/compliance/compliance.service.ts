import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ComplianceShift, Violation, checkEmployee } from './compliance.engine';
import { CheckComplianceQueryDto } from './dto/check-compliance-query.dto';
import { AcknowledgeComplianceDto } from './dto/acknowledge-compliance.dto';
import { PreviewComplianceDto } from './dto/preview-compliance.dto';
import { RULE_PACKS } from './rule-packs';

const DAY = 24 * 3_600_000;
// Marge chargée autour de la période : repos entre deux journées, semaines
// entamées et repos compensatoire du dimanche (6 jours).
const MARGIN = 8 * DAY;
// Mois affiché par le planning + débordement des semaines.
const MAX_RANGE = 45 * DAY;

export interface ComplianceReport {
  violations: Violation[];
  // Employés planifiés dont le contrat n'est pas renseigné : leurs contrôles
  // tournent avec les règles d'un temps plein majeur.
  missingContract: string[];
}

@Injectable()
export class ComplianceService {
  constructor(private readonly prisma: PrismaService) {}

  listRulePacks() {
    return RULE_PACKS.map((p) => ({ code: p.code, label: p.label, toValidate: p.toValidate, sources: p.sources }));
  }

  // Contrôle de tous les employés qui ont un shift sur la période (du site
  // demandé, ou de toute l'entreprise). Chaque employé est contrôlé sur TOUS
  // ses shifts, tous sites confondus : les limites sont personnelles.
  async check(companyId: string, query: CheckComplianceQueryDto, now = new Date()): Promise<ComplianceReport> {
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (!(to > from) || to.getTime() - from.getTime() > MAX_RANGE) {
      throw new BadRequestException('Période invalide (45 jours maximum)');
    }

    const scheduled = await this.prisma.shiftAssignment.findMany({
      where: {
        status: { not: 'cancelled' },
        shift: {
          status: { not: 'cancelled' },
          startsAt: { lt: to },
          endsAt: { gt: from },
          site: { companyId, ...(query.siteId ? { id: query.siteId } : {}) },
        },
      },
      select: { userId: true },
      distinct: ['userId'],
    });
    const userIds = scheduled.map((a) => a.userId);
    if (userIds.length === 0) return { violations: [], missingContract: [] };

    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds }, companyId },
      select: { id: true, contractType: true, weeklyContractHours: true, birthDate: true },
    });

    // Un étudiant est contrôlé sur son contingent annuel : toute l'année.
    const yearStart = new Date(Date.UTC(from.getUTCFullYear(), 0, 1) - DAY);
    const assignments = await this.prisma.shiftAssignment.findMany({
      where: {
        userId: { in: users.map((u) => u.id) },
        status: { not: 'cancelled' },
        shift: {
          status: { not: 'cancelled' },
          site: { companyId },
          startsAt: { lt: new Date(to.getTime() + MARGIN) },
          endsAt: { gt: users.some((u) => u.contractType === 'student') ? yearStart : new Date(from.getTime() - MARGIN) },
        },
      },
      select: {
        userId: true,
        shift: {
          select: {
            id: true,
            siteId: true,
            startsAt: true,
            endsAt: true,
            status: true,
            site: { select: { timezone: true, jointCommittee: true, company: { select: { jointCommittee: true } } } },
          },
        },
      },
    });

    const shiftsByUser = new Map<string, ComplianceShift[]>();
    for (const a of assignments) {
      const list = shiftsByUser.get(a.userId) ?? [];
      list.push({
        id: a.shift.id,
        startsAt: a.shift.startsAt,
        endsAt: a.shift.endsAt,
        status: a.shift.status,
        timezone: a.shift.site.timezone ?? 'Europe/Brussels',
        jointCommittee: a.shift.site.jointCommittee ?? a.shift.site.company.jointCommittee,
      });
      shiftsByUser.set(a.userId, list);
    }

    const marginStart = new Date(from.getTime() - MARGIN);
    const violations: Violation[] = [];
    for (const user of users) {
      const all = shiftsByUser.get(user.id) ?? [];
      const shifts = user.contractType === 'student' ? all : all.filter((s) => s.endsAt > marginStart);
      violations.push(
        ...checkEmployee({
          employee: {
            id: user.id,
            contractType: user.contractType,
            weeklyContractHours: user.weeklyContractHours,
            birthDate: user.birthDate,
          },
          shifts,
          window: { from, to },
          now,
        }),
      );
    }

    // Calculées sur tous les sites (limites personnelles), mais affichées par
    // site : seules les alertes qui touchent au moins un shift du site
    // demandé (ex. un repos trop court entre un shift d'Ixelles et un de
    // Bruxelles apparaît dans les deux).
    const siteShiftIds = query.siteId
      ? new Set(assignments.filter((a) => a.shift.siteId === query.siteId).map((a) => a.shift.id))
      : null;
    return {
      violations: siteShiftIds ? violations.filter((v) => v.shiftIds.some((id) => siteShiftIds.has(id))) : violations,
      missingContract: users.filter((u) => !u.contractType).map((u) => u.id),
    };
  }

  // Shift market : alertes que créerait ce shift s'il était donné à chacun
  // des candidats (sans rien enregistrer). Seules les infractions qui
  // touchent CE shift sont renvoyées, sans les simples rappels (info).
  async preview(
    companyId: string,
    dto: PreviewComplianceDto,
    now = new Date(),
  ): Promise<Record<string, Violation[]>> {
    const shift = await this.prisma.shift.findFirst({
      where: { id: dto.shiftId, site: { companyId } },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        site: { select: { timezone: true, jointCommittee: true, company: { select: { jointCommittee: true } } } },
      },
    });
    if (!shift) throw new NotFoundException('Shift introuvable');

    const users = await this.prisma.user.findMany({
      where: { id: { in: dto.userIds }, companyId },
      select: { id: true, contractType: true, weeklyContractHours: true, birthDate: true },
    });
    const isStudent = users.some((u) => u.contractType === 'student');
    const yearStart = new Date(Date.UTC(shift.startsAt.getUTCFullYear(), 0, 1) - DAY);
    const assignments = await this.prisma.shiftAssignment.findMany({
      where: {
        userId: { in: users.map((u) => u.id) },
        status: { not: 'cancelled' },
        shiftId: { not: shift.id },
        shift: {
          status: { not: 'cancelled' },
          site: { companyId },
          startsAt: { lt: new Date(shift.endsAt.getTime() + MARGIN) },
          endsAt: { gt: isStudent ? yearStart : new Date(shift.startsAt.getTime() - MARGIN) },
        },
      },
      select: {
        userId: true,
        shift: {
          select: {
            id: true,
            siteId: true,
            startsAt: true,
            endsAt: true,
            status: true,
            site: { select: { timezone: true, jointCommittee: true, company: { select: { jointCommittee: true } } } },
          },
        },
      },
    });

    const toComplianceShift = (s: typeof shift & { status: string }): ComplianceShift => ({
      id: s.id,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      status: s.status,
      timezone: s.site.timezone ?? 'Europe/Brussels',
      jointCommittee: s.site.jointCommittee ?? s.site.company.jointCommittee,
    });
    // Le shift tel qu'il serait une fois validé : publié, au candidat.
    const target = toComplianceShift({ ...shift, status: 'published' });

    const result: Record<string, Violation[]> = {};
    for (const user of users) {
      const own = assignments.filter((a) => a.userId === user.id).map((a) => toComplianceShift(a.shift));
      const shifts = user.contractType === 'student' ? own : own.filter((s) => s.endsAt > new Date(shift.startsAt.getTime() - MARGIN));
      result[user.id] = checkEmployee({
        employee: {
          id: user.id,
          contractType: user.contractType,
          weeklyContractHours: user.weeklyContractHours,
          birthDate: user.birthDate,
        },
        shifts: [...shifts, target],
        window: { from: shift.startsAt, to: shift.endsAt },
        now,
      }).filter((v) => v.severity !== 'info' && v.shiftIds.includes(shift.id));
    }
    return result;
  }

  // Trace dans l'AuditLog qu'un manager a publié malgré des alertes —
  // l'avertissement n'est pas bloquant, mais il doit être assumé.
  async acknowledge(companyId: string, actorId: string, dto: AcknowledgeComplianceDto) {
    const shiftIds = [...new Set([...dto.shiftIds, ...dto.violations.flatMap((v) => v.shiftIds)])];
    const owned = await this.prisma.shift.count({ where: { id: { in: shiftIds }, site: { companyId } } });
    if (owned !== shiftIds.length) throw new NotFoundException('Shift introuvable');
    const userIds = [...new Set(dto.violations.map((v) => v.userId))];
    const users = await this.prisma.user.count({ where: { id: { in: userIds }, companyId } });
    if (users !== userIds.length) throw new NotFoundException('Employé introuvable');

    await this.prisma.auditLog.create({
      data: {
        companyId,
        actorId,
        action: 'compliance_warnings_acknowledged',
        targetTable: 'shifts',
        payload: {
          context: dto.context ?? 'publish',
          shiftIds: dto.shiftIds,
          violations: dto.violations.map((v) => ({ ...v })),
        },
      },
    });
  }
}

