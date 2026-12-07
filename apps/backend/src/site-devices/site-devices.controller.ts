import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RATE_LIMITS, RateLimit, RateLimitGuard } from '../security/rate-limit.guard';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { DeviceAuthGuard } from './device-auth.guard';
import { CurrentDevice, AuthenticatedDevice } from './current-device.decorator';
import { SiteDevicesService } from './site-devices.service';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { CreateSiteDeviceDto } from './dto/create-site-device.dto';
import { AuthenticateDeviceDto } from './dto/authenticate-device.dto';
import { EnrollBadgeDto } from './dto/enroll-badge.dto';
import { FindSiteDevicesQueryDto } from './dto/find-site-devices-query.dto';

@ApiTags('site-devices')
@Controller('site-devices')
export class SiteDevicesController {
  constructor(
    private readonly siteDevicesService: SiteDevicesService,
    private readonly siteScope: SiteScopeService,
  ) {}

  // Endpoint appelé par le terminal checkin-pos lui-même — pas de JWT
  // utilisateur ici, le device s'identifie avec son qrSecret.
  @Post('authenticate')
  @UseGuards(RateLimitGuard)
  @RateLimit(RATE_LIMITS.deviceAuth)
  authenticate(@Body() dto: AuthenticateDeviceDto) {
    return this.siteDevicesService.authenticate(dto);
  }

  // Un employé identifié par son PIN lie un nouveau badge à son compte,
  // directement au kiosk — device authentifié, pas de JWT utilisateur.
  @Post('enroll-badge')
  @UseGuards(DeviceAuthGuard)
  enrollBadge(@CurrentDevice() device: AuthenticatedDevice, @Body() dto: EnrollBadgeDto) {
    return this.siteDevicesService.enrollBadge(device.companyId, dto);
  }

  // Signal de vie de la tablette, appelé chaque minute par checkin-pos même
  // au repos : il tient « En ligne » à jour (DeviceJwtStrategy note
  // lastSeenAt) et fait découvrir à la tablette, par un 401, qu'on a changé
  // son code d'appairage — sans attendre le prochain pointage.
  @Get('me')
  @UseGuards(DeviceAuthGuard)
  me(@CurrentDevice() device: AuthenticatedDevice) {
    return { deviceId: device.deviceId, siteId: device.siteId };
  }

  // Annuaire du kiosk : l'employé choisit son nom avant de taper son PIN.
  // Device authentifié, scopé à l'entreprise et au site du device.
  @Get('employees')
  @UseGuards(DeviceAuthGuard)
  listEmployees(@CurrentDevice() device: AuthenticatedDevice) {
    return this.siteDevicesService.listEmployees(device);
  }

  // Admin/manager seulement : un employé n'a rien à faire de la liste des
  // tablettes. Lecture libre entre magasins, comme le planning (décision #36).
  @Get()
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: FindSiteDevicesQueryDto) {
    return this.siteDevicesService.findAll(user.companyId, query.siteId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSiteDeviceDto) {
    await this.siteScope.ensureSite(user, dto.siteId);
    return this.siteDevicesService.create(user.companyId, dto);
  }

  @Post(':id/rotate-secret')
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async rotateSecret(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.siteScope.ensureDevice(user, id);
    return this.siteDevicesService.rotateSecret(user.companyId, id);
  }
}
