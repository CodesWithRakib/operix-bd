import { Inject, Injectable } from '@nestjs/common';
import {
  extractMarkdownSnippet,
  isKnowledgeArticleOverdue,
  sanitizeKnowledgeMarkdown,
  type CreateKnowledgeCategoryDto,
  type KnowledgeArticleDetailDto,
  type KnowledgeArticleDto,
  type KnowledgeArticleStatus,
  type KnowledgeArticlesQueryDto,
  type KnowledgeCategoryDto,
  type KnowledgeVisibility,
  type SaveKnowledgeArticleDto,
  type UpdateKnowledgeArticleDto,
} from '@operix/contracts';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  knowledgeArticles,
  knowledgeCategories,
  knowledgeVersions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { AcknowledgmentsService } from './acknowledgments.service.js';
import {
  buildArticleSearchConditions,
  buildKnowledgeSearchFilterSpec,
  KnowledgeSearchService,
} from './knowledge-search.service.js';

@Injectable()
export class KnowledgeService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(KnowledgeSearchService) private readonly searchService: KnowledgeSearchService,
    @Inject(AcknowledgmentsService) private readonly ackService: AcknowledgmentsService,
  ) {}

  async listCategories(
    principal: AuthenticatedPrincipal,
    tenantId: string,
  ): Promise<KnowledgeCategoryDto[]> {
    const tenantCats = await this.tenantDb.withTenant(tenantId, async (tx) =>
      tx
        .select()
        .from(knowledgeCategories)
        .where(
          and(
            eq(knowledgeCategories.tenantId, tenantId),
            eq(knowledgeCategories.visibility, 'TENANT_SHARED'),
          ),
        )
        .orderBy(asc(knowledgeCategories.sortOrder), asc(knowledgeCategories.name)),
    );

    const internalCats = principal.isPlatformStaff
      ? await this.tenantDb.withPlatformScope(async (tx) =>
          tx
            .select()
            .from(knowledgeCategories)
            .where(
              and(
                isNull(knowledgeCategories.tenantId),
                eq(knowledgeCategories.visibility, 'INTERNAL_ONLY'),
              ),
            )
            .orderBy(asc(knowledgeCategories.sortOrder), asc(knowledgeCategories.name)),
        )
      : [];

    return [...internalCats, ...tenantCats].map((c) => ({
      id: c.id,
      tenantId: c.tenantId,
      name: c.name,
      visibility: c.visibility as KnowledgeVisibility,
      sortOrder: c.sortOrder,
      createdAt: c.createdAt.toISOString(),
    }));
  }

  async createCategory(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateKnowledgeCategoryDto;
    ipAddress: string | null;
  }): Promise<KnowledgeCategoryDto> {
    if (input.dto.visibility === 'INTERNAL_ONLY' && !input.principal.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Only platform staff can create INTERNAL_ONLY knowledge categories.',
      );
    }

    const row =
      input.dto.visibility === 'INTERNAL_ONLY'
        ? await this.tenantDb.withPlatformScope(async (tx) => {
            const [created] = await tx
              .insert(knowledgeCategories)
              .values({
                tenantId: null,
                name: input.dto.name,
                visibility: 'INTERNAL_ONLY',
                sortOrder: input.dto.sortOrder,
              })
              .returning();
            if (!created) throw new Error('Failed creating internal knowledge category');
            await this.auditService.record(tx, {
              tenantId: null,
              actorUserId: input.principal.userId,
              actorType: 'USER',
              action: 'knowledge.category_created',
              entityType: 'knowledge_category',
              entityId: created.id,
              afterData: { name: created.name, visibility: created.visibility },
              ipAddress: input.ipAddress,
            });
            return created;
          })
        : await this.tenantDb.withTenant(input.tenantId, async (tx) => {
            const [created] = await tx
              .insert(knowledgeCategories)
              .values({
                tenantId: input.tenantId,
                name: input.dto.name,
                visibility: 'TENANT_SHARED',
                sortOrder: input.dto.sortOrder,
              })
              .returning();
            if (!created) throw new Error('Failed creating shared knowledge category');
            await this.auditService.record(tx, {
              tenantId: input.tenantId,
              actorUserId: input.principal.userId,
              actorType: 'USER',
              action: 'knowledge.category_created',
              entityType: 'knowledge_category',
              entityId: created.id,
              afterData: { name: created.name, visibility: created.visibility },
              ipAddress: input.ipAddress,
            });
            return created;
          });

    return {
      id: row.id,
      tenantId: row.tenantId,
      name: row.name,
      visibility: row.visibility as KnowledgeVisibility,
      sortOrder: row.sortOrder,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listArticles(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: KnowledgeArticlesQueryDto,
  ): Promise<PaginatedResult<KnowledgeArticleDto>> {
    if (!principal.isPlatformStaff && query.visibility === 'INTERNAL_ONLY') {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Client members cannot access INTERNAL_ONLY SOP articles.',
      );
    }

    const spec = buildKnowledgeSearchFilterSpec({
      isPlatformStaff: principal.isPlatformStaff,
      canManageKnowledge: this.searchService.hasManageKnowledge(principal),
      visibility: query.visibility,
      status: query.status,
      includeRetired: query.includeRetired,
      search: query.search,
    });

    const commonConds = buildArticleSearchConditions({
      search: query.search,
      categoryId: query.categoryId,
      status: spec.requestedStatus,
      excludeRetired: spec.excludeRetired,
      overdueOnly: query.overdueOnly,
    });

    const employeeId = principal.isPlatformStaff
      ? await this.ackService.findEmployeeIdByUserId(principal.userId)
      : null;
    const ackedVersionSet = await this.ackService.getAcknowledgedVersionSet(employeeId);

    const tenantRows =
      query.visibility === 'INTERNAL_ONLY'
        ? []
        : await this.tenantDb.withTenant(tenantId, async (tx) =>
            tx
              .select({
                article: knowledgeArticles,
                categoryName: knowledgeCategories.name,
                version: knowledgeVersions,
              })
              .from(knowledgeArticles)
              .innerJoin(
                knowledgeCategories,
                eq(knowledgeCategories.id, knowledgeArticles.categoryId),
              )
              .innerJoin(
                knowledgeVersions,
                eq(knowledgeVersions.id, knowledgeArticles.currentVersionId),
              )
              .where(
                and(
                  ...commonConds,
                  eq(knowledgeArticles.tenantId, tenantId),
                  principal.isPlatformStaff
                    ? sql`true`
                    : eq(knowledgeArticles.visibility, 'TENANT_SHARED'),
                ),
              )
              .orderBy(desc(knowledgeArticles.updatedAt)),
          );

    const internalRows = spec.allowInternalScope
      ? await this.tenantDb.withPlatformScope(async (tx) =>
          tx
            .select({
              article: knowledgeArticles,
              categoryName: knowledgeCategories.name,
              version: knowledgeVersions,
            })
            .from(knowledgeArticles)
            .innerJoin(
              knowledgeCategories,
              eq(knowledgeCategories.id, knowledgeArticles.categoryId),
            )
            .innerJoin(
              knowledgeVersions,
              eq(knowledgeVersions.id, knowledgeArticles.currentVersionId),
            )
            .where(
              and(
                ...commonConds,
                isNull(knowledgeArticles.tenantId),
                eq(knowledgeArticles.visibility, 'INTERNAL_ONLY'),
              ),
            )
            .orderBy(desc(knowledgeArticles.updatedAt)),
        )
      : [];

    const sortDir = query.sortOrder === 'asc' ? 1 : -1;
    const sortBy = query.sortBy ?? 'updatedAt';
    const combined = [...internalRows, ...tenantRows]
      .sort((a, b) => {
        switch (sortBy) {
          case 'title':
            return sortDir * a.article.title.localeCompare(b.article.title);
          case 'categoryName':
            return sortDir * a.categoryName.localeCompare(b.categoryName);
          case 'visibility':
            return sortDir * a.article.visibility.localeCompare(b.article.visibility);
          case 'status':
            return sortDir * a.article.status.localeCompare(b.article.status);
          case 'createdAt':
            return sortDir * (a.article.createdAt.getTime() - b.article.createdAt.getTime());
          case 'updatedAt':
          default:
            return sortDir * (a.article.updatedAt.getTime() - b.article.updatedAt.getTime());
        }
      })
      .map((row) => this.toArticleDto(row, ackedVersionSet));

    const total = combined.length;
    const offset = (query.page - 1) * query.limit;
    const items = combined.slice(offset, offset + query.limit);

    return new PaginatedResult(items, {
      type: 'offset',
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  }

  async getArticleDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    articleId: string,
  ): Promise<KnowledgeArticleDetailDto> {
    const found = await this.loadArticleWithAccessCheck(principal, tenantId, articleId);

    const versions =
      found.article.tenantId === null
        ? await this.tenantDb.withPlatformScope(async (tx) =>
            tx
              .select()
              .from(knowledgeVersions)
              .where(eq(knowledgeVersions.articleId, articleId))
              .orderBy(desc(knowledgeVersions.version)),
          )
        : await this.tenantDb.withTenant(found.article.tenantId, async (tx) =>
            tx
              .select()
              .from(knowledgeVersions)
              .where(eq(knowledgeVersions.articleId, articleId))
              .orderBy(desc(knowledgeVersions.version)),
          );

    const employeeId = principal.isPlatformStaff
      ? await this.ackService.findEmployeeIdByUserId(principal.userId)
      : null;
    const ackedSet = await this.ackService.getAcknowledgedVersionSet(employeeId);

    const currentVersionId = found.article.currentVersionId;
    const ackCounts = currentVersionId
      ? await this.ackService.getVersionAckCount([currentVersionId])
      : new Map<string, number>();
    const totalActiveEmployees = principal.isPlatformStaff
      ? await this.ackService.getTotalActiveEmployees()
      : 0;

    return {
      ...this.toArticleDto(found, ackedSet),
      versions: versions.map((v) => ({
        id: v.id,
        articleId: v.articleId,
        version: v.version,
        bodyMarkdown: sanitizeKnowledgeMarkdown(v.bodyMarkdown),
        tags: v.tags,
        publishedBy: v.publishedBy,
        createdAt: v.createdAt.toISOString(),
      })),
      acknowledgmentStats: {
        acknowledgedCount: currentVersionId ? (ackCounts.get(currentVersionId) ?? 0) : 0,
        totalActiveEmployees,
      },
    };
  }

  async createArticle(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: SaveKnowledgeArticleDto;
    ipAddress: string | null;
  }): Promise<KnowledgeArticleDetailDto> {
    if (input.dto.visibility === 'INTERNAL_ONLY' && !input.principal.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Client members cannot author INTERNAL_ONLY articles.',
      );
    }

    const cleanBody = sanitizeKnowledgeMarkdown(input.dto.bodyMarkdown);
    const scopeTenantId = input.dto.visibility === 'INTERNAL_ONLY' ? null : input.tenantId;

    const executeInScope = async (
      fn: (tx: Parameters<Parameters<TenantDbService['withPlatformScope']>[0]>[0]) => Promise<string>,
    ) =>
      scopeTenantId === null
        ? this.tenantDb.withPlatformScope(fn)
        : this.tenantDb.withTenant(scopeTenantId, fn);

    const createdArticleId = await executeInScope(async (tx) => {
      const [category] = await tx
        .select({
          id: knowledgeCategories.id,
          visibility: knowledgeCategories.visibility,
          tenantId: knowledgeCategories.tenantId,
        })
        .from(knowledgeCategories)
        .where(eq(knowledgeCategories.id, input.dto.categoryId))
        .limit(1);

      if (!category) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Knowledge category not found.');
      }
      if (category.visibility !== input.dto.visibility) {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Category visibility (${category.visibility}) must match article visibility (${input.dto.visibility}).`,
        );
      }

      const [article] = await tx
        .insert(knowledgeArticles)
        .values({
          tenantId: scopeTenantId,
          categoryId: category.id,
          title: input.dto.title,
          visibility: input.dto.visibility,
          status: input.dto.status,
          requiresAcknowledgment:
            input.dto.visibility === 'INTERNAL_ONLY' ? input.dto.requiresAcknowledgment : false,
          reviewDueAt: input.dto.reviewDueAt ?? null,
          createdBy: input.principal.userId,
        })
        .returning({ id: knowledgeArticles.id });
      if (!article) throw new Error('Failed creating knowledge article');

      const searchText = `${input.dto.title} ${input.dto.tags.join(' ')} ${cleanBody}`;
      const [version] = await tx
        .insert(knowledgeVersions)
        .values({
          tenantId: scopeTenantId,
          articleId: article.id,
          version: 1,
          bodyMarkdown: cleanBody,
          tags: input.dto.tags,
          searchVector: sql`to_tsvector('simple', ${searchText})`,
          publishedBy: input.principal.userId,
        })
        .returning({ id: knowledgeVersions.id });
      if (!version) throw new Error('Failed creating initial knowledge version');

      await tx
        .update(knowledgeArticles)
        .set({ currentVersionId: version.id })
        .where(eq(knowledgeArticles.id, article.id));

      await this.auditService.record(tx, {
        tenantId: scopeTenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'knowledge.article_saved',
        entityType: 'knowledge_article',
        entityId: article.id,
        afterData: {
          version: 1,
          visibility: input.dto.visibility,
          status: input.dto.status,
        },
        ipAddress: input.ipAddress,
      });

      if (input.dto.status === 'PUBLISHED' && input.dto.requiresAcknowledgment) {
        const outboxId = await this.outboxService.writeInTx(tx, {
          tenantId: scopeTenantId,
          aggregateType: 'knowledge_article',
          aggregateId: article.id,
          eventName: 'knowledge.acknowledgment_required',
          payload: {
            articleId: article.id,
            versionId: version.id,
            title: input.dto.title,
          },
        });
        await this.outboxService.notifyRelayBestEffort(outboxId);
      }

      return article.id;
    });

    return this.getArticleDetail(input.principal, input.tenantId, createdArticleId);
  }

  async updateArticle(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    articleId: string;
    dto: UpdateKnowledgeArticleDto;
    ipAddress: string | null;
  }): Promise<KnowledgeArticleDetailDto> {
    const existing = await this.loadArticleWithAccessCheck(
      input.principal,
      input.tenantId,
      input.articleId,
    );

    if (existing.article.visibility === 'INTERNAL_ONLY' && !input.principal.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Client members cannot edit INTERNAL_ONLY articles.',
      );
    }

    const scopeTenantId = existing.article.tenantId;
    const executeInScope = async (
      fn: (tx: Parameters<Parameters<TenantDbService['withPlatformScope']>[0]>[0]) => Promise<void>,
    ) =>
      scopeTenantId === null
        ? this.tenantDb.withPlatformScope(fn)
        : this.tenantDb.withTenant(scopeTenantId, fn);

    await executeInScope(async (tx) => {
      const nextTitle = input.dto.title ?? existing.article.title;
      const nextBody = input.dto.bodyMarkdown
        ? sanitizeKnowledgeMarkdown(input.dto.bodyMarkdown)
        : existing.version.bodyMarkdown;
      const nextTags = input.dto.tags ?? existing.version.tags;
      const nextStatus = input.dto.status ?? (existing.article.status as KnowledgeArticleStatus);
      const nextRequiresAck =
        input.dto.requiresAcknowledgment ?? existing.article.requiresAcknowledgment;
      const nextReviewDueAt =
        input.dto.reviewDueAt !== undefined ? input.dto.reviewDueAt : existing.article.reviewDueAt;

      const contentChanged =
        input.dto.bodyMarkdown !== undefined ||
        input.dto.tags !== undefined ||
        input.dto.title !== undefined ||
        (existing.article.status === 'RETIRED' && nextStatus === 'PUBLISHED');

      let currentVersionId = existing.article.currentVersionId;
      let newVersionNum = existing.version.version;

      if (contentChanged) {
        const [latest] = await tx
          .select({ version: knowledgeVersions.version })
          .from(knowledgeVersions)
          .where(eq(knowledgeVersions.articleId, existing.article.id))
          .orderBy(desc(knowledgeVersions.version))
          .limit(1);

        newVersionNum = (latest?.version ?? 0) + 1;
        const searchText = `${nextTitle} ${nextTags.join(' ')} ${nextBody}`;
        const [createdVer] = await tx
          .insert(knowledgeVersions)
          .values({
            tenantId: scopeTenantId,
            articleId: existing.article.id,
            version: newVersionNum,
            bodyMarkdown: nextBody,
            tags: nextTags,
            searchVector: sql`to_tsvector('simple', ${searchText})`,
            publishedBy: input.principal.userId,
          })
          .returning({ id: knowledgeVersions.id });
        if (!createdVer) throw new Error('Failed creating new knowledge version');
        currentVersionId = createdVer.id;
      }

      await tx
        .update(knowledgeArticles)
        .set({
          categoryId: input.dto.categoryId ?? existing.article.categoryId,
          title: nextTitle,
          status: nextStatus,
          currentVersionId,
          requiresAcknowledgment: nextRequiresAck,
          reviewDueAt: nextReviewDueAt,
          updatedAt: new Date(),
        })
        .where(eq(knowledgeArticles.id, existing.article.id));

      await this.auditService.record(tx, {
        tenantId: scopeTenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: nextStatus === 'RETIRED' ? 'knowledge.article_retired' : 'knowledge.article_saved',
        entityType: 'knowledge_article',
        entityId: existing.article.id,
        beforeData: {
          status: existing.article.status,
          version: existing.version.version,
        },
        afterData: {
          status: nextStatus,
          version: newVersionNum,
        },
        ipAddress: input.ipAddress,
      });

      if (nextStatus === 'PUBLISHED' && nextRequiresAck && currentVersionId) {
        const outboxId = await this.outboxService.writeInTx(tx, {
          tenantId: scopeTenantId,
          aggregateType: 'knowledge_article',
          aggregateId: existing.article.id,
          eventName: 'knowledge.acknowledgment_required',
          payload: {
            articleId: existing.article.id,
            versionId: currentVersionId,
            version: newVersionNum,
          },
        });
        await this.outboxService.notifyRelayBestEffort(outboxId);
      }
    });

    return this.getArticleDetail(input.principal, input.tenantId, input.articleId);
  }

  async retireArticle(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    articleId: string;
    ipAddress: string | null;
  }): Promise<KnowledgeArticleDetailDto> {
    return this.updateArticle({
      principal: input.principal,
      tenantId: input.tenantId,
      articleId: input.articleId,
      dto: { status: 'RETIRED' },
      ipAddress: input.ipAddress,
    });
  }

  private async loadArticleWithAccessCheck(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    articleId: string,
  ) {
    const row = await this.tenantDb.withSystemBypass(async (tx) => {
      const [found] = await tx
        .select({
          article: knowledgeArticles,
          categoryName: knowledgeCategories.name,
          version: knowledgeVersions,
        })
        .from(knowledgeArticles)
        .innerJoin(knowledgeCategories, eq(knowledgeCategories.id, knowledgeArticles.categoryId))
        .innerJoin(knowledgeVersions, eq(knowledgeVersions.id, knowledgeArticles.currentVersionId))
        .where(and(eq(knowledgeArticles.id, articleId), isNull(knowledgeArticles.deletedAt)))
        .limit(1);
      return found ?? null;
    });

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Knowledge article not found.');
    }

    if (row.article.visibility === 'INTERNAL_ONLY' && !principal.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'INTERNAL_ONLY articles are restricted to Operix platform staff.',
      );
    }

    if (row.article.tenantId !== null && row.article.tenantId !== tenantId) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Article belongs to another tenant.');
    }

    return row;
  }

  private toArticleDto(
    row: {
      article: typeof knowledgeArticles.$inferSelect;
      categoryName: string;
      version: typeof knowledgeVersions.$inferSelect;
    },
    ackedVersionSet: Set<string>,
  ): KnowledgeArticleDto {
    const cleanBody = sanitizeKnowledgeMarkdown(row.version.bodyMarkdown);
    const status = row.article.status as KnowledgeArticleStatus;
    const reviewDueAt = row.article.reviewDueAt ? String(row.article.reviewDueAt) : null;
    return {
      id: row.article.id,
      tenantId: row.article.tenantId,
      categoryId: row.article.categoryId,
      categoryName: row.categoryName,
      title: row.article.title,
      visibility: row.article.visibility as KnowledgeVisibility,
      status,
      currentVersionId: row.article.currentVersionId,
      currentVersion: row.version.version,
      bodyMarkdown: cleanBody,
      snippet: extractMarkdownSnippet(cleanBody, 220),
      tags: row.version.tags,
      requiresAcknowledgment: row.article.requiresAcknowledgment,
      userAcknowledgedCurrentVersion: row.article.currentVersionId
        ? ackedVersionSet.has(row.article.currentVersionId)
        : false,
      reviewDueAt,
      isReviewOverdue: isKnowledgeArticleOverdue(reviewDueAt, status),
      createdBy: row.article.createdBy,
      createdAt: row.article.createdAt.toISOString(),
      updatedAt: row.article.updatedAt.toISOString(),
    };
  }
}
