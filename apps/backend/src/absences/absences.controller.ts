import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { SiteScopeService } from '../site-scope/site-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { AbsencesService } from './absences.service';
import { CreateAbsenceDto } from './dto/create-absence.dto';
import { UpdateAbsenceDto } from './dto/update-absence.dto';
import { ListAbsencesQueryDto } from './dto/list-absences-query.dto';

// Absences (décision #42). Les écritures d'un manager limité ne visent que
// les employés de ses magasins (décision #36), vérifié sur l'absence
// réellement ciblée, rechargée et rescopée par companyId.
@ApiTags('absences')
@Controller('absences')
@UseGuards(JwtAuthGuard, TenantScopeGuard)
export class AbsencesController {
  constructor(
    private readonly absencesService: AbsencesService,
    private readonly siteScope: SiteScopeService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListAbsencesQueryDto) {
    return this.absencesService.list(user, query);
  }

  @Post()
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAbsenceDto) {
    if (user.role !== 'employee' && dto.userId) await this.siteScope.ensureUser(user, dto.userId);
    return this.absencesService.create(user, dto);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  async update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateAbsenceDto) {
    await this.ensureTarget(user, id);
    return this.absencesService.update(user, id, dto);
  }

  @Post(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  async approve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.ensureTarget(user, id);
    return this.absencesService.decide(user, id, true);
  }

  @Post(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  async reject(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.ensureTarget(user, id);
    return this.absencesService.decide(user, id, false);
  }

  // Employé : sa propre demande en attente ; manager : toute absence.
  @Post(':id/cancel')
  async cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    if (user.role !== 'employee') await this.ensureTarget(user, id);
    return this.absencesService.cancel(user, id);
  }

  @Get(':id/shifts')
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  affectedShifts(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.absencesService.affectedShifts(user.companyId, id);
  }

  @Post(':id/release-shifts')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles('admin', 'manager')
  async releaseShifts(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.ensureTarget(user, id);
    return this.absencesService.releaseShifts(user.companyId, id);
  }

  // Absence d'un employé hors des magasins du manager limité : 403. Une
  // absence d'une autre entreprise reste introuvable (404 dans le service).
  private async ensureTarget(user: AuthenticatedUser, id: string) {
    const absence = await this.prisma.absence.findFirst({
      where: { id, companyId: user.companyId },
      select: { userId: true },
    });
    if (absence) await this.siteScope.ensureUser(user, absence.userId);
  }
}
