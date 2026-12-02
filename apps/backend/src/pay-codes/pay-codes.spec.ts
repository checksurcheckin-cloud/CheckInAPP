import { BadRequestException, ServiceUnavailableException, UnsupportedMediaTypeException } from '@nestjs/common';
import { PayCodesService } from './pay-codes.service';
import { PayCodeSuggester, documentKind, sanitizeSuggestions } from './pay-code-suggester';
import { PAY_CODE_CATALOG } from './pay-code-catalog';

describe('PayCodesService', () => {
  let prisma: {
    payCodeMapping: { findMany: jest.Mock; deleteMany: jest.Mock; upsert: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };
  let realtime: { emitToCompany: jest.Mock };
  let suggester: { isConfigured: jest.Mock; suggest: jest.Mock };
  let service: PayCodesService;

  beforeEach(() => {
    prisma = {
      payCodeMapping: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        upsert: jest.fn(),
      },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
    };
    realtime = { emitToCompany: jest.fn() };
    suggester = { isConfigured: jest.fn().mockReturnValue(false), suggest: jest.fn() };
    service = new PayCodesService(prisma as never, realtime as never, suggester as never);
  });

  it('reads only the caller company mappings, with the full catalog', async () => {
    const result = await service.get('company-a');
    expect(prisma.payCodeMapping.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company-a' } }));
    expect(result.catalog).toHaveLength(PAY_CODE_CATALOG.length);
    expect(result.aiAvailable).toBe(false);
  });

  it('replaces the company mappings, per status, drops empty codes and logs before/after', async () => {
    prisma.payCodeMapping.findMany.mockResolvedValueOnce([
      { code: 'HS', status: 'all', externalCode: '1100', externalLabel: null, exportUnit: 'hours_decimal' },
    ]);
    await service.save('company-a', 'admin-1', {
      mappings: [
        { code: 'PREST_NORM', externalCode: ' 1000 ', externalLabel: 'Heures normales' },
        { code: 'PREST_NORM', status: 'student', externalCode: '1050', exportUnit: 'hours_hhmm' },
        { code: 'MALADIE', externalCode: '5000' },
        { code: 'HS', externalCode: '' },
      ],
      aiVerified: true,
    });
    // HS vidé : sa ligne disparaît.
    expect(prisma.payCodeMapping.deleteMany).toHaveBeenCalledWith({ where: { companyId: 'company-a', code: 'HS', status: 'all' } });
    expect(prisma.payCodeMapping.upsert).toHaveBeenCalledTimes(3);
    expect(prisma.payCodeMapping.upsert).toHaveBeenCalledWith({
      where: { companyId_code_status: { companyId: 'company-a', code: 'PREST_NORM', status: 'all' } },
      create: {
        companyId: 'company-a',
        code: 'PREST_NORM',
        status: 'all',
        externalCode: '1000',
        externalLabel: 'Heures normales',
        exportUnit: 'hours_decimal',
        updatedBy: 'admin-1',
      },
      update: { externalCode: '1000', externalLabel: 'Heures normales', exportUnit: 'hours_decimal', updatedBy: 'admin-1' },
    });
    expect(prisma.payCodeMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId_code_status: { companyId: 'company-a', code: 'PREST_NORM', status: 'student' } },
        update: expect.objectContaining({ externalCode: '1050', exportUnit: 'hours_hhmm' }),
      }),
    );
    // Un code en jours s'exporte en jours par défaut.
    expect(prisma.payCodeMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ externalCode: '5000', exportUnit: 'days' }) }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: 'company-a',
        action: 'pay_codes_updated',
        payload: expect.objectContaining({ aiVerified: true }),
      }),
    });
  });

  it('refuses an export unit that would need a conversion', async () => {
    await expect(
      service.save('company-a', 'admin-1', { mappings: [{ code: 'PREST_NORM', externalCode: '1', exportUnit: 'days' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.save('company-a', 'admin-1', { mappings: [{ code: 'MALADIE', externalCode: '1', exportUnit: 'hours_decimal' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses an unknown CheckIn code or a duplicate', async () => {
    await expect(
      service.save('company-a', 'admin-1', { mappings: [{ code: 'BONUS', externalCode: '9' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.save('company-a', 'admin-1', {
        mappings: [
          { code: 'PREST_NORM', externalCode: '1' },
          { code: 'PREST_NORM', status: 'all', externalCode: '2' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('logs an AI import without the document content', async () => {
    suggester.suggest.mockResolvedValue({
      suggestions: [{ code: 'PREST_NORM', externalCode: '1000', externalLabel: null, confidence: 'high', reason: '' }],
      unusedExternalCodes: [],
    });
    await service.suggest('company-a', 'admin-1', {
      originalname: 'codes.csv',
      mimetype: 'text/csv',
      size: 120,
      buffer: Buffer.from('1000;Heures normales'),
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'pay_codes_ai_import',
        payload: { fileName: 'codes.csv', size: 120, proposed: 1 },
      }),
    });
  });
});

describe('PayCodeSuggester', () => {
  const originalKey = process.env.ANTHROPIC_API_KEY;
  afterEach(() => {
    process.env.ANTHROPIC_API_KEY = originalKey;
    jest.restoreAllMocks();
  });

  it('recognises supported documents and explains Excel', () => {
    expect(documentKind({ originalname: 'codes.PDF', mimetype: 'application/octet-stream' })).toBe('pdf');
    expect(documentKind({ originalname: 'codes.csv', mimetype: 'application/octet-stream' })).toBe('text');
    expect(documentKind({ originalname: 'scan.png', mimetype: 'image/png' })).toBe('image');
    expect(() => documentKind({ originalname: 'codes.xlsx', mimetype: 'application/vnd.ms-excel' })).toThrow(
      UnsupportedMediaTypeException,
    );
  });

  it('keeps known codes only, once, flags codes missing from the document and lists the unused ones', () => {
    const result = sanitizeSuggestions(
      {
        mappings: [
          { checkinCode: 'PREST_NORM', externalCode: '1000', externalLabel: 'Prestations', confidence: 'high', reason: 'Libellé explicite' },
          { checkinCode: 'PREST_NORM', externalCode: '9999', confidence: 'high', reason: 'doublon' },
          { checkinCode: 'BONUS', externalCode: '1000', confidence: 'high', reason: 'inconnu' },
          { checkinCode: 'SUPP_NUIT', externalCode: '7777', confidence: 'high', reason: 'Prime de nuit' },
          { checkinCode: 'HS', externalCode: null, confidence: 'high', reason: 'rien' },
        ],
        unusedExternalCodes: [{ code: '1000' }, { code: '3000', label: 'Prime de fin d’année' }, { code: '3000' }],
      },
      'code;libellé\n1000;Prestations\n3000;Prime de fin d’année',
    );
    const byCode = new Map(result.suggestions.map((s) => [s.code, s]));
    expect(result.suggestions).toHaveLength(PAY_CODE_CATALOG.length);
    expect(byCode.get('PREST_NORM')).toEqual(expect.objectContaining({ externalCode: '1000', confidence: 'high' }));
    // Absent du document : probablement inventé, à vérifier.
    expect(byCode.get('SUPP_NUIT')).toEqual(expect.objectContaining({ externalCode: '7777', confidence: 'low' }));
    expect(byCode.get('HS')).toEqual(expect.objectContaining({ externalCode: null, confidence: 'none' }));
    expect(byCode.get('MALADIE')?.confidence).toBe('none');
    expect(result.unusedExternalCodes).toEqual([{ code: '3000', label: 'Prime de fin d’année' }]);
  });

  it('refuses clearly when no API key is configured', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const suggester = new PayCodeSuggester();
    expect(suggester.isConfigured()).toBe(false);
    await expect(
      suggester.suggest({ originalname: 'c.csv', mimetype: 'text/csv', size: 1, buffer: Buffer.from('x') }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('sends the document as data and reads the forced tool answer', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [
            {
              type: 'tool_use',
              name: 'propose_pay_code_mappings',
              input: { mappings: [{ checkinCode: 'PREST_NORM', externalCode: '1000', confidence: 'high', reason: 'ok' }], unusedExternalCodes: [] },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const result = await new PayCodeSuggester().suggest({
      originalname: 'codes.csv',
      mimetype: 'text/csv',
      size: 10,
      buffer: Buffer.from('1000;Heures normales'),
    });
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);
    expect((init as RequestInit).headers).toEqual(expect.objectContaining({ 'x-api-key': 'test-key' }));
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'propose_pay_code_mappings' });
    expect(body.messages[0].content[0]).toEqual({
      type: 'document',
      source: { type: 'text', media_type: 'text/plain', data: '1000;Heures normales' },
    });
    expect(result.suggestions.find((s) => s.code === 'PREST_NORM')?.externalCode).toBe('1000');
  });
});
