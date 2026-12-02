import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { WorkEntriesService } from './work-entries.service';
import { PAY_CODE_CATALOG } from '../pay-codes/pay-code-catalog';
import {
  AcknowledgeAnomalyDto,
  CommentDto,
  CreateWorkEntryDto,
  RegularizeDto,
  ListWorkEntriesDto,
  UpdateWorkEntryDto,
  ValidateWorkEntriesDto,
  WorkEntryRangeDto,
} from './dto/work-entry.dto';

// Prestations (décision #44), admin/manager. Lectures limitées aux magasins
// du périmètre ; écritures vérifiées sur l'employé réellement concerné
// (décision #36).
@ApiTags('work-entries')
@Controller('work-entries')
@UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
@Roles('admin', 'manager')
export class WorkEntriesController {
  constructor(
    private readonly service: WorkEntriesService,
    private readonly siteScope: SiteScopeService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListWorkEntriesDto) {
    return this.service.list(user, query);
  }

  // Catalogue des codes de prestation (libellés, unités) — la page Codes de
  // paie est réservée à l'admin, les managers en ont besoin ici.
  @Get('codes')
  codes() {
    return PAY_CODE_CATALOG;
  }

  @Get('anomalies')
  anomalies(@CurrentUser() user: AuthenticatedUser, @Query() query: WorkEntryRangeDto) {
    return this.service.anomalies(user, query);
  }

  // Anomalie légitime marquée « traitée » (motif) : ne bloque plus la
  // clôture (décision #45).
  @Post('anomalies/ack')
  @HttpCode(HttpStatus.OK)
  async acknowledge(@CurrentUser() user: AuthenticatedUser, @Body() dto: AcknowledgeAnomalyDto) {
    const userId = dto.key.split(':')[1];
    if (userId) await this.siteScope.ensureUser(user, userId);
    if (dto.siteId) await this.siteScope.ensureSite(user, dto.siteId);
    return this.service.acknowledge(user, dto.key, dto.comment, dto.siteId);
  }

  // Corriger une anomalie de pointage (départ oublié, shift sans pointage).
  @Post('regularize')
  @HttpCode(HttpStatus.OK)
  async regularize(@CurrentUser() user: AuthenticatedUser, @Body() dto: RegularizeDto) {
    await this.siteScope.ensureUser(user, dto.userId);
    await this.siteScope.ensureSite(user, dto.siteId);
    return this.service.regularize(user, dto);
  }

  @Post('recompute')
  @HttpCode(HttpStatus.OK)
  recompute(@CurrentUser() user: AuthenticatedUser, @Body() dto: WorkEntryRangeDto) {
    return this.service.recompute(user, dto);
  }

  @Post()
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateWorkEntryDto) {
    await this.siteScope.ensureUser(user, dto.userId);
    return this.service.create(user, dto);
  }

  @Patch(':id')
  async update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateWorkEntryDto) {
    await this.siteScope.ensureUser(user, await this.service.ownerOf(user.companyId, id));
    return this.service.update(user, id, dto);
  }

  @Post(':id/dismiss')
  @HttpCode(HttpStatus.OK)
  async dismiss(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CommentDto) {
    await this.siteScope.ensureUser(user, await this.service.ownerOf(user.companyId, id));
    return this.service.dismiss(user, id, dto.comment);
  }

  @Post('validate')
  @HttpCode(HttpStatus.OK)
  async validate(@CurrentUser() user: AuthenticatedUser, @Body() dto: ValidateWorkEntriesDto) {
    for (const owner of await this.service.ownersOf(user.companyId, dto.ids)) {
      await this.siteScope.ensureUser(user, owner);
    }
    return this.service.validate(user, dto.ids);
  }

  @Post(':id/unvalidate')
  @HttpCode(HttpStatus.OK)
  async unvalidate(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: CommentDto) {
    await this.siteScope.ensureUser(user, await this.service.ownerOf(user.companyId, id));
    return this.service.unvalidate(user, id, dto.comment);
  }

  @Get(':id/history')
  history(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.history(user.companyId, id);
  }
}
