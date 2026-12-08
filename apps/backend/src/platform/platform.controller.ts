import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RATE_LIMITS, RateLimit, RateLimitGuard } from '../security/rate-limit.guard';
import { CurrentPlatformAdmin, PlatformAuthGuard, PlatformPublic, PlatformRoles } from './platform-auth.guard';
import { AuthenticatedPlatformAdmin } from './platform-jwt';
import { PlatformAuthService } from './platform-auth.service';
import { PlatformService } from './platform.service';
import { CreateCompanyDto, PlatformLoginDto, UpdateSubscriptionDto } from './dto/platform.dto';
import { PlatformCompaniesService } from './platform-companies.service';

// Console interne de l'équipe CheckInApp (apps/platform-dashboard). Toutes
// les routes passent par PlatformAuthGuard — JAMAIS JwtAuthGuard : un token
// d'entreprise n'y donne aucun accès, et un token plateforme n'ouvre aucune
// route d'entreprise.
@ApiTags('platform')
@Controller('platform')
@UseGuards(PlatformAuthGuard)
export class PlatformController {
  constructor(
    private readonly auth: PlatformAuthService,
    private readonly platform: PlatformService,
    private readonly companies: PlatformCompaniesService,
  ) {}

  @PlatformPublic()
  @Post('auth/login')
  @UseGuards(RateLimitGuard)
  @RateLimit(RATE_LIMITS.platformLogin)
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: PlatformLoginDto) {
    return this.auth.login(dto.email, dto.password);
  }

  @Get('auth/me')
  me(@CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin) {
    return admin;
  }

  @Get('overview')
  overview() {
    return this.platform.overview();
  }

  @Get('companies')
  listCompanies() {
    return this.platform.listCompanies();
  }

  // Nouvelle entreprise + son premier admin (invité), tracé dans le journal.
  @Post('companies')
  @PlatformRoles('owner', 'admin')
  createCompany(@CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin, @Body() dto: CreateCompanyDto) {
    return this.companies.createCompany(admin, dto);
  }

  // Nouveau lien d'invitation pour un admin encore « invité ».
  @Post('companies/:id/admins/:userId/invitation-link')
  @PlatformRoles('owner', 'admin')
  regenerateAdminInvitation(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.companies.regenerateAdminInvitation(admin, id, userId);
  }

  @Get('companies/:id')
  getCompany(@Param('id', ParseUUIDPipe) id: string) {
    return this.platform.getCompany(id);
  }

  @Patch('companies/:id/subscription')
  @PlatformRoles('owner', 'admin')
  updateSubscription(
    @CurrentPlatformAdmin() admin: AuthenticatedPlatformAdmin,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.platform.updateSubscription(admin, id, dto);
  }

  @Get('devices')
  listDevices() {
    return this.platform.listDevices();
  }

  @Get('health')
  health() {
    return this.platform.health();
  }

  @Get('audit')
  listAudit() {
    return this.platform.listAudit();
  }
}
