import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsentRecordDto,
  ConsentsQueryDto,
  CreateConsentDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { consentRecords } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

function mapConsentRow(row: typeof consentRecords.$inferSelect): ConsentRecordDto {
  return {
    id: row.id,
    tenantId: row.tenantId,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    consentType: row.consentType,
    granted: row.granted,
    evidenceRef: row.evidenceRef,
    recordedAt: row.recordedAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

@Injectable()
export class ConsentsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private runInScope<T>(
    tenantId: string | null,
    fn: (tx: OperixTx) => Promise<T>,
  ): Promise<T> {
    if (tenantId) {
      return this.tenantDb.withTenant(tenantId, fn);
    }
    return this.tenantDb.withPlatformScope(fn);
  }

  async listConsents(
    principal: AuthenticatedPrincipal,
    tenantId: string | null,
    query: ConsentsQueryDto,
  ): Promise<PaginatedResult<ConsentRecordDto>> {
    const scopeTenantId = tenantId ?? principal.activeTenantId;
    const offset = (query.page - 1) * query.limit;

    return this.runInScope(scopeTenantId, async (tx) => {
      const filters: SQL[] = [];
      if (scopeTenantId) {
        filters.push(eq(consentRecords.tenantId, scopeTenantId));
      }
      if (query.subjectType) {
        filters.push(eq(consentRecords.subjectType, query.subjectType));
      }
      if (query.subjectId) {
        filters.push(eq(consentRecords.subjectId, query.subjectId));
      }
      if (query.consentType) {
        filters.push(eq(consentRecords.consentType, query.consentType));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        const cond = or(
          ilike(consentRecords.evidenceRef, pattern),
          sql`${consentRecords.subjectId}::text ilike ${pattern}`,
        );
        if (cond) filters.push(cond);
      }

      const orderBy = resolveSortOrder(
        {
          recordedAt: consentRecords.recordedAt,
          consentType: consentRecords.consentType,
          subjectType: consentRecords.subjectType,
        },
        query.sortBy,
        query.sortOrder,
        desc(consentRecords.recordedAt),
      );

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const rows = await tx
        .select()
        .from(consentRecords)
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(offset);

      const countRows = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(consentRecords)
        .where(whereClause);

      const total = Number(countRows[0]?.total ?? 0);
      return new PaginatedResult(rows.map(mapConsentRow), {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async recordConsent(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    dto: CreateConsentDto;
    ipAddress?: string | null;
  }): Promise<ConsentRecordDto> {
    const scopeTenantId = input.tenantId ?? input.principal.activeTenantId;
    const now = new Date();

    return this.runInScope(scopeTenantId, async (tx) => {
      const [inserted] = await tx
        .insert(consentRecords)
        .values({
          tenantId: scopeTenantId,
          subjectType: input.dto.subjectType,
          subjectId: input.dto.subjectId,
          consentType: input.dto.consentType,
          granted: input.dto.granted,
          evidenceRef: input.dto.evidenceRef ?? null,
          recordedAt: now,
          revokedAt: input.dto.granted ? null : now,
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed inserting consent record');
      }

      await this.audit.record(tx, {
        tenantId: scopeTenantId,
        actorUserId: input.principal.userId,
        actorType: input.principal.isApiKey ? 'INTEGRATION_SERVICE' : 'USER',
        action: 'SECURITY_CONSENT_RECORDED',
        entityType: 'consent_record',
        entityId: inserted.id,
        afterData: {
          subjectType: inserted.subjectType,
          subjectId: inserted.subjectId,
          consentType: inserted.consentType,
          granted: inserted.granted,
        },
        ipAddress: input.ipAddress ?? null,
      });

      return mapConsentRow(inserted);
    });
  }
}
