import { BadRequestException, ConflictException } from '@nestjs/common';
import { PayPeriodsService } from './pay-periods.service';

describe('PayPeriodsService', () => {
  const admin = { userId: 'admin-1', companyId: 'company-a', role: 'admin' } as never;
  let prisma: { payPeriod: { findUnique: jest.Mock; upsert: jest.Mock }; auditLog: { create: jest.Mock } };
  let realtime: { emitToCompany: jest.Mock };
  let workEntries: { closingChecklist: jest.Mock };
  let service: PayPeriodsService;

  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-12-02T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(() => {
    prisma = {
      payPeriod: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    realtime = { emitToCompany: jest.fn() };
    workEntries = { closingChecklist: jest.fn().mockResolvedValue({ drafts: 0, notComputed: 0, openAnomalies: 0 }) };
    service = new PayPeriodsService(prisma as never, realtime as never, workEntries as never);
  });

  it('reads a month of the caller company, open by default, with its checklist', async () => {
    const period = await service.get('company-a', '2026-11');
    expect(prisma.payPeriod.findUnique).toHaveBeenCalledWith({ where: { companyId_month: { companyId: 'company-a', month: '2026-11' } } });
    expect(period).toEqual(expect.objectContaining({ status: 'open', ended: true, from: '2026-11-01', to: '2026-11-30' }));
    expect(workEntries.closingChecklist).toHaveBeenCalledWith('company-a', '2026-11-01', '2026-11-30');
    await expect(service.get('company-a', '2026-13')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('closes a finished month with nothing left to do, and logs it', async () => {
    await service.close(admin, '2026-11');
    expect(prisma.payPeriod.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ status: 'closed', closedBy: 'admin-1' }) }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'pay_period_closed', payload: { month: '2026-11' } }),
    });
  });

  it('refuses to close while drafts, missing lines or anomalies remain, or before the month ends', async () => {
    workEntries.closingChecklist.mockResolvedValue({ drafts: 3, notComputed: 0, openAnomalies: 1 });
    await expect(service.close(admin, '2026-11')).rejects.toThrow(
      'Clôture impossible : 3 prestation(s) encore en brouillon ; 1 anomalie(s) ni résolue(s) ni marquée(s) traitée(s).',
    );
    await expect(service.close(admin, '2026-12')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.payPeriod.upsert).not.toHaveBeenCalled();
  });

  it('reopens a closed month with a reason, traced', async () => {
    prisma.payPeriod.findUnique.mockResolvedValue({ status: 'closed' });
    await service.reopen(admin, '2026-11', 'Certificat médical reçu en retard');
    expect(prisma.payPeriod.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ status: 'reopened', reopenReason: 'Certificat médical reçu en retard' }) }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'pay_period_reopened' }),
    });

    prisma.payPeriod.findUnique.mockResolvedValue({ status: 'open' });
    await expect(service.reopen(admin, '2026-11', 'x x x')).rejects.toBeInstanceOf(BadRequestException);
  });
});
