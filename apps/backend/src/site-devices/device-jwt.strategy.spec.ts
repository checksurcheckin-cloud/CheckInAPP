import { UnauthorizedException } from '@nestjs/common';
import { DeviceJwtStrategy } from './device-jwt.strategy';

describe('DeviceJwtStrategy', () => {
  const rotatedAt = new Date('2026-12-06T10:00:00Z');
  const rotatedAtSeconds = rotatedAt.getTime() / 1000;
  let prisma: { siteDevice: { findUnique: jest.Mock; updateMany: jest.Mock } };
  let strategy: DeviceJwtStrategy;

  beforeEach(() => {
    process.env.JWT_DEVICE_SECRET = 'test-device-secret';
    prisma = {
      siteDevice: {
        findUnique: jest.fn().mockResolvedValue({ qrRotatedAt: rotatedAt }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    strategy = new DeviceJwtStrategy(prisma as never);
  });

  const payload = (iat: number) => ({ deviceId: 'd1', siteId: 's1', companyId: 'c1', type: 'device' as const, iat });

  it('accepts a token issued after the last pairing code change', async () => {
    await expect(strategy.validate(payload(rotatedAtSeconds + 60))).resolves.toEqual({
      deviceId: 'd1',
      siteId: 's1',
      companyId: 'c1',
    });
  });

  it('rejects a token issued before the pairing code was changed', async () => {
    await expect(strategy.validate(payload(rotatedAtSeconds - 60))).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token for a device that no longer exists', async () => {
    prisma.siteDevice.findUnique.mockResolvedValue(null);
    await expect(strategy.validate(payload(rotatedAtSeconds + 60))).rejects.toThrow(UnauthorizedException);
  });
});
