import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { PayPeriodsService } from './pay-periods.service';
import { CommentDto } from '../work-entries/dto/work-entry.dto';

// Périodes de paie (décision #45) : lecture admin/manager, clôture et
// réouverture admin uniquement (toute l'entreprise est concernée).
@ApiTags('pay-periods')
@Controller('pay-periods')
@UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
@Roles('admin', 'manager')
export class PayPeriodsController {
  constructor(private readonly service: PayPeriodsService) {}

  @Get(':month')
  get(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string) {
    return this.service.get(user.companyId, month);
  }

  @Post(':month/review')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  review(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string) {
    return this.service.review(user, month);
  }

  @Post(':month/close')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  close(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string) {
    return this.service.close(user, month);
  }

  @Post(':month/reopen')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  reopen(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string, @Body() dto: CommentDto) {
    return this.service.reopen(user, month, dto.comment);
  }
}
