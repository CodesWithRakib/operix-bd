import { Module } from '@nestjs/common';
import { KpiDefinitionsService } from './kpi-definitions.service.js';
import { ReportExportService } from './report-export.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsFinanceController } from './reports-finance.controller.js';
import { ReportsQueryService } from './reports-query.service.js';

@Module({
  controllers: [ReportsFinanceController, ReportsController],
  providers: [KpiDefinitionsService, ReportsQueryService, ReportExportService],
  exports: [KpiDefinitionsService, ReportsQueryService, ReportExportService],
})
export class ReportsModule {}
