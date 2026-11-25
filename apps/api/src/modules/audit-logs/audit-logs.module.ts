import { Controller, Get, Inject, Injectable, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AuditLogQuerySchema,
  type AuditLogDto,
  type AuditLogQueryDto,
} from '@operix/contracts';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { auditLogs } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';

interface AuditCursorPayload {
  createdAt: string;
  id: string;
}

function encodeAuditCursor(row: { createdAt: Date; id: string }): string {
  const payload: AuditCursorPayload = {
    createdAt: row.createdAt.toISOString(),
    id: row.id,
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeAuditCursor(raw: string): AuditCursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<AuditCursorPayload>;
    if (
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      Number.isNaN(Date.parse(parsed.createdAt))
    ) {
      throw new Error('Malformed cursor payload');
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new DomainException('VALIDATION_ERROR', 'Invalid audit log pagination cursor.');
  }
}

@Injectable()
export class AuditLogsService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async queryAuditLogs(
    principal: AuthenticatedPrincipal,
    query: AuditLogQueryDto,
  ): Promise<PaginatedResult<AuditLogDto>> {
    const cursor = query.cursor ? decodeAuditCursor(query.cursor) : null;
    const isGlobalAuditReader = principal.globalPermissions.get('security.audit.read') === 'GLOBAL';

    const executeQuery = async (tx: OperixTx): Promise<PaginatedResult<AuditLogDto>> => {
      const filters: SQL[] = [];

      if (principal.activeTenantId) {
        filters.push(eq(auditLogs.tenantId, principal.activeTenantId));
      } else if (query.tenantId && isGlobalAuditReader) {
        filters.push(eq(auditLogs.tenantId, query.tenantId));
      }

      if (query.entityType) {
        filters.push(eq(auditLogs.entityType, query.entityType));
      }
      if (query.entityId) {
        filters.push(eq(auditLogs.entityId, query.entityId));
      }
      if (query.action) {
        filters.push(eq(auditLogs.action, query.action));
      }
      if (query.actorUserId) {
        filters.push(eq(auditLogs.actorUserId, query.actorUserId));
      }
      if (cursor) {
        const cursorDate = new Date(cursor.createdAt);
        filters.push(
          sql`(${auditLogs.createdAt}, ${auditLogs.id}) < (${cursorDate}, ${cursor.id}::uuid)`,
        );
      }

      const rows = await tx
        .select()
        .from(auditLogs)
        .where(filters.length > 0 ? and(...filters) : undefined)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const last = sliced[sliced.length - 1];

      const dtos: AuditLogDto[] = sliced.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        actorUserId: r.actorUserId,
        actorType: r.actorType,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        beforeData: r.beforeData,
        afterData: r.afterData,
        reason: r.reason,
        requestId: r.requestId,
        ipAddress: r.ipAddress,
        createdAt: r.createdAt.toISOString(),
      }));

      return new PaginatedResult(dtos, {
        type: 'cursor',
        limit: query.limit,
        nextCursor: hasMore && last ? encodeAuditCursor({ createdAt: last.createdAt, id: last.id }) : null,
        hasMore,
      });
    };

    if (principal.activeTenantId) {
      return this.tenantDb.withTenant(principal.activeTenantId, executeQuery);
    }

    if (isGlobalAuditReader) {
      return this.tenantDb.withSystemBypass(executeQuery);
    }

    if (principal.globalPermissions.has('security.audit.read')) {
      return this.tenantDb.withPlatformScope(executeQuery);
    }

    throw new DomainException('TENANT_SCOPE_VIOLATION', 'X-Tenant-Id header required for audit queries.');
  }
}

@ApiTags('Audit Logs')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditLogsController {
  constructor(@Inject(AuditLogsService) private readonly auditLogsService: AuditLogsService) {}

  @Get()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'Query redacted append-only audit logs with cursor pagination (API-142)' })
  async listAuditLogs(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(AuditLogQuerySchema)) query: AuditLogQueryDto,
  ) {
    return this.auditLogsService.queryAuditLogs(principal, query);
  }
}

@Module({
  controllers: [AuditLogsController],
  providers: [AuditLogsService],
  exports: [AuditLogsService],
})
export class AuditLogsModule {}
