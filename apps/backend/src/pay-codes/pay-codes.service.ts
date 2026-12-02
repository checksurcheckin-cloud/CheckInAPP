import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { PAY_CODE_CATALOG, defaultExportUnit } from './pay-code-catalog';
import { PayCodeSuggester, SuggestionResult, UploadedDocument } from './pay-code-suggester';
import { SavePayCodesDto } from './dto/save-pay-codes.dto';

// Codes de paie (décision #43) : correspondance entre les codes de
// prestation CheckIn et ceux du secrétariat social de l'entreprise.
@Injectable()
export class PayCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly suggester: PayCodeSuggester,
  ) {}

  async get(companyId: string) {
    const mappings = await this.prisma.payCodeMapping.findMany({
      where: { companyId },
      select: { code: true, status: true, externalCode: true, externalLabel: true, exportUnit: true, updatedAt: true },
      orderBy: [{ code: 'asc' }, { status: 'asc' }],
    });
    return { catalog: PAY_CODE_CATALOG, mappings, aiAvailable: this.suggester.isConfigured() };
  }

  async save(companyId: string, actorId: string, dto: SavePayCodesDto) {
    const byCode = new Map(PAY_CODE_CATALOG.map((c) => [c.code, c]));
    type Row = { code: string; status: string; externalCode: string; externalLabel: string | null; exportUnit: string };
    const rows = new Map<string, Row>();
    for (const m of dto.mappings) {
      const definition = byCode.get(m.code);
      if (!definition) throw new BadRequestException(`Code CheckIn inconnu : ${m.code}`);
      const status = m.status ?? 'all';
      const key = `${m.code}|${status}`;
      if (rows.has(key)) throw new BadRequestException(`Code en double : ${m.code} (${status})`);
      const externalCode = m.externalCode.trim();
      if (!externalCode) continue;
      const exportUnit = m.exportUnit ?? defaultExportUnit(definition.unit);
      // Une prestation en heures ne s'exporte pas en jours, et inversement :
      // CheckIn ne convertit pas (la durée d'un jour dépend du régime).
      if (
        (definition.unit === 'hours' && exportUnit === 'days') ||
        (definition.unit === 'days' && exportUnit !== 'days')
      ) {
        throw new BadRequestException(`Unité d'export incompatible pour ${m.code}`);
      }
      rows.set(key, { code: m.code, status, externalCode, externalLabel: m.externalLabel?.trim() || null, exportUnit });
    }

    const before = await this.prisma.payCodeMapping.findMany({
      where: { companyId },
      select: { code: true, status: true, externalCode: true, externalLabel: true, exportUnit: true },
    });
    const kept = new Set(rows.keys());
    const stale = before.filter((b) => !kept.has(`${b.code}|${b.status}`));
    await this.prisma.$transaction([
      ...stale.map((b) =>
        this.prisma.payCodeMapping.deleteMany({ where: { companyId, code: b.code, status: b.status } }),
      ),
      ...[...rows.values()].map(({ code, status, ...row }) =>
        this.prisma.payCodeMapping.upsert({
          where: { companyId_code_status: { companyId, code, status } },
          create: { companyId, code, status, ...row, updatedBy: actorId },
          update: { ...row, updatedBy: actorId },
        }),
      ),
    ]);
    await this.prisma.auditLog.create({
      data: {
        companyId,
        actorId,
        action: 'pay_codes_updated',
        targetTable: 'pay_code_mappings',
        payload: { aiVerified: dto.aiVerified ?? false, before, after: [...rows.values()] },
      },
    });
    this.realtime.emitToCompany(companyId, 'pay-codes:changed');
    return this.get(companyId);
  }

  // Le document n'est ni stocké ni journalisé : seulement son nom, sa taille
  // et le résultat (données éventuellement personnelles, RGPD).
  async suggest(companyId: string, actorId: string, file: UploadedDocument): Promise<SuggestionResult> {
    const result = await this.suggester.suggest(file);
    await this.prisma.auditLog.create({
      data: {
        companyId,
        actorId,
        action: 'pay_codes_ai_import',
        targetTable: 'pay_code_mappings',
        payload: {
          fileName: file.originalname,
          size: file.size,
          proposed: result.suggestions.filter((s) => s.externalCode).length,
        },
      },
    });
    return result;
  }
}
