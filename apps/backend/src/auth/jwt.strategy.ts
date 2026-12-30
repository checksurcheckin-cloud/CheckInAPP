import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { ensureAccountWithinLimit } from '../security/rate-limit.guard';
import { loadActiveSession, UserJwtPayload } from './session';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_ACCESS_SECRET,
    });
  }

  // Le retour de validate() devient req.user dans les controllers. Compte
  // relu en base (session.ts) : désactivé, révoqué ou supprimé => 401.
  async validate(payload: UserJwtPayload) {
    if (payload?.sub) ensureAccountWithinLimit(payload.sub);
    const session = await loadActiveSession(this.prisma, payload);
    if (!session) {
      throw new UnauthorizedException('Session expirée, reconnectez-vous');
    }
    return session;
  }
}
