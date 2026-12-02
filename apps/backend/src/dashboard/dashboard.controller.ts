import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { DashboardService } from './dashboard.service';
import { DashboardQueryDto } from './dto/dashboard-query.dto';

// Page d'accueil de web-manager : présence, actions en attente et semaine en
// cours, sur les magasins gérés (décision #36) — jamais au-delà.
@ApiTags('dashboard')
@Controller('dashboard')
@UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
@Roles('admin', 'manager')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  get(@CurrentUser() user: AuthenticatedUser, @Query() query: DashboardQueryDto) {
    return this.dashboardService.get(user, query.siteId);
  }
}
