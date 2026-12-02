import { ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../auth/current-user.decorator';
import { EXPORT_FORMAT, buildExport, hasBlockingIssues, toCsv } from './payroll-export-builder';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const PREVIEW_ROWS = 30;

function bounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: new Date(`${month}-01T00:00:00Z`), to: new Date(`${month}-${String(last).padStart(2, '0')}T00:00:00Z`) };
}

const LIST_SELECT = {
  id: true,
  month: true,
  format: true,
  fileName: true,
  fileHash: true,
  rowCount: true,
  isCorrection: true,
  createdBy: true,
  createdAt: true,
} as const;

// Export des prestations validées d'un mois clôturé vers le secrétariat
// social (décision #46). Refusé tant qu'un code utilisé n'a pas de
// correspondance, qu'un employé n'a pas de matricule ou qu'une unité est
// incompatible : rien ne part en silence.
@Injectable()
export class PayrollExportsService {
  constructor(private readonly prisma: PrismaService) {}

  async preview(companyId: string, month: string) {
    const { period, built } = await this.build(companyId, month);
    const exports = await this.prisma.payrollExport.findMany({
      where: { companyId, month },
      select: LIST_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    return {
      month,
      periodStatus: period?.status ?? 'open',
      rowCount: built.rows.length,
      rows: built.rows.slice(0, PREVIEW_ROWS),
      issues: built.issues,
      blocking: hasBlockingIssues(built.issues),
      exports,
    };
  }

  async create(user: AuthenticatedUser, month: string) {
    const { period, built } = await this.build(user.companyId, month);
    if (period?.status !== 'closed') {
      throw new ConflictException('Clôturez d’abord le mois : seules les prestations d’un mois clôturé s’exportent.');
    }
    if (hasBlockingIssues(built.issues)) {
      throw new ConflictException('Export impossible : complétez les codes de paie et les matricules signalés.');
    }
    if (built.rows.length === 0) throw new ConflictException('Aucune prestation validée à exporter pour ce mois.');

    const previous = await this.prisma.payrollExport.count({ where: { companyId: user.companyId, month } });
    const content = toCsv(built.rows);
    const fileHash = createHash('sha256').update(content, 'utf8').digest('hex');
    const isCorrection = previous > 0;
    const fileName = `checkin-prestations-${month}${isCorrection ? `-rectificatif-${previous}` : ''}.csv`;
    const created = await this.prisma.payrollExport.create({
      data: {
        companyId: user.companyId,
        month,
        format: EXPORT_FORMAT,
        fileName,
        content,
        fileHash,
        rowCount: built.rows.length,
        isCorrection,
        createdBy: user.userId,
      },
      select: LIST_SELECT,
    });
    await this.prisma.auditLog.create({
      data: {
        companyId: user.companyId,
        actorId: user.userId,
        action: 'payroll_exported',
        targetTable: 'payroll_exports',
        targetId: created.id,
        payload: { month, rowCount: created.rowCount, fileHash, isCorrection },
      },
    });
    return { ...created, content };
  }

  async download(companyId: string, id: string) {
    const found = await this.prisma.payrollExport.findFirst({ where: { id, companyId } });
    if (!found) throw new NotFoundException('Export introuvable');
    return found;
  }

  private async build(companyId: string, month: string) {
    if (!MONTH.test(month)) throw new BadRequestException('Mois invalide (YYYY-MM)');
    const { from, to } = bounds(month);
    const [period, entries, mappings] = await Promise.all([
      this.prisma.payPeriod.findUnique({ where: { companyId_month: { companyId, month } } }),
      this.prisma.workEntry.findMany({
        where: { companyId, status: 'validated', date: { gte: from, lte: to } },
        select: { userId: true, date: true, code: true, quantity: true, unit: true, reason: true },
      }),
      this.prisma.payCodeMapping.findMany({
        where: { companyId },
        select: { code: true, status: true, externalCode: true, exportUnit: true },
      }),
    ]);
    const employees = await this.prisma.user.findMany({
      where: { companyId, id: { in: [...new Set(entries.map((e) => e.userId))] } },
      select: { id: true, firstName: true, lastName: true, contractType: true, payrollStatus: true, externalPayrollId: true },
    });
    return { period, built: buildExport(entries, employees, mappings) };
  }
}
