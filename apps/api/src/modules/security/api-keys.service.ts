import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { API_KEY_PREFIX } from '@operix/config';
import type {
  ApiKeyCreatedDto,
  ApiKeyDto,
  ApiKeysQueryDto,
  CreateApiKeyDto,
  PermissionKey,
} from '@operix/contracts';
import { and, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { apiKeys } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

function mapApiKeyRow(row: typeof apiKeys.$inferSelect): ApiKeyDto {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    permissions: (Array.isArray(row.permissions) ? row.permissions : []) as PermissionKey[],
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ApiKeysService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly audit: AuditService,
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

  async listKeys(
    principal: AuthenticatedPrincipal,
    tenantId: string | null,
    query: ApiKeysQueryDto,
  ): Promise<PaginatedResult<ApiKeyDto>> {
    const scopeTenantId = tenantId ?? principal.activeTenantId;
    const offset = (query.page - 1) * query.limit;

    if (!scopeTenantId && !this.isGlobalAdmin(principal)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
    }

    return this.runInScope(scopeTenantId, async (tx) => {
      const filters: SQL[] = [];
      if (scopeTenantId) {
        filters.push(eq(apiKeys.tenantId, scopeTenantId));
      }
      if (!query.includeRevoked) {
        filters.push(isNull(apiKeys.revokedAt));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        const cond = or(ilike(apiKeys.name, pattern), ilike(apiKeys.keyPrefix, pattern));
        if (cond) filters.push(cond);
      }

      const orderBy = resolveSortOrder(
        {
          createdAt: apiKeys.createdAt,
          name: apiKeys.name,
          lastUsedAt: apiKeys.lastUsedAt,
          expiresAt: apiKeys.expiresAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(apiKeys.createdAt),
      );

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const rows = await tx
        .select()
        .from(apiKeys)
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(offset);

      const countRows = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(apiKeys)
        .where(whereClause);

      const total = Number(countRows[0]?.total ?? 0);
      return new PaginatedResult(rows.map(mapApiKeyRow), {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async createKey(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    dto: CreateApiKeyDto;
    ipAddress?: string | null;
  }): Promise<ApiKeyCreatedDto> {
    const isGlobal = this.isGlobalAdmin(input.principal);
    const resolvedTenantId = isGlobal
      ? (input.dto.tenantId ?? input.tenantId ?? input.principal.activeTenantId ?? null)
      : (input.tenantId ?? input.principal.activeTenantId);

    if (!resolvedTenantId && !isGlobal) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Tenant-scoped users must specify an active tenant.');
    }

    if (input.dto.expiresAt && new Date(input.dto.expiresAt) <= new Date()) {
      throw new DomainException('VALIDATION_ERROR', 'API key expiration must be in the future.');
    }

    const secretSuffix = randomBytes(24).toString('base64url');
    const plaintextKey = `${API_KEY_PREFIX}${secretSuffix}`;
    const keyPrefix = plaintextKey.slice(0, 16);
    const keyHash = createHash('sha256').update(plaintextKey, 'utf8').digest('hex');

    return this.runInScope(resolvedTenantId, async (tx) => {
      const [created] = await tx
        .insert(apiKeys)
        .values({
          tenantId: resolvedTenantId,
          name: input.dto.name,
          keyPrefix,
          keyHash,
          permissions: Array.from(new Set(input.dto.permissions)),
          expiresAt: input.dto.expiresAt ? new Date(input.dto.expiresAt) : null,
          createdBy: input.principal.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed inserting API key');
      }

      await this.audit.record(tx, {
        tenantId: resolvedTenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'SECURITY_API_KEY_CREATED',
        entityType: 'api_key',
        entityId: created.id,
        afterData: {
          name: created.name,
          keyPrefix: created.keyPrefix,
          permissions: created.permissions,
          tenantId: created.tenantId,
        },
        ipAddress: input.ipAddress ?? null,
      });

      return {
        ...mapApiKeyRow(created),
        plaintextKey,
      };
    });
  }

  async revokeKey(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    keyId: string;
    ipAddress?: string | null;
  }): Promise<{ id: string; revoked: boolean; revokedAt: string }> {
    const scopeTenantId = input.tenantId ?? input.principal.activeTenantId;
    if (!scopeTenantId && !this.isGlobalAdmin(input.principal)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context is required.');
    }

    const now = new Date();
    return this.runInScope(scopeTenantId, async (tx) => {
      const existing = await tx
        .select()
        .from(apiKeys)
        .where(
          scopeTenantId
            ? and(eq(apiKeys.id, input.keyId), eq(apiKeys.tenantId, scopeTenantId))
            : eq(apiKeys.id, input.keyId),
        )
        .limit(1);

      const target = existing[0];
      if (!target) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'API key not found.');
      }

      if (target.revokedAt) {
        return {
          id: target.id,
          revoked: true,
          revokedAt: target.revokedAt.toISOString(),
        };
      }

      await tx.update(apiKeys).set({ revokedAt: now }).where(eq(apiKeys.id, target.id));

      await this.audit.record(tx, {
        tenantId: target.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'SECURITY_API_KEY_REVOKED',
        entityType: 'api_key',
        entityId: target.id,
        afterData: {
          keyPrefix: target.keyPrefix,
          revokedAt: now.toISOString(),
        },
        ipAddress: input.ipAddress ?? null,
      });

      return {
        id: target.id,
        revoked: true,
        revokedAt: now.toISOString(),
      };
    });
  }
}
