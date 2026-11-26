import { Inject, Injectable } from '@nestjs/common';
import {
  extractMarkdownSnippet,
  type AiSourceSnippetDto,
  type KnowledgeArticleStatus,
  type KnowledgeVisibility,
} from '@operix/contracts';
import { and, desc, eq, ilike, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  knowledgeArticles,
  knowledgeCategories,
  knowledgeVersions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

export interface KnowledgeSearchFilterSpec {
  allowInternalScope: boolean;
  allowedVisibility: readonly KnowledgeVisibility[];
  excludeRetired: boolean;
  requestedStatus?: KnowledgeArticleStatus;
  searchTerms: string[];
}

/**
 * Pure deterministic visibility + retired filter builder (TEST-097).
 * Ensures client roles never access INTERNAL_ONLY articles and RETIRED SOPs are excluded from active search/AI.
 */
export function buildKnowledgeSearchFilterSpec(input: {
  isPlatformStaff: boolean;
  canManageKnowledge: boolean;
  visibility?: KnowledgeVisibility;
  status?: KnowledgeArticleStatus;
  includeRetired?: boolean;
  search?: string;
}): KnowledgeSearchFilterSpec {
  const allowInternalScope = input.isPlatformStaff && input.visibility !== 'TENANT_SHARED';
  const allowedVisibility: KnowledgeVisibility[] = !input.isPlatformStaff
    ? ['TENANT_SHARED']
    : input.visibility
      ? [input.visibility]
      : ['INTERNAL_ONLY', 'TENANT_SHARED'];

  const canSeeRetired =
    input.isPlatformStaff && Boolean(input.includeRetired) && input.canManageKnowledge;
  const excludeRetired = !canSeeRetired && !(input.isPlatformStaff && input.status === 'RETIRED');

  const searchTerms = (input.search ?? '')
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 6);

  return {
    allowInternalScope,
    allowedVisibility,
    excludeRetired,
    requestedStatus: !input.isPlatformStaff && input.status === 'RETIRED' ? undefined : input.status,
    searchTerms,
  };
}

export function buildArticleSearchConditions(input: {
  search?: string;
  categoryId?: string;
  status?: KnowledgeArticleStatus;
  excludeRetired: boolean;
  overdueOnly?: boolean;
}): SQL[] {
  const conds: SQL[] = [isNull(knowledgeArticles.deletedAt)];

  if (input.categoryId) {
    conds.push(eq(knowledgeArticles.categoryId, input.categoryId));
  }
  if (input.status) {
    conds.push(eq(knowledgeArticles.status, input.status));
  } else if (input.excludeRetired) {
    conds.push(ne(knowledgeArticles.status, 'RETIRED'));
  }

  if (input.overdueOnly) {
    conds.push(
      and(
        eq(knowledgeArticles.status, 'PUBLISHED'),
        sql`${knowledgeArticles.reviewDueAt} IS NOT NULL AND ${knowledgeArticles.reviewDueAt} < CURRENT_DATE`,
      )!,
    );
  }

  const q = input.search?.trim();
  if (q) {
    const likePattern = `%${q}%`;
    conds.push(
      or(
        sql`${knowledgeVersions.searchVector} @@ plainto_tsquery('simple', ${q})`,
        ilike(knowledgeArticles.title, likePattern),
        ilike(knowledgeVersions.bodyMarkdown, likePattern),
        sql`${knowledgeVersions.tags}::text ILIKE ${likePattern}`,
      )!,
    );
  }

  return conds;
}

@Injectable()
export class KnowledgeSearchService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  /**
   * Retrieves up to `limit` strictly PUBLISHED, TENANT_SHARED knowledge snippets
   * for AI RAG grounding. INTERNAL_ONLY and RETIRED articles are excluded at SQL level.
   */
  async findPublishedSharedSnippets(
    tenantId: string,
    queryText: string,
    limit = 3,
  ): Promise<AiSourceSnippetDto[]> {
    const cleaned = queryText.trim();
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const baseConds: SQL[] = [
        eq(knowledgeArticles.tenantId, tenantId),
        eq(knowledgeArticles.visibility, 'TENANT_SHARED'),
        eq(knowledgeArticles.status, 'PUBLISHED'),
        isNull(knowledgeArticles.deletedAt),
      ];

      if (cleaned) {
        const words = cleaned
          .split(/\s+/)
          .map((w) => w.replace(/[^a-zA-Z0-9\u0980-\u09FF_-]/g, ''))
          .filter((w) => w.length >= 3)
          .slice(0, 6);

        if (words.length > 0) {
          const tsQueryStr = words.join(' | ');
          const rankedRows = await tx
            .select({
              articleId: knowledgeArticles.id,
              title: knowledgeArticles.title,
              bodyMarkdown: knowledgeVersions.bodyMarkdown,
            })
            .from(knowledgeArticles)
            .innerJoin(
              knowledgeVersions,
              eq(knowledgeVersions.id, knowledgeArticles.currentVersionId),
            )
            .innerJoin(
              knowledgeCategories,
              eq(knowledgeCategories.id, knowledgeArticles.categoryId),
            )
            .where(
              and(
                ...baseConds,
                or(
                  sql`${knowledgeVersions.searchVector} @@ to_tsquery('simple', ${tsQueryStr})`,
                  ilike(knowledgeArticles.title, `%${words[0]}%`),
                ),
              ),
            )
            .orderBy(
              desc(sql`ts_rank(${knowledgeVersions.searchVector}, to_tsquery('simple', ${tsQueryStr}))`),
              desc(knowledgeArticles.updatedAt),
            )
            .limit(limit);

          if (rankedRows.length > 0) {
            return rankedRows.map((row) => ({
              articleId: row.articleId,
              title: row.title,
              snippet: extractMarkdownSnippet(row.bodyMarkdown, 240),
            }));
          }
        }
      }

      const fallbackRows = await tx
        .select({
          articleId: knowledgeArticles.id,
          title: knowledgeArticles.title,
          bodyMarkdown: knowledgeVersions.bodyMarkdown,
        })
        .from(knowledgeArticles)
        .innerJoin(knowledgeVersions, eq(knowledgeVersions.id, knowledgeArticles.currentVersionId))
        .where(and(...baseConds))
        .orderBy(desc(knowledgeArticles.updatedAt))
        .limit(limit);

      return fallbackRows.map((row) => ({
        articleId: row.articleId,
        title: row.title,
        snippet: extractMarkdownSnippet(row.bodyMarkdown, 240),
      }));
    });
  }

  hasManageKnowledge(principal: AuthenticatedPrincipal): boolean {
    return principal.effectivePermissions.has('knowledge.articles.manage');
  }
}
