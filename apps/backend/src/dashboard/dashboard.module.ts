import { Module } from '@nestjs/common';
import { TimeEntriesModule } from '../time-entries/time-entries.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { StaffingNeedsModule } from '../staffing-needs/staffing-needs.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [TimeEntriesModule, ComplianceModule, StaffingNeedsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
