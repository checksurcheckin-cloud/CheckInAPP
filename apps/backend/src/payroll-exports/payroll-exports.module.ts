import { Module } from '@nestjs/common';
import { PayrollExportsController } from './payroll-exports.controller';
import { PayrollExportsService } from './payroll-exports.service';

@Module({
  controllers: [PayrollExportsController],
  providers: [PayrollExportsService],
})
export class PayrollExportsModule {}
