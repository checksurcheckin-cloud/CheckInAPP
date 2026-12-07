import { Body, Controller, Get, Header, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { RATE_LIMITS, RateLimit, RateLimitGuard } from '../security/rate-limit.guard';
import { ApiTags } from '@nestjs/swagger';
import { AccountService } from './account.service';
import { SetPasswordDto } from './dto/set-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { renderInvalidLinkPage, renderSetPasswordPage } from './set-password-page';

// Routes publiques (aucun guard) : on n'a pas encore de mot de passe quand on
// les appelle. Le jeton du lien fait office d'autorisation.
@ApiTags('auth')
@Controller('auth')
@UseGuards(RateLimitGuard)
export class AccountController {
  constructor(private readonly account: AccountService) {}

  // Page ouverte depuis l'email (invitation ou mot de passe oublié).
  @Get('set-password')
  @RateLimit(RATE_LIMITS.setPassword)
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async setPasswordPage(@Query('token') token?: string): Promise<string> {
    const info = await this.account.inspect(token);
    if (!info.valid || !token) return renderInvalidLinkPage();
    return renderSetPasswordPage(token, info, process.env.APP_WEB_URL);
  }

  @Post('set-password')
  @RateLimit(RATE_LIMITS.setPassword)
  @HttpCode(HttpStatus.OK)
  setPassword(@Body() dto: SetPasswordDto) {
    return this.account.setPassword(dto.token, dto.password);
  }

  // Même réponse que l'adresse existe ou non.
  @Post('forgot-password')
  @RateLimit(RATE_LIMITS.forgotPassword)
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.account.requestPasswordReset(dto.email);
    return { ok: true };
  }
}
