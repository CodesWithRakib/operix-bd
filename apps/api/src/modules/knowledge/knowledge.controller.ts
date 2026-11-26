import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  type AcknowledgeArticleDto,
  AcknowledgeArticleSchema,
  type CreateKnowledgeCategoryDto,
  CreateKnowledgeCategorySchema,
  type KnowledgeArticlesQueryDto,
  KnowledgeArticlesQuerySchema,
  type SaveKnowledgeArticleDto,
  SaveKnowledgeArticleSchema,
  type UpdateKnowledgeArticleDto,
  UpdateKnowledgeArticleSchema,
} from '@operix/contracts';
import type { Request } from 'express';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  CurrentUser,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { AcknowledgmentsService } from './acknowledgments.service.js';
import { KnowledgeService } from './knowledge.service.js';

@ApiTags('Knowledge Base & SOPs')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('knowledge')
export class KnowledgeController {
  constructor(
    @Inject(KnowledgeService) private readonly knowledgeService: KnowledgeService,
    @Inject(AcknowledgmentsService) private readonly ackService: AcknowledgmentsService,
  ) {}

  @Get('categories')
  @RequirePermissions('knowledge.articles.read')
  @ApiOperation({ summary: 'List permitted KB & SOP categories (API-137)' })
  async listCategories(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
  ) {
    return this.knowledgeService.listCategories(principal, tenant.tenantId);
  }

  @Post('categories')
  @RequirePermissions('knowledge.articles.manage')
  @ApiOperation({ summary: 'Create KB or SOP category (API-137)' })
  async createCategory(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateKnowledgeCategorySchema)) dto: CreateKnowledgeCategoryDto,
    @Req() req: Request,
  ) {
    return this.knowledgeService.createCategory({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Get('articles')
  @RequirePermissions('knowledge.articles.read')
  @ApiOperation({ summary: 'Full-text & tag search across permitted SOPs and FAQs (API-137)' })
  async listArticles(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(KnowledgeArticlesQuerySchema)) query: KnowledgeArticlesQueryDto,
  ) {
    return this.knowledgeService.listArticles(principal, tenant.tenantId, query);
  }

  @Get('acknowledgments/summary')
  @RequirePermissions('knowledge.articles.manage')
  @ApiOperation({ summary: 'Team SOP acknowledgment completion compliance summary (API-138)' })
  async getAckSummary(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
  ) {
    return this.ackService.getAcknowledgmentSummary({ principal, tenantId: tenant.tenantId });
  }

  @Get('articles/:articleId')
  @RequirePermissions('knowledge.articles.read')
  @ApiOperation({ summary: 'Inspect article detail, sanitized body, and version history (API-137)' })
  async getArticleDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('articleId', ParseUuidPipe) articleId: string,
  ) {
    return this.knowledgeService.getArticleDetail(principal, tenant.tenantId, articleId);
  }

  @Post('articles')
  @RequirePermissions('knowledge.articles.manage')
  @ApiOperation({ summary: 'Create and optionally publish KB article v1 (API-137)' })
  async createArticle(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(SaveKnowledgeArticleSchema)) dto: SaveKnowledgeArticleDto,
    @Req() req: Request,
  ) {
    return this.knowledgeService.createArticle({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Patch('articles/:articleId')
  @RequirePermissions('knowledge.articles.manage')
  @ApiOperation({ summary: 'Publish new version or update SOP metadata (API-137)' })
  async updateArticle(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('articleId', ParseUuidPipe) articleId: string,
    @Body(new ZodValidationPipe(UpdateKnowledgeArticleSchema)) dto: UpdateKnowledgeArticleDto,
    @Req() req: Request,
  ) {
    return this.knowledgeService.updateArticle({
      principal,
      tenantId: tenant.tenantId,
      articleId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('articles/:articleId/retire')
  @RequirePermissions('knowledge.articles.manage')
  @ApiOperation({ summary: 'Retire SOP/article so it is excluded from Inbox search and AI (API-137)' })
  async retireArticle(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('articleId', ParseUuidPipe) articleId: string,
    @Req() req: Request,
  ) {
    return this.knowledgeService.retireArticle({
      principal,
      tenantId: tenant.tenantId,
      articleId,
      ipAddress: req.ip || null,
    });
  }

  @Post('articles/:articleId/acknowledge')
  @RequirePermissions('knowledge.articles.read')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Record append-only employee acknowledgment of current SOP version (API-138)' })
  async acknowledgeArticle(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('articleId', ParseUuidPipe) articleId: string,
    @Body(new ZodValidationPipe(AcknowledgeArticleSchema)) dto: AcknowledgeArticleDto,
    @Req() req: Request,
  ) {
    return this.ackService.acknowledgeArticle({
      principal,
      tenantId: tenant.tenantId,
      articleId,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
