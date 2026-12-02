import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { PayrollExportsService } from './payroll-exports.service';

// Export de paie (décision #46) : admin uniquement, toute l'entreprise.
@ApiTags('payroll-exports')
@Controller('payroll-exports')
@UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
@Roles('admin')
export class PayrollExportsController {
  constructor(private readonly service: PayrollExportsService) {}

  @Get('month/:month')
  preview(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string) {
    return this.service.preview(user.companyId, month);
  }

  @Post('month/:month')
  create(@CurrentUser() user: AuthenticatedUser, @Param('month') month: string) {
    return this.service.create(user, month);
  }

  // Le fichier tel qu'il a été envoyé (même contenu, même empreinte).
  @Get(':id/download')
  async download(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const file = await this.service.download(user.companyId, id);
    return { fileName: file.fileName, content: file.content, fileHash: file.fileHash };
  }
}
