import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PlatformController } from './platform.controller';
import { PlatformAuthGuard } from './platform-auth.guard';
import { PlatformAuthService } from './platform-auth.service';
import { PlatformService } from './platform.service';
import { PlatformCompaniesService } from './platform-companies.service';
import { UsersModule } from '../users/users.module';

// JwtModule sans secret par défaut : chaque signature/vérification passe
// explicitement JWT_PLATFORM_SECRET (platformSecret()), jamais celui des
// entreprises. UsersModule : création du premier admin d'une nouvelle
// entreprise (AccountService vient du module global AccountModule).
@Module({
  imports: [JwtModule.register({}), UsersModule],
  controllers: [PlatformController],
  providers: [PlatformAuthService, PlatformService, PlatformCompaniesService, PlatformAuthGuard],
})
export class PlatformModule {}
