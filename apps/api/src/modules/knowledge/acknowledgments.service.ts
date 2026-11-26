import { Inject, Injectable } from '@nestjs/common';
import type {
  AcknowledgeArticleDto,
  KnowledgeAckReportRowDto,
  KnowledgeVisibility,
} from '@operix/contracts';
import { and, count, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  employeeAcknowledgments,
  employees,
  knowledgeArticles,
  knowledgeVersions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class AcknowledgmentsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async findEmployeeIdByUserId(userId: string): Promise<string | null> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const [emp] = await tx
        .select({ id: employees.id, status: employees.employmentStatus })
        .from(employees)
        .where(eq(employees.userId, userId))
        .limit(1);
      if (!emp || emp.status === 'TERMINATED' || emp.status === 'SUSPENDED') {
        return null;
      }
      return emp.id;
    });
  }

  async getAcknowledgedVersionSet(employeeId: string | null): Promise<Set<string>> {
    if (!employeeId) return new Set();
    return this.tenantDb.withPlatformScope(async (tx) => {
      const rows = await tx
        .select({ articleVersionId: employeeAcknowledgments.articleVersionId })
        .from(employeeAcknowledgments)
        .where(eq(employeeAcknowledgments.employeeId, employeeId));
      return new Set(rows.map((r) => r.articleVersionId));
    });
  }

  async acknowledgeArticle(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    articleId: string;
    dto: AcknowledgeArticleDto;
    ipAddress: string | null;
  }): Promise<{
    acknowledged: true;
    articleId: string;
    versionId: string;
    employeeId: string;
    acknowledgedAt: string;
  }> {
    if (!input.principal.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Employee acknowledgment is reserved for Operix staff.',
      );
    }

    const employeeId = await this.findEmployeeIdByUserId(input.principal.userId);
    if (!employeeId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'No active employee profile found for current user.',
      );
    }

    // Verify article visibility + active version match
    const articleRow = await this.tenantDb.withSystemBypass(async (tx) => {
      const [art] = await tx
        .select({
          id: knowledgeArticles.id,
          tenantId: knowledgeArticles.tenantId,
          status: knowledgeArticles.status,
          currentVersionId: knowledgeArticles.currentVersionId,
        })
        .from(knowledgeArticles)
        .where(and(eq(knowledgeArticles.id, input.articleId), isNull(knowledgeArticles.deletedAt)))
        .limit(1);
      return art ?? null;
    });

    if (!articleRow) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Knowledge article not found.');
    }
    if (articleRow.tenantId !== null && articleRow.tenantId !== input.tenantId) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Article belongs to another tenant.');
    }
    if (articleRow.status !== 'PUBLISHED') {
      throw new DomainException(
        'INVALID_STATE_TRANSITION',
        'Only PUBLISHED knowledge articles can be acknowledged.',
      );
    }
    if (articleRow.currentVersionId !== input.dto.versionId) {
      throw new DomainException(
        'INVALID_STATE_TRANSITION',
        'Superseded version submitted; acknowledge the current active version instead.',
      );
    }

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [versionCheck] = await tx
        .select({ id: knowledgeVersions.id })
        .from(knowledgeVersions)
        .where(
          and(
            eq(knowledgeVersions.id, input.dto.versionId),
            eq(knowledgeVersions.articleId, input.articleId),
          ),
        )
        .limit(1);

      // Version row might be tenant-scoped; verify directly if platform scope didn't see it
      if (!versionCheck && articleRow.tenantId) {
        const [tenantVer] = await this.tenantDb.withTenant(articleRow.tenantId, async (ttx) =>
          ttx
            .select({ id: knowledgeVersions.id })
            .from(knowledgeVersions)
            .where(
              and(
                eq(knowledgeVersions.id, input.dto.versionId),
                eq(knowledgeVersions.articleId, input.articleId),
              ),
            )
            .limit(1),
        );
        if (!tenantVer) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Article version not found.');
        }
      }

      const [existingAck] = await tx
        .select({
          id: employeeAcknowledgments.id,
          acknowledgedAt: employeeAcknowledgments.acknowledgedAt,
        })
        .from(employeeAcknowledgments)
        .where(
          and(
            eq(employeeAcknowledgments.employeeId, employeeId),
            eq(employeeAcknowledgments.articleVersionId, input.dto.versionId),
          ),
        )
        .limit(1);

      const acknowledgedAt = existingAck
        ? existingAck.acknowledgedAt
        : (
            await tx
              .insert(employeeAcknowledgments)
              .values({
                employeeId,
                articleVersionId: input.dto.versionId,
              })
              .returning({ acknowledgedAt: employeeAcknowledgments.acknowledgedAt })
          )[0]!.acknowledgedAt;

      await this.auditService.record(tx, {
        tenantId: articleRow.tenantId ?? null,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'knowledge.acknowledged',
        entityType: 'knowledge_article',
        entityId: input.articleId,
        afterData: {
          employeeId,
          versionId: input.dto.versionId,
        },
        ipAddress: input.ipAddress,
      });

      return {
        acknowledged: true,
        articleId: input.articleId,
        versionId: input.dto.versionId,
        employeeId,
        acknowledgedAt: acknowledgedAt.toISOString(),
      };
    });
  }

  async getVersionAckCount(versionIds: string[]): Promise<Map<string, number>> {
    if (versionIds.length === 0) return new Map();
    return this.tenantDb.withPlatformScope(async (tx) => {
      const rows = await tx
        .select({
          versionId: employeeAcknowledgments.articleVersionId,
          total: count(),
        })
        .from(employeeAcknowledgments)
        .where(inArray(employeeAcknowledgments.articleVersionId, versionIds))
        .groupBy(employeeAcknowledgments.articleVersionId);
      const map = new Map<string, number>();
      for (const r of rows) {
        map.set(r.versionId, Number(r.total));
      }
      return map;
    });
  }

  async getTotalActiveEmployees(): Promise<number> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const [row] = await tx
        .select({ total: count() })
        .from(employees)
        .where(eq(employees.employmentStatus, 'ACTIVE'));
      return Number(row?.total ?? 0);
    });
  }

  async getAcknowledgmentSummary(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
  }): Promise<KnowledgeAckReportRowDto[]> {
    if (!input.principal.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Team acknowledgment compliance reports are restricted to platform staff.',
      );
    }

    const totalActiveEmployees = await this.getTotalActiveEmployees();

    const articles = await this.tenantDb.withSystemBypass(async (tx) =>
      tx
        .select({
          articleId: knowledgeArticles.id,
          title: knowledgeArticles.title,
          visibility: knowledgeArticles.visibility,
          requiresAcknowledgment: knowledgeArticles.requiresAcknowledgment,
          currentVersionId: knowledgeArticles.currentVersionId,
          versionNumber: knowledgeVersions.version,
        })
        .from(knowledgeArticles)
        .innerJoin(knowledgeVersions, eq(knowledgeVersions.id, knowledgeArticles.currentVersionId))
        .where(
          and(
            eq(knowledgeArticles.status, 'PUBLISHED'),
            eq(knowledgeArticles.requiresAcknowledgment, true),
            isNull(knowledgeArticles.deletedAt),
            or(
              isNull(knowledgeArticles.tenantId),
              eq(knowledgeArticles.tenantId, input.tenantId),
            ),
          ),
        )
        .orderBy(desc(knowledgeArticles.updatedAt)),
    );

    const versionIds = articles
      .map((a) => a.currentVersionId)
      .filter((id): id is string => Boolean(id));
    const countsByVersion = await this.getVersionAckCount(versionIds);

    return articles.map((a) => {
      const ackCount = a.currentVersionId ? (countsByVersion.get(a.currentVersionId) ?? 0) : 0;
      const completionPercent =
        totalActiveEmployees > 0
          ? Math.min(100, Math.round((ackCount / totalActiveEmployees) * 100))
          : 0;
      return {
        articleId: a.articleId,
        title: a.title,
        currentVersion: a.versionNumber,
        visibility: a.visibility as KnowledgeVisibility,
        requiresAcknowledgment: a.requiresAcknowledgment,
        acknowledgedCount: ackCount,
        totalActiveEmployees,
        completionPercent,
      };
    });
  }
}
