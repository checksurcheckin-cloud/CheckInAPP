import { Module } from '@nestjs/common';
import { PayCodesController } from './pay-codes.controller';
import { PayCodesService } from './pay-codes.service';
import { PayCodeSuggester } from './pay-code-suggester';

@Module({
  controllers: [PayCodesController],
  providers: [PayCodesService, PayCodeSuggester],
})
export class PayCodesModule {}
