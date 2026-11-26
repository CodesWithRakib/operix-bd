import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateReportExportSchema,
  type CreateReportExportDto,
  ReportExportsListQuerySchema,
  type ReportExportsListQueryDto,
  ReportKeySchema,
  type ReportKey,
  ReportQuerySchema,
  type ReportQueryDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';
import { ReportExportService } from './report-export.service.js';
import { ReportsQueryService } from './reports-query.service.js';

@ApiTags('Reports & BI')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: false })
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(ReportsQueryService) private readonly reportsQuery: ReportsQueryService,
    @Inject(ReportExportService) private readonly exportService: ReportExportService,
  ) {}

  @Post('exports')
  @HttpCode(HttpStatus.ACCEPTED)
  @Idempotent()
  @RequirePermissions('reports.export')
  @ApiOperation({ summary: 'Trigger async report export via BullMQ (API-123)' })
  async createExport(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateReportExportSchema)) body: CreateReportExportDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.exportService.requestExport({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }

  @Get('exports')
  @RequirePermissions('reports.export')
  @ApiOperation({ summary: 'List requested async report exports (API-124)' })
  async listExports(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ReportExportsListQuerySchema)) query: ReportExportsListQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.exportService.listExports({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      query,
    });
  }

  @Get('exports/:exportId')
  @RequirePermissions('reports.export')
  @ApiOperation({ summary: 'Get export status & 15-min signed R2 URL when READY (API-124)' })
  async getExportById(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('exportId', new ParseUUIDPipe({ version: '4' })) exportId: string,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.exportService.getExportById({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      exportId,
      ipAddress: req.ip ?? null,
    });
  }

  @Get(':reportKey')
  @RequirePermissions('reports.operations.read')
  @ApiOperation({ summary: 'Query timezone-aware analytical KPI report (API-122)' })
  async getOperationalReport(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('reportKey') rawKey: string,
    @Query(new ZodValidationPipe(ReportQuerySchema)) query: ReportQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = ReportKeySchema.safeParse(rawKey);
    if (!parsed.success) {
      throw new DomainException('VALIDATION_ERROR', `Unsupported reportKey: ${rawKey}`);
    }
    const reportKey: ReportKey = parsed.data;
    if (reportKey === 'finance') {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Use GET /reports/finance (requires reports.finance.read).',
      );
    }
    return this.reportsQuery.getReport({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      reportKey,
      query,
    });
  }
}
