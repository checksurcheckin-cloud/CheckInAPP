import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantScopeGuard } from '../auth/tenant-scope.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../auth/current-user.decorator';
import { RATE_LIMITS, RateLimit, RateLimitGuard } from '../security/rate-limit.guard';
import { PayCodesService } from './pay-codes.service';
import { SavePayCodesDto } from './dto/save-pay-codes.dto';
import { UploadedDocument } from './pay-code-suggester';

const MAX_UPLOAD = 10 * 1024 * 1024;

// Réglage d'entreprise : admin uniquement, comme les autres réglages
// (décision #37).
@ApiTags('pay-codes')
@Controller('pay-codes')
@UseGuards(JwtAuthGuard, TenantScopeGuard, RolesGuard)
@Roles('admin')
export class PayCodesController {
  constructor(private readonly payCodesService: PayCodesService) {}

  @Get()
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.payCodesService.get(user.companyId);
  }

  @Put()
  save(@CurrentUser() user: AuthenticatedUser, @Body() dto: SavePayCodesDto) {
    return this.payCodesService.save(user.companyId, user.userId, dto);
  }

  // Document du secrétariat social -> propositions de l'IA, rien n'est
  // enregistré.
  @Post('suggest')
  @UseGuards(RateLimitGuard)
  @RateLimit(RATE_LIMITS.payCodesAi)
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD } }))
  suggest(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file: UploadedDocument | undefined) {
    if (!file) throw new BadRequestException('Aucun fichier reçu');
    return this.payCodesService.suggest(user.companyId, user.userId, file);
  }
}
