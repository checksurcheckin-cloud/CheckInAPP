import { Global, Module } from '@nestjs/common';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { MailService } from './mail.service';

// @Global : UsersController envoie l'invitation sans réimporter le module.
@Global()
@Module({
  controllers: [AccountController],
  providers: [AccountService, MailService],
  exports: [AccountService, MailService],
})
export class AccountModule {}
