import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway, SIGNAL_WINDOW_MS } from './realtime.gateway';

describe('RealtimeGateway signal grouping', () => {
  const sent: string[] = [];
  let gateway: RealtimeGateway;

  beforeEach(() => {
    jest.useFakeTimers();
    sent.length = 0;
    gateway = new RealtimeGateway({} as JwtService, {} as PrismaService);
    (gateway as unknown as { server: unknown }).server = {
      to: (room: string) => ({ emit: (event: string) => sent.push(`${room} ${event}`) }),
    };
  });

  afterEach(() => {
    gateway.onModuleDestroy();
    jest.useRealTimers();
  });

  it('sends a single change once, right away', () => {
    gateway.emitToCompany('c1', 'shifts:changed');
    expect(sent).toHaveLength(1);
    jest.advanceTimersByTime(SIGNAL_WINDOW_MS * 3);
    expect(sent).toHaveLength(1);
  });

  it('turns a burst of 40 into two signals, the last one after the burst', () => {
    for (let i = 0; i < 40; i++) gateway.emitToCompany('c1', 'shifts:changed');
    expect(sent).toHaveLength(1);
    jest.advanceTimersByTime(SIGNAL_WINDOW_MS * 3);
    expect(sent).toHaveLength(2);
  });

  it('never mixes companies, users or events', () => {
    gateway.emitToCompany('c1', 'shifts:changed');
    gateway.emitToCompany('c2', 'shifts:changed');
    gateway.emitToCompany('c1', 'users:changed');
    gateway.emitToUser('u1', 'notifications:changed');
    expect(sent).toEqual([
      'company:c1 shifts:changed',
      'company:c2 shifts:changed',
      'company:c1 users:changed',
      'user:u1 notifications:changed',
    ]);
  });
});
