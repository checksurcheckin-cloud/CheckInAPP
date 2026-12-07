import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { DeviceAuthGuard } from '../site-devices/device-auth.guard';
import { CurrentDevice, AuthenticatedDevice } from '../site-devices/current-device.decorator';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { TimeEntriesService } from './time-entries.service';
import { CreateDeviceTimeEntryDto } from './dto/create-device-time-entry.dto';
import { CreateSelfTimeEntryDto } from './dto/create-self-time-entry.dto';
import { CreateManualTimeEntryDto } from './dto/create-manual-time-entry.dto';
import { CorrectTimeEntryDto, CorrectionReasonDto, TimeEntryDayQueryDto } from './dto/correct-time-entry.dto';
import { TimeEntryCorrectionsService } from './time-entry-corrections.service';
import { FindTimeEntriesQueryDto } from './dto/find-time-entries-query.dto';
import { ScanRotatingQrDto } from './dto/scan-rotating-qr.dto';
import { SyncOfflineTimeEntryDto } from './dto/sync-offline-time-entry.dto';

@ApiTags('time-entries')
@Controller('time-entries')
export class TimeEntriesController {
  constructor(
    private readonly timeEntriesService: TimeEntriesService,
    private readonly siteScope: SiteScopeService,
    private readonly corrections: TimeEntryCorrectionsService,
  ) {}

  // Appelé par checkin-pos — badge_scan / pin_code, device authentifié.
  @Post('device')
  @UseGuards(DeviceAuthGuard)
  createFromDevice(
    @CurrentDevice() device: AuthenticatedDevice,
    @Body() dto: CreateDeviceTimeEntryDto,
  ) {
    return this.timeEntriesService.createFromDevice(device, dto);
  }

  // Appelé par checkin-pos — QR rotatif (TOTP) affiché par le téléphone de
  // l'employé, scanné par la tablette. Modèle "Basic-Fit", device authentifié.
  @Post('scan-rotating-qr')
  @UseGuards(DeviceAuthGuard)
  scanRotatingQr(@CurrentDevice() device: AuthenticatedDevice, @Body() dto: ScanRotatingQrDto) {
    return this.timeEntriesService.createFromRotatingQr(device, dto);
  }

  // Appelé par checkin-pos au retour du réseau, pointage par pointage dans
  // l'ordre de la file hors connexion (décision #53). Toujours 2xx pour un
  // refus métier : { status: 'rejected', reason }.
  @Post('device/offline')
  @UseGuards(DeviceAuthGuard)
  syncOffline(@CurrentDevice() device: AuthenticatedDevice, @Body() dto: SyncOfflineTimeEntryDto) {
    return this.timeEntriesService.syncOffline(device, dto);
  }

  // Appelé par checkin-mobile — gps / qr_scan_own_phone, l'employé pointe pour lui-même.
  @Post('self')
  @UseGuards(JwtAuthGuard, TenantScopeGuard)
  createSelf(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSelfTimeEntryDto) {
    return this.timeEntriesService.createSelf(user, dto);
  }

  // Manager pointe à la place d'un employé.
  @Post('manual')
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async createManual(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateManualTimeEntryDto) {
    await this.siteScope.ensureSite(user, dto.siteId);
    return this.timeEntriesService.createManual(user, dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard, TenantScopeGuard)
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: FindTimeEntriesQueryDto) {
    return this.timeEntriesService.findAll(user, query);
  }

  // ---- Corrections (décision #52) : le pointage brut n'est jamais modifié.

  // Pointages d'un employé sur une journée, avec leurs corrections.
  @Get('day')
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async day(@CurrentUser() user: AuthenticatedUser, @Query() query: TimeEntryDayQueryDto) {
    await this.siteScope.ensureSite(user, query.siteId);
    return this.corrections.day(user.companyId, query.userId, query.siteId, query.date);
  }

  // Remplace un pointage par un pointage manuel (heure et/ou type corrigés).
  @Post(':id/correct')
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async correct(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CorrectTimeEntryDto) {
    await this.siteScope.ensureTimeEntry(user, id);
    return this.corrections.correct(user, id, dto);
  }

  // Écarte un pointage (il ne compte plus).
  @Post(':id/void')
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async void(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CorrectionReasonDto) {
    await this.siteScope.ensureTimeEntry(user, id);
    return this.corrections.void(user, id, dto.reason);
  }

  // Annule la correction d'un pointage : l'original compte de nouveau.
  @Post(':id/restore')
  @UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
  @Roles('admin', 'manager')
  async restore(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CorrectionReasonDto) {
    await this.siteScope.ensureTimeEntry(user, id);
    return this.corrections.restore(user, id, dto.reason);
  }
}
