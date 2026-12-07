import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { LoginAttempts } from '../security/login-attempts';
import { issuedBeforeRevocation, UserJwtPayload } from './session';

type JwtPayload = Omit<UserJwtPayload, 'iat'>;

// Sous-ensemble de la table User sûr à renvoyer au client (pas de passwordHash).
interface SafeUser {
  id: string;
  companyId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
}

const SALT_ROUNDS = 12;
// Comparé quand l'email n'existe pas, pour que la réponse prenne le même
// temps qu'un mauvais mot de passe (ne pas révéler qui a un compte).
const DUMMY_HASH = bcrypt.hashSync('checkin-login-dummy', SALT_ROUNDS);

@Injectable()
export class AuthService {
  private readonly loginAttempts = new LoginAttempts();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  // Crée une entreprise + son premier utilisateur (role admin) en une transaction.
  // Fermé par défaut (REGISTRATION_ENABLED, décision #56) : les entreprises se
  // créent depuis la console plateforme en attendant le site d'inscription.
  async register(dto: RegisterDto) {
    if (process.env.REGISTRATION_ENABLED !== 'true') {
      throw new ForbiddenException("L'inscription en ligne n'est pas ouverte");
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('Un compte existe déjà avec cet email');
    }

    const passwordHash = await bcrypt.hash(dto.password, SALT_ROUNDS);

    const { company, user } = await this.prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: { name: dto.companyName },
      });

      const user = await tx.user.create({
        data: {
          companyId: company.id,
          email: dto.email,
          passwordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
          role: 'admin',
          status: 'active',
        },
      });

      return { company, user };
    });

    return this.buildTokenResponse(user);
  }

  async login(dto: LoginDto) {
    // Trop d'échecs récents sur ce compte : refusé avant même bcrypt.
    this.loginAttempts.ensureNotLocked(dto.email);

    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    // Message volontairement identique que l'email n'existe pas ou que le mot
    // de passe soit faux — ne pas révéler laquelle des deux infos est fausse.
    const passwordValid = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !passwordValid) {
      this.loginAttempts.recordFailure(dto.email);
      throw new UnauthorizedException('Email ou mot de passe incorrect');
    }
    this.loginAttempts.recordSuccess(dto.email);

    if (user.status !== 'active') {
      throw new UnauthorizedException('Compte désactivé ou invitation non finalisée');
    }

    return this.buildTokenResponse(user);
  }

  async refresh(refreshToken: string) {
    let payload: UserJwtPayload;
    try {
      payload = this.jwt.verify(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Refresh token invalide ou expiré');
    }

    // On revérifie que l'utilisateur existe toujours et est actif — au cas où
    // il aurait été désactivé depuis l'émission du refresh token.
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('Utilisateur introuvable ou désactivé');
    }
    // Refresh token émis avant un changement de mot de passe : refusé, sinon
    // un appareil volé garderait sa session 30 jours.
    if (issuedBeforeRevocation(payload.iat, user.sessionsRevokedAt)) {
      throw new UnauthorizedException('Session expirée, reconnectez-vous');
    }

    return this.buildTokenResponse(user);
  }

  private buildTokenResponse(user: SafeUser) {
    const payload: JwtPayload = {
      sub: user.id,
      companyId: user.companyId,
      role: user.role,
    };

    const accessToken = this.jwt.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    });

    const refreshToken = this.jwt.sign(payload, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        companyId: user.companyId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        status: user.status,
      },
    };
  }
}
