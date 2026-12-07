import { ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { CreateSiteDeviceDto } from './dto/create-site-device.dto';
import { AuthenticateDeviceDto } from './dto/authenticate-device.dto';
import { EnrollBadgeDto } from './dto/enroll-badge.dto';
import { AuthenticatedDevice } from './current-device.decorator';

// Ce qu'un manager voit d'une tablette, sans son qrSecret.
const PUBLIC_DEVICE_FIELDS = {
  id: true,
  siteId: true,
  deviceLabel: true,
  qrRotatedAt: true,
  lastSeenAt: true,
} as const;

interface DeviceJwtPayload {
  deviceId: string;
  siteId: string;
  companyId: string;
  type: 'device';
}

@Injectable()
export class SiteDevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly usersService: UsersService,
  ) {}

  // Seuls la création et le changement de code renvoient le qrSecret : c'est
  // le moment où le manager affiche le QR d'appairage à la tablette. Il n'est
  // plus jamais relisible ensuite (perdu = nouveau code).
  async create(companyId: string, dto: CreateSiteDeviceDto) {
    await this.ensureSiteInCompany(companyId, dto.siteId);
    const qrSecret = randomBytes(32).toString('hex');
    const device = await this.prisma.siteDevice.create({
      data: { siteId: dto.siteId, deviceLabel: dto.deviceLabel, qrSecret },
      select: { ...PUBLIC_DEVICE_FIELDS, qrSecret: true },
    });
    return device;
  }

  // Jamais de qrSecret dans la liste (identifiant d'accès d'un terminal).
  // Sans siteId : toutes les tablettes de l'entreprise.
  async findAll(companyId: string, siteId?: string) {
    if (siteId) await this.ensureSiteInCompany(companyId, siteId);
    return this.prisma.siteDevice.findMany({
      where: siteId ? { siteId } : { site: { companyId } },
      select: PUBLIC_DEVICE_FIELDS,
      orderBy: { deviceLabel: 'asc' },
    });
  }

  // Nouveau code d'appairage : l'ancien ne marche plus, et les jetons déjà
  // émis à la tablette sont refusés (DeviceJwtStrategy compare qrRotatedAt) —
  // une tablette perdue ou volée est déconnectée tout de suite.
  async rotateSecret(companyId: string, id: string) {
    await this.findOwned(companyId, id);
    const qrSecret = randomBytes(32).toString('hex');
    return this.prisma.siteDevice.update({
      where: { id },
      // lastSeenAt remis à zéro : l'ancienne tablette est déconnectée, la
      // liste ne doit plus la montrer « en ligne ».
      data: { qrSecret, qrRotatedAt: new Date(), lastSeenAt: null },
      select: { ...PUBLIC_DEVICE_FIELDS, qrSecret: true },
    });
  }

  async authenticate(dto: AuthenticateDeviceDto) {
    const device = await this.prisma.siteDevice.findUnique({
      where: { id: dto.deviceId },
      include: { site: true },
    });

    if (!device || !this.secretsMatch(device.qrSecret, dto.qrSecret)) {
      throw new UnauthorizedException('Identifiants device invalides');
    }

    const payload: DeviceJwtPayload = {
      deviceId: device.id,
      siteId: device.siteId,
      companyId: device.site.companyId,
      type: 'device',
    };

    const deviceToken = this.jwt.sign(payload, {
      secret: process.env.JWT_DEVICE_SECRET,
      expiresIn: process.env.JWT_DEVICE_EXPIRES_IN ?? '12h',
    });

    return { deviceToken, siteId: device.siteId, deviceLabel: device.deviceLabel };
  }

  listEmployees(device: AuthenticatedDevice) {
    return this.usersService.listKioskEmployees(device.companyId, device.siteId);
  }

  // Un employé identifié par son nom et son PIN peut lier un nouveau badge à
  // son compte directement au kiosk, sans passer par le panel manager (§2.8).
  // verifyPin rescope userId par companyId et bloque après 5 échecs.
  async enrollBadge(companyId: string, dto: EnrollBadgeDto) {
    const user = await this.usersService.verifyPin(companyId, dto.userId, dto.pin);
    if (!user) {
      throw new UnauthorizedException('PIN incorrect');
    }

    const existing = await this.prisma.user.findUnique({ where: { badgeCode: dto.badgeCode } });
    if (existing && existing.id !== user.id) {
      throw new ConflictException('Ce badge est déjà attribué à un autre employé');
    }

    return this.prisma.user.update({
      where: { id: user.id },
      data: { badgeCode: dto.badgeCode },
      select: { id: true, firstName: true, lastName: true, badgeCode: true },
    });
  }

  private async ensureSiteInCompany(companyId: string, siteId: string) {
    const site = await this.prisma.site.findFirst({ where: { id: siteId, companyId } });
    if (!site) {
      throw new NotFoundException('Site introuvable');
    }
    return site;
  }

  private async findOwned(companyId: string, id: string) {
    const device = await this.prisma.siteDevice.findFirst({
      where: { id, site: { companyId } },
    });
    if (!device) {
      throw new NotFoundException('Device introuvable');
    }
    return device;
  }

  // Comparaison en temps constant : qrSecret sert d'identifiant d'accès à un
  // terminal physique, pas question de laisser fuiter sa valeur via le temps
  // de réponse d'une comparaison naïve.
  private secretsMatch(expected: string, provided: string): boolean {
    const expectedBuf = Buffer.from(expected);
    const providedBuf = Buffer.from(provided);
    if (expectedBuf.length !== providedBuf.length) {
      return false;
    }
    return timingSafeEqual(expectedBuf, providedBuf);
  }
}
