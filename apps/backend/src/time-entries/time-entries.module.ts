import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { TimeEntriesController } from './time-entries.controller';
import { TimeEntriesService } from './time-entries.service';
import { TimeEntryCorrectionsService } from './time-entry-corrections.service';

@Module({
  imports: [UsersModule],
  controllers: [TimeEntriesController],
  providers: [TimeEntriesService, TimeEntryCorrectionsService],
  exports: [TimeEntriesService],
})
export class TimeEntriesModule {}
