import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReportQuerySchema, type ReportQueryDto } from '@operix/contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';
import { ReportsQueryService } from './reports-query.service.js';

/**
 * Isolated finance analytics controller requiring PERM-079 (reports.finance.read) so NestJS route
 * matching hits GET /reports/finance before GET /reports/:reportKey.
 */
@ApiTags('Reports & BI')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: false })
@Controller('reports')
export class ReportsFinanceController {
  constructor(
    @Inject(ReportsQueryService) private readonly reportsQuery: ReportsQueryService,
  ) {}

  @Get('finance')
  @RequirePermissions('reports.finance.read')
  @ApiOperation({ summary: 'Query Operix internal SaaS MRR & client contribution report (API-122)' })
  async getFinanceReport(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ReportQuerySchema)) query: ReportQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.reportsQuery.getReport({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      reportKey: 'finance',
      query,
    });
  }
}
