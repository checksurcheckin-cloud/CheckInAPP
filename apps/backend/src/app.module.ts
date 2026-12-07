import { AccountModule } from './account/account.module';
import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { CompaniesModule } from './companies/companies.module';
import { SitesModule } from './sites/sites.module';
import { UsersModule } from './users/users.module';
import { SiteDevicesModule } from './site-devices/site-devices.module';
import { TimeEntriesModule } from './time-entries/time-entries.module';
import { ShiftsModule } from './shifts/shifts.module';
import { AvailabilitiesModule } from './availabilities/availabilities.module';
import { GeocodingModule } from './geocoding/geocoding.module';
import { SiteScopeModule } from './site-scope/site-scope.module';
import { RealtimeModule } from './realtime/realtime.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ComplianceModule } from './compliance/compliance.module';
import { StaffingNeedsModule } from './staffing-needs/staffing-needs.module';
import { PlatformModule } from './platform/platform.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { AbsencesModule } from './absences/absences.module';
import { PayCodesModule } from './pay-codes/pay-codes.module';
import { WorkEntriesModule } from './work-entries/work-entries.module';
import { PayPeriodsModule } from './pay-periods/pay-periods.module';
import { PayrollExportsModule } from './payroll-exports/payroll-exports.module';

@Module({
  imports: [
    PrismaModule,
    RealtimeModule,
    SiteScopeModule,
    AuthModule,
    AccountModule,
    CompaniesModule,
    SitesModule,
    UsersModule,
    SiteDevicesModule,
    TimeEntriesModule,
    ShiftsModule,
    AvailabilitiesModule,
    GeocodingModule,
    NotificationsModule,
    ComplianceModule,
    StaffingNeedsModule,
    PlatformModule,
    DashboardModule,
    AbsencesModule,
    PayCodesModule,
    WorkEntriesModule,
    PayPeriodsModule,
    PayrollExportsModule,
  ],
})
export class AppModule {}
