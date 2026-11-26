import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AcknowledgeQaReviewSchema,
  type AcknowledgeQaReviewDto,
  CreateQaTemplateSchema,
  type CreateQaTemplateDto,
  PublishChecklistVersionSchema,
  type PublishChecklistVersionDto,
  QaReviewsQuerySchema,
  type QaReviewsQueryDto,
  QaTemplatesQuerySchema,
  type QaTemplatesQueryDto,
  RunQaSamplingSchema,
  type RunQaSamplingDto,
  SubmitQaReviewSchema,
  type SubmitQaReviewDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { QaService } from './qa.service.js';

function requireTenantId(req: AuthenticatedRequest): string {
  const tenantId = req.tenantContext?.tenantId;
  if (!tenantId) {
    throw new DomainException(
      'TENANT_SCOPE_VIOLATION',
      'Active client workspace header (X-Tenant-Id) is required.',
    );
  }
  return tenantId;
}

@ApiTags('Quality Assurance')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('qa')
export class QaController {
  constructor(@Inject(QaService) private readonly qaService: QaService) {}

  @Get('templates')
  @AllowPlatformOnly()
  @RequirePermissions('qa.reviews.read')
  @ApiOperation({ summary: 'List QA templates & immutable published checklists (API-118)' })
  async listTemplates(
    @Req() req: AuthenticatedRequest,
    @Query(new ZodValidationPipe(QaTemplatesQuerySchema)) query: QaTemplatesQueryDto,
  ) {
    return this.qaService.listTemplates(req.tenantContext?.tenantId ?? null, query);
  }

  @Post('templates')
  @AllowPlatformOnly()
  @RequirePermissions('qa.templates.manage')
  @ApiOperation({ summary: 'Create QA template + checklist v1 (sum(maxScore) = 100) (API-118)' })
  async createTemplate(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateQaTemplateSchema)) body: CreateQaTemplateDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.qaService.createTemplate({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }

  @Post('templates/:templateId/versions')
  @AllowPlatformOnly()
  @RequirePermissions('qa.templates.manage')
  @ApiOperation({ summary: 'Publish next immutable checklist version (API-118)' })
  async publishChecklistVersion(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('templateId') templateId: string,
    @Body(new ZodValidationPipe(PublishChecklistVersionSchema)) body: PublishChecklistVersionDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.qaService.publishNewChecklistVersion({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      templateId,
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }

  @Get('samples')
  @AllowPlatformOnly()
  @RequirePermissions('qa.reviews.read')
  @ApiOperation({ summary: 'List eligible conversation/order/COD targets awaiting QA review' })
  async listSampleCandidates(
    @Req() req: AuthenticatedRequest,
    @Query(new ZodValidationPipe(RunQaSamplingSchema)) query: RunQaSamplingDto,
  ) {
    return this.qaService.listSampleCandidates(requireTenantId(req), query);
  }

  @Get('reviews')
  @RequirePermissions('qa.reviews.read')
  @ApiOperation({ summary: 'List QA reviews within tenant & role scope (API-119)' })
  async listReviews(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(QaReviewsQuerySchema)) query: QaReviewsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.qaService.listReviews(principal, requireTenantId(req), query);
  }

  @Get('reviews/:reviewId')
  @RequirePermissions('qa.reviews.read')
  @ApiOperation({ summary: 'Inspect split-screen QA review with read-only source snapshot (API-119)' })
  async getReviewDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('reviewId') reviewId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.qaService.getReviewDetail(principal, requireTenantId(req), reviewId);
  }

  @Post('reviews')
  @AllowPlatformOnly()
  @RequirePermissions('qa.reviews.create')
  @Idempotent()
  @ApiOperation({
    summary: 'Submit QA review against pinned checklist version; optionally creates coaching rework task (API-119)',
  })
  async submitReview(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(SubmitQaReviewSchema)) body: SubmitQaReviewDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.qaService.submitReview({
      principal,
      tenantId: requireTenantId(req),
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }

  @Post('reviews/:reviewId/acknowledge')
  @AllowPlatformOnly()
  @RequirePermissions('qa.reviews.read')
  @ApiOperation({ summary: 'Acknowledge QA review (restricted to reviewed employee) (API-120)' })
  async acknowledgeReview(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(AcknowledgeQaReviewSchema)) body: AcknowledgeQaReviewDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.qaService.acknowledgeReview({
      principal,
      tenantId: requireTenantId(req),
      reviewId,
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }

  @Get('reports')
  @RequirePermissions('qa.reviews.read')
  @ApiOperation({ summary: 'Get tenant QA score distribution & SLA compliance summary (UI-043)' })
  async getReports(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.qaService.getQualitySlaReport(principal, requireTenantId(req));
  }
}
