import { Module } from '@nestjs/common';
import { WorkEntriesModule } from '../work-entries/work-entries.module';
import { PayPeriodsController } from './pay-periods.controller';
import { PayPeriodsService } from './pay-periods.service';

@Module({
  imports: [WorkEntriesModule],
  controllers: [PayPeriodsController],
  providers: [PayPeriodsService],
})
export class PayPeriodsModule {}
