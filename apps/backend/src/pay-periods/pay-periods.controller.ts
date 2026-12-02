import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { PayPeriodsService } from './pay-periods.service';
import { CommentDto } from '../work-entries/dto/work-entry.dto';

// Périodes de paie par magasin (décision #45) : lecture admin/manager (ses
// magasins pour un manager limité), mise en revue, clôture et réouverture
// admin uniquement.
@ApiTags('pay-periods')
@Controller('pay-periods')
@UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
@Roles('admin', 'manager')
export class PayPeriodsController {
  constructor(private readonly service: PayPeriodsService) {}

  @Get(':month')
  list(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string) {
    return this.service.list(user, month);
  }

  @Post(':month/sites/:siteId/review')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  review(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string, @Param('siteId', ParseUUIDPipe) siteId: string) {
    return this.service.review(user, siteId, month);
  }

  @Post(':month/sites/:siteId/close')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  close(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string, @Param('siteId', ParseUUIDPipe) siteId: string) {
    return this.service.close(user, siteId, month);
  }

  @Post(':month/sites/:siteId/reopen')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('month') month: string,
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: CommentDto,
  ) {
    return this.service.reopen(user, siteId, month, dto.comment);
  }
}
