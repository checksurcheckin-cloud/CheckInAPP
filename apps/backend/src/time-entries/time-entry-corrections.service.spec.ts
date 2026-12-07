import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { TimeEntryCorrectionsService } from './time-entry-corrections.service';

describe('TimeEntryCorrectionsService', () => {
  const manager = { userId: 'manager-1', companyId: 'company-a', role: 'manager' } as const;
  const now = new Date('2026-11-18T12:00:00Z');
  // Arrivée scannée à 08:12 à Bruxelles (07:12Z).
  const original = {
    id: 'entry-1',
    userId: 'u-1',
    siteId: 'site-a',
    type: 'clock_in',
    timestamp: new Date('2026-11-18T07:12:00Z'),
    source: 'pin_code',
    site: { timezone: 'Europe/Brussels' },
    correction: null as null | Record<string, unknown>,
  };
  let prisma: any;
  let realtime: { emitToCompany: jest.Mock };
  let service: TimeEntryCorrectionsService;

  beforeEach(() => {
    prisma = {
      timeEntry: {
        findFirst: jest.fn().mockResolvedValue({ ...original }),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'entry-2', ...data })),
        update: jest.fn(),
        delete: jest.fn(),
      },
      timeEntryCorrection: { create: jest.fn(), delete: jest.fn(), findUnique: jest.fn().mockResolvedValue(null) },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    realtime = { emitToCompany: jest.fn() };
    service = new TimeEntryCorrectionsService(prisma, realtime as never);
  });

  describe('correct', () => {
    it('adds a manual entry at the local time and links it, never touching the original', async () => {
      await service.correct(manager, 'entry-1', { time: '08:00', reason: 'Scanné en retard, arrivé à 8 h' }, now);

      expect(prisma.timeEntry.findFirst.mock.calls[0][0].where).toEqual({ id: 'entry-1', site: { companyId: 'company-a' } });
      expect(prisma.timeEntry.create).toHaveBeenCalledWith({
        data: {
          userId: 'u-1',
          siteId: 'site-a',
          type: 'clock_in',
          timestamp: new Date('2026-11-18T07:00:00Z'),
          source: 'manual_by_manager',
          createdBy: 'manager-1',
          creationReason: 'Scanné en retard, arrivé à 8 h',
        },
      });
      expect(prisma.timeEntryCorrection.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ timeEntryId: 'entry-1', kind: 'replace', replacementEntryId: 'entry-2', companyId: 'company-a' }),
      });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'time_entry_corrected',
          targetId: 'entry-1',
          payload: expect.objectContaining({
            before: expect.objectContaining({ timestamp: '2026-11-18T07:12:00.000Z' }),
            after: expect.objectContaining({ timestamp: '2026-11-18T07:00:00.000Z' }),
          }),
        }),
      });
      expect(prisma.timeEntry.update).not.toHaveBeenCalled();
      expect(prisma.timeEntry.delete).not.toHaveBeenCalled();
      expect(realtime.emitToCompany).toHaveBeenCalledWith('company-a', 'time-entries:changed');
    });

    it('can change the type and put the time on the next day (night shift)', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue({ ...original, timestamp: new Date('2026-11-17T21:00:00Z') });
      await service.correct(manager, 'entry-1', { time: '06:00', nextDay: true, type: 'clock_out' as never, reason: 'Mauvais bouton' }, now);
      expect(prisma.timeEntry.create.mock.calls[0][0].data).toMatchObject({ type: 'clock_out', timestamp: new Date('2026-11-18T05:00:00Z') });
    });

    it('refuses an entry from another company', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue(null);
      await expect(service.correct(manager, 'entry-x', { time: '08:00', reason: 'motif' }, now)).rejects.toThrow(NotFoundException);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it('refuses an entry that is already corrected', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue({ ...original, correction: { id: 'c-1' } });
      await expect(service.correct(manager, 'entry-1', { time: '08:00', reason: 'motif' }, now)).rejects.toThrow(ConflictException);
    });

    it('refuses a time in the future and a correction that changes nothing', async () => {
      await expect(service.correct(manager, 'entry-1', { time: '18:00', reason: 'motif' }, now)).rejects.toThrow(BadRequestException);
      await expect(service.correct(manager, 'entry-1', { time: '08:12', reason: 'motif' }, now)).rejects.toThrow(BadRequestException);
    });
  });

  describe('void', () => {
    it('records the correction and the audit entry', async () => {
      await service.void(manager, 'entry-1', 'Double scan');
      expect(prisma.timeEntryCorrection.create).toHaveBeenCalledWith({
        data: { companyId: 'company-a', timeEntryId: 'entry-1', kind: 'void', reason: 'Double scan', createdBy: 'manager-1' },
      });
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('time_entry_voided');
    });
  });

  describe('restore', () => {
    it('brings the original back and voids its replacement', async () => {
      const correction = { id: 'c-1', kind: 'replace', reason: 'x', createdBy: 'manager-1', createdAt: now, replacementEntryId: 'entry-2' };
      prisma.timeEntry.findFirst.mockResolvedValue({ ...original, correction });
      await service.restore(manager, 'entry-1', 'Erreur de correction');
      expect(prisma.timeEntryCorrection.delete).toHaveBeenCalledWith({ where: { id: 'c-1' } });
      expect(prisma.timeEntryCorrection.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ timeEntryId: 'entry-2', kind: 'void' }),
      });
      expect(prisma.auditLog.create.mock.calls[0][0].data.action).toBe('time_entry_restored');
    });

    it('refuses when the replacement was itself corrected since', async () => {
      prisma.timeEntry.findFirst.mockResolvedValue({ ...original, correction: { id: 'c-1', replacementEntryId: 'entry-2' } });
      prisma.timeEntryCorrection.findUnique.mockResolvedValue({ id: 'c-2' });
      await expect(service.restore(manager, 'entry-1', 'motif')).rejects.toThrow(ConflictException);
      expect(prisma.timeEntryCorrection.delete).not.toHaveBeenCalled();
    });

    it('refuses an entry that is not corrected', async () => {
      await expect(service.restore(manager, 'entry-1', 'motif')).rejects.toThrow(ConflictException);
    });
  });
});
