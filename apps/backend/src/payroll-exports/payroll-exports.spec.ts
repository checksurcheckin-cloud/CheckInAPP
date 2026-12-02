import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { buildExport, toCsv } from './payroll-export-builder';
import { PayrollExportsService } from './payroll-exports.service';

const D = (date: string) => new Date(`${date}T00:00:00Z`);

const employees = [
  { id: 'u-1', firstName: 'Marie', lastName: 'Dupont', contractType: 'full_time', payrollStatus: 'white_collar', externalPayrollId: '000123' },
  { id: 'u-2', firstName: 'Tom', lastName: 'Peeters', contractType: 'student', payrollStatus: null, externalPayrollId: '000456' },
  { id: 'u-3', firstName: 'Awa', lastName: 'Diallo', contractType: 'full_time', payrollStatus: 'blue_collar', externalPayrollId: '000789' },
];
const mappings = [
  { code: 'PREST_NORM', status: 'all', externalCode: '1000', exportUnit: 'hours_decimal' },
  { code: 'PREST_NORM', status: 'student', externalCode: '1050', exportUnit: 'hours_hhmm' },
  { code: 'SUPP_DIM', status: 'all', externalCode: '1300', exportUnit: 'hours_decimal' },
  { code: 'PETIT_CHOM', status: 'all', externalCode: '6000', exportUnit: 'days' },
];

describe('payroll export builder', () => {
  it('writes one line per employee, day and code, translated per worker category', () => {
    const { rows, issues } = buildExport(
      [
        { userId: 'u-1', date: D('2026-12-14'), code: 'PREST_NORM', quantity: 7.5, unit: 'hours', reason: null },
        { userId: 'u-1', date: D('2026-12-14'), code: 'SUPP_DIM', quantity: 7.5, unit: 'hours', reason: null },
        { userId: 'u-2', date: D('2026-12-14'), code: 'PREST_NORM', quantity: 5, unit: 'hours', reason: null },
        { userId: 'u-3', date: D('2026-12-15'), code: 'PETIT_CHOM', quantity: 1, unit: 'days', reason: 'demenagement' },
      ],
      employees,
      mappings,
    );
    expect(issues).toEqual({ unmappedCodes: [], missingPayrollIds: [], unitMismatches: [] });
    expect(rows).toEqual([
      ['000789', 'Diallo Awa', 'ouvrier', '2026-12-15', 'PETIT_CHOM', '6000', '1', 'jours', 'demenagement'],
      ['000123', 'Dupont Marie', 'employe', '2026-12-14', 'PREST_NORM', '1000', '7.50', 'heures', ''],
      ['000123', 'Dupont Marie', 'employe', '2026-12-14', 'SUPP_DIM', '1300', '7.50', 'heures', ''],
      // Étudiant : sa propre rubrique, en heures:minutes.
      ['000456', 'Peeters Tom', 'etudiant', '2026-12-14', 'PREST_NORM', '1050', '5:00', 'heures', ''],
    ]);
  });

  it('lists everything that would make lines disappear silently', () => {
    const { rows, issues } = buildExport(
      [
        { userId: 'u-1', date: D('2026-12-14'), code: 'SUPP_NUIT', quantity: 2, unit: 'hours', reason: null },
        { userId: 'u-1', date: D('2026-12-14'), code: 'PETIT_CHOM', quantity: 3, unit: 'hours', reason: 'x' },
        { userId: 'u-4', date: D('2026-12-14'), code: 'PREST_NORM', quantity: 8, unit: 'hours', reason: null },
        { userId: 'u-5', date: D('2026-12-14'), code: 'PREST_NORM', quantity: 8, unit: 'hours', reason: null },
      ],
      [
        ...employees,
        { id: 'u-5', firstName: 'Lucas', lastName: 'Petit', contractType: null, payrollStatus: null, externalPayrollId: null },
      ],
      mappings,
    );
    expect(issues.unmappedCodes).toEqual([{ code: 'SUPP_NUIT', status: 'white_collar', employees: ['Dupont Marie'] }]);
    expect(issues.missingPayrollIds).toEqual([{ userId: 'u-5', name: 'Petit Lucas' }]);
    expect(issues.unitMismatches).toEqual([{ code: 'PETIT_CHOM', entryUnit: 'hours', exportUnit: 'days' }]);
    expect(rows).toHaveLength(1);
  });

  it('produces an Excel-friendly CSV with the spec header', () => {
    const csv = toCsv([['000123', 'Dupont, Marie', 'employe', '2026-12-14', 'PREST_NORM', '1000', '7.50', 'heures', '']]);
    expect(csv.startsWith('﻿matricule_externe,nom,statut,date,code_checkin,code_externe,quantite,unite,motif\r\n')).toBe(true);
    expect(csv).toContain('000123,"Dupont, Marie",employe,2026-12-14,PREST_NORM,1000,7.50,heures,\r\n');
  });
});

describe('PayrollExportsService', () => {
  const admin = { userId: 'admin-1', companyId: 'company-a', role: 'admin' } as never;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let service: PayrollExportsService;

  beforeEach(() => {
    prisma = {
      site: { findFirst: jest.fn().mockResolvedValue({ id: 'site-a', name: 'Site Ixelles' }) },
      payPeriod: { findUnique: jest.fn().mockResolvedValue({ status: 'closed' }) },
      workEntry: {
        findMany: jest.fn().mockResolvedValue([
          { userId: 'u-1', date: D('2026-11-16'), code: 'PREST_NORM', quantity: 8, unit: 'hours', reason: null },
        ]),
      },
      payCodeMapping: { findMany: jest.fn().mockResolvedValue(mappings) },
      user: { findMany: jest.fn().mockResolvedValue(employees) },
      payrollExport: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'exp-1', ...data })),
        findFirst: jest.fn(),
      },
      auditLog: { create: jest.fn() },
    };
    service = new PayrollExportsService(prisma as never);
  });

  it('exports only validated lines of one site of the caller company, hashed and audited', async () => {
    const result = await service.create(admin, 'site-a', '2026-11');
    expect(prisma.payPeriod.findUnique).toHaveBeenCalledWith({
      where: { companyId_siteId_month: { companyId: 'company-a', siteId: 'site-a', month: '2026-11' } },
    });
    expect(prisma.workEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'company-a', siteId: 'site-a', status: 'validated', date: { gte: D('2026-11-01'), lte: D('2026-11-30') } },
      }),
    );
    expect(prisma.payCodeMapping.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a' } }));
    const data = prisma.payrollExport.create.mock.calls[0][0].data;
    expect(data).toEqual(
      expect.objectContaining({
        companyId: 'company-a',
        siteId: 'site-a',
        month: '2026-11',
        rowCount: 1,
        isCorrection: false,
        fileName: 'checkin-prestations-site-ixelles-2026-11.csv',
      }),
    );
    expect(data.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.content).toContain('000123,Dupont Marie,employe,2026-11-16,PREST_NORM,1000,8.00,heures,');
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'payroll_exported', targetId: 'exp-1' }),
    });
  });

  it('marks a second export of the same site and month as a correction', async () => {
    prisma.payrollExport.count.mockResolvedValue(1);
    await service.create(admin, 'site-a', '2026-11');
    expect(prisma.payrollExport.count).toHaveBeenCalledWith({ where: { companyId: 'company-a', siteId: 'site-a', month: '2026-11' } });
    expect(prisma.payrollExport.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ isCorrection: true, fileName: 'checkin-prestations-site-ixelles-2026-11-rectificatif-1.csv' }),
    );
  });

  it('refuses an open month, a blocking issue, an empty month, a bad month or a site of another company', async () => {
    prisma.payPeriod.findUnique.mockResolvedValueOnce({ status: 'reopened' });
    await expect(service.create(admin, 'site-a', '2026-11')).rejects.toBeInstanceOf(ConflictException);

    prisma.payCodeMapping.findMany.mockResolvedValueOnce([]);
    await expect(service.create(admin, 'site-a', '2026-11')).rejects.toThrow('complétez les codes de paie');

    prisma.workEntry.findMany.mockResolvedValueOnce([]);
    await expect(service.create(admin, 'site-a', '2026-11')).rejects.toThrow('Aucune prestation validée');

    await expect(service.create(admin, 'site-a', '2026-1')).rejects.toBeInstanceOf(BadRequestException);

    prisma.site.findFirst.mockResolvedValueOnce(null);
    await expect(service.create(admin, 'site-of-b', '2026-11')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.payrollExport.create).not.toHaveBeenCalled();
  });

  it('never serves another company export', async () => {
    prisma.payrollExport.findFirst.mockResolvedValue(null);
    await expect(service.download('company-a', 'exp-of-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.payrollExport.findFirst).toHaveBeenCalledWith({ where: { id: 'exp-of-b', companyId: 'company-a' } });
  });
});
