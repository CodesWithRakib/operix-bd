import { Inject, Injectable } from '@nestjs/common';
import {
  DATA_PRIVACY_QUEUE,
  PRIVACY_EXPORT_SIGNED_URL_TTL_SECONDS,
} from '@operix/config';
import type {
  CreateDataRequestDto,
  DataRequestDto,
  DataRequestsQueryDto,
  DecideDataRequestDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { customers, dataRequests, users } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class DataRequestsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  private isGlobalAdmin(principal: AuthenticatedPrincipal): boolean {
    return principal.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN'),
    );
  }

  private runInScope<T>(
    tenantId: string | null,
    fn: (tx: OperixTx) => Promise<T>,
  ): Promise<T> {
    if (tenantId) {
      return this.tenantDb.withTenant(tenantId, fn);
    }
    return this.tenantDb.withPlatformScope(fn);
  }

  private async hydrateDtos(
    rows: Array<typeof dataRequests.$inferSelect>,
  ): Promise<DataRequestDto[]> {
    if (rows.length === 0) return [];

    const userIds = Array.from(
      new Set(rows.flatMap((r) => [r.requestedBy, r.approvedBy].filter((x): x is string => Boolean(x)))),
    );
    const custIds = Array.from(
      new Set(rows.map((r) => r.subjectCustomerId).filter((x): x is string => Boolean(x))),
    );

    const { userMap, custMap } = await this.tenantDb.withSystemBypass(async (tx) => {
      const uRows =
        userIds.length > 0
          ? await tx
              .select({ id: users.id, fullName: users.fullName })
              .from(users)
              .where(inArray(users.id, userIds))
          : [];
      const cRows =
        custIds.length > 0
          ? await tx
              .select({ id: customers.id, displayName: customers.displayName })
              .from(customers)
              .where(inArray(customers.id, custIds))
          : [];
      return {
        userMap: new Map(uRows.map((u) => [u.id, u.fullName])),
        custMap: new Map(cRows.map((c) => [c.id, c.displayName])),
      };
    });

    const out: DataRequestDto[] = [];
    for (const r of rows) {
      let downloadUrl: string | null = null;
      if (r.requestType === 'EXPORT' && r.status === 'COMPLETED' && r.exportObjectKey) {
        downloadUrl = await this.storage.createSignedDownloadUrl(r.exportObjectKey, {
          downloadFileName: `operix-data-export-${r.id}.zip`,
          expiresInSeconds: PRIVACY_EXPORT_SIGNED_URL_TTL_SECONDS,
        });
      }
      out.push({
        id: r.id,
        tenantId: r.tenantId,
        requestType: r.requestType,
        subjectCustomerId: r.subjectCustomerId,
        subjectCustomerName: r.subjectCustomerId
          ? (custMap.get(r.subjectCustomerId) ?? null)
          : null,
        status: r.status,
        requestedBy: r.requestedBy,
        requestedByName: userMap.get(r.requestedBy) ?? null,
        approvedBy: r.approvedBy,
        approvedByName: r.approvedBy ? (userMap.get(r.approvedBy) ?? null) : null,
        exportObjectKey: r.exportObjectKey,
        downloadUrl,
        reason: r.reason,
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      });
    }
    return out;
  }

  async listRequests(
    principal: AuthenticatedPrincipal,
    tenantId: string | null,
    query: DataRequestsQueryDto,
  ): Promise<PaginatedResult<DataRequestDto>> {
    const scopeTenantId = tenantId ?? principal.activeTenantId;
    if (!scopeTenantId && !this.isGlobalAdmin(principal)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
    }

    const offset = (query.page - 1) * query.limit;
    const { rows, total } = await this.runInScope(scopeTenantId, async (tx) => {
      const filters: SQL[] = [];
      if (scopeTenantId) {
        filters.push(eq(dataRequests.tenantId, scopeTenantId));
      }
      if (query.status) {
        filters.push(eq(dataRequests.status, query.status));
      }
      if (query.requestType) {
        filters.push(eq(dataRequests.requestType, query.requestType));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        const cond = or(
          ilike(dataRequests.reason, pattern),
          ilike(dataRequests.status, pattern),
        );
        if (cond) filters.push(cond);
      }

      const orderBy = resolveSortOrder(
        {
          createdAt: dataRequests.createdAt,
          updatedAt: dataRequests.updatedAt,
          status: dataRequests.status,
          requestType: dataRequests.requestType,
        },
        query.sortBy,
        query.sortOrder,
        desc(dataRequests.createdAt),
      );

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const list = await tx
        .select()
        .from(dataRequests)
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(offset);

      const countRows = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(dataRequests)
        .where(whereClause);

      return { rows: list, total: Number(countRows[0]?.total ?? 0) };
    });

    const hydrated = await this.hydrateDtos(rows);
    return new PaginatedResult(hydrated, {
      type: 'offset',
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  }

  async createRequest(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    dto: CreateDataRequestDto;
    ipAddress?: string | null;
  }): Promise<DataRequestDto> {
    const scopeTenantId = input.tenantId ?? input.principal.activeTenantId;
    if (!scopeTenantId && !this.isGlobalAdmin(input.principal)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
    }

    const row = await this.runInScope(scopeTenantId, async (tx) => {
      if (input.dto.subjectCustomerId) {
        const [customerRow] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(
            scopeTenantId
              ? and(
                  eq(customers.id, input.dto.subjectCustomerId),
                  eq(customers.tenantId, scopeTenantId),
                )
              : eq(customers.id, input.dto.subjectCustomerId),
          )
          .limit(1);

        if (!customerRow) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Target customer not found in tenant.');
        }
      }

      const [created] = await tx
        .insert(dataRequests)
        .values({
          tenantId: scopeTenantId,
          requestType: input.dto.requestType,
          subjectCustomerId: input.dto.subjectCustomerId ?? null,
          status: 'REQUESTED',
          requestedBy: input.principal.userId,
          reason: input.dto.reason,
        })
        .returning();

      if (!created) {
        throw new Error('Failed creating data request');
      }

      await this.audit.record(tx, {
        tenantId: scopeTenantId,
        actorUserId: input.principal.userId,
        actorType: input.principal.isApiKey ? 'INTEGRATION_SERVICE' : 'USER',
        action: 'SECURITY_DATA_REQUEST_CREATED',
        entityType: 'data_request',
        entityId: created.id,
        afterData: {
          requestType: created.requestType,
          subjectCustomerId: created.subjectCustomerId,
          status: created.status,
        },
        reason: input.dto.reason,
        ipAddress: input.ipAddress ?? null,
      });

      return created;
    });

    const [dto] = await this.hydrateDtos([row]);
    if (!dto) {
      throw new Error('Failed hydrating created data request');
    }
    return dto;
  }

  async decideRequest(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    requestId: string;
    dto: DecideDataRequestDto;
    ipAddress?: string | null;
  }): Promise<DataRequestDto> {
    const scopeTenantId = input.tenantId ?? input.principal.activeTenantId;
    const isGlobal = this.isGlobalAdmin(input.principal);
    if (!scopeTenantId && !isGlobal) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
    }

    let outboxEventId: string | null = null;
    const updatedRow = await this.runInScope(scopeTenantId, async (tx) => {
      const existing = await tx
        .select()
        .from(dataRequests)
        .where(
          scopeTenantId
            ? and(eq(dataRequests.id, input.requestId), eq(dataRequests.tenantId, scopeTenantId))
            : eq(dataRequests.id, input.requestId),
        )
        .limit(1);

      const target = existing[0];
      if (!target) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Data request not found.');
      }

      if (target.status !== 'REQUESTED') {
        throw new DomainException(
          'APPROVAL_ALREADY_PROCESSED',
          `Data request has already been processed (${target.status}).`,
        );
      }

      if (target.requestedBy === input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Maker-checker violation: requester cannot approve or reject their own data request.',
        );
      }

      const now = new Date();
      const [updated] = await tx
        .update(dataRequests)
        .set({
          status: input.dto.decision,
          approvedBy: input.principal.userId,
          updatedAt: now,
          ...(input.dto.decision === 'REJECTED' ? { completedAt: now } : {}),
        })
        .where(eq(dataRequests.id, target.id))
        .returning();

      if (!updated) {
        throw new Error('Failed updating data request');
      }

      if (input.dto.decision === 'APPROVED') {
        const eventName =
          updated.requestType === 'EXPORT' ? 'privacy.export_bundle' : 'privacy.anonymize';
        outboxEventId = await this.outbox.writeInTx(tx, {
          tenantId: updated.tenantId,
          aggregateType: 'data_request',
          aggregateId: updated.id,
          eventName,
          queueName: DATA_PRIVACY_QUEUE,
          payload: {
            dataRequestId: updated.id,
            tenantId: updated.tenantId,
            requestType: updated.requestType,
            subjectCustomerId: updated.subjectCustomerId,
            approvedBy: input.principal.userId,
          },
        });
      }

      await this.audit.record(tx, {
        tenantId: updated.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: `SECURITY_DATA_REQUEST_${input.dto.decision}`,
        entityType: 'data_request',
        entityId: updated.id,
        beforeData: { status: target.status },
        afterData: { status: updated.status, approvedBy: updated.approvedBy },
        reason: input.dto.reason,
        ipAddress: input.ipAddress ?? null,
      });

      return updated;
    });

    if (outboxEventId) {
      await this.outbox.notifyRelayBestEffort(outboxEventId);
    }

    const [dto] = await this.hydrateDtos([updatedRow]);
    if (!dto) {
      throw new Error('Failed hydrating decided data request');
    }
    return dto;
  }

  async getDownloadUrl(
    principal: AuthenticatedPrincipal,
    tenantId: string | null,
    requestId: string,
  ): Promise<{ downloadUrl: string; expiresInSeconds: number }> {
    const scopeTenantId = tenantId ?? principal.activeTenantId;
    if (!scopeTenantId && !this.isGlobalAdmin(principal)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
    }

    const row = await this.runInScope(scopeTenantId, async (tx) => {
      const found = await tx
        .select()
        .from(dataRequests)
        .where(
          scopeTenantId
            ? and(eq(dataRequests.id, requestId), eq(dataRequests.tenantId, scopeTenantId))
            : eq(dataRequests.id, requestId),
        )
        .limit(1);
      return found[0] ?? null;
    });

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Data request not found.');
    }

    if (row.requestType !== 'EXPORT' || row.status !== 'COMPLETED' || !row.exportObjectKey) {
      throw new DomainException(
        'INVALID_STATE_TRANSITION',
        'Export bundle is not completed yet.',
      );
    }

    const downloadUrl = await this.storage.createSignedDownloadUrl(row.exportObjectKey, {
      downloadFileName: `operix-data-export-${row.id}.zip`,
      expiresInSeconds: PRIVACY_EXPORT_SIGNED_URL_TTL_SECONDS,
    });

    return {
      downloadUrl,
      expiresInSeconds: PRIVACY_EXPORT_SIGNED_URL_TTL_SECONDS,
    };
  }
}
