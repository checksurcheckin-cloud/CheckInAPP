import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TimeEntriesController } from './time-entries.controller';
import { TimeEntriesService } from './time-entries.service';
import { TimeEntryCorrectionsService } from './time-entry-corrections.service';

@Module({
  imports: [UsersModule, NotificationsModule],
  controllers: [TimeEntriesController],
  providers: [TimeEntriesService, TimeEntryCorrectionsService],
  exports: [TimeEntriesService],
})
export class TimeEntriesModule {}
