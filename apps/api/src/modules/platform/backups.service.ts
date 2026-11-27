import { Inject, Injectable } from '@nestjs/common';
import type {
  BackupRecordDto,
  BackupRecordsQueryDto,
  LogRestoreDrillDto,
  SecurityEventDto,
  SecurityEventsQueryDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  backupRecords,
  securityEvents,
  tenants,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class BackupsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listBackups(query: BackupRecordsQueryDto): Promise<PaginatedResult<BackupRecordDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (query.backupType) {
        filters.push(eq(backupRecords.backupType, query.backupType));
      }
      if (query.status) {
        filters.push(eq(backupRecords.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(ilike(backupRecords.notes, pattern));
      }
      const orderBy = resolveSortOrder(
        {
          executedAt: backupRecords.executedAt,
          backupType: backupRecords.backupType,
          status: backupRecords.status,
          rpoMinutes: backupRecords.rpoMinutes,
          rtoMinutes: backupRecords.rtoMinutes,
        },
        query.sortBy,
        query.sortOrder,
        desc(backupRecords.executedAt),
      );
      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(backupRecords)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const rows = await tx
        .select({
          record: backupRecords,
          verifiedByName: users.fullName,
        })
        .from(backupRecords)
        .leftJoin(users, eq(users.id, backupRecords.verifiedBy))
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(offset);

      const items: BackupRecordDto[] = rows.map(({ record, verifiedByName }) => ({
        id: record.id,
        backupType: record.backupType,
        status: record.status,
        rpoMinutes: record.rpoMinutes,
        rtoMinutes: record.rtoMinutes,
        verifiedBy: record.verifiedBy,
        verifiedByName: verifiedByName ?? null,
        notes: record.notes,
        executedAt: record.executedAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }

  async logRestoreDrill(input: {
    dto: LogRestoreDrillDto;
    principal: AuthenticatedPrincipal;
    ipAddress: string | null;
  }): Promise<BackupRecordDto> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const [inserted] = await tx
        .insert(backupRecords)
        .values({
          backupType: 'RESTORE_DRILL',
          status: input.dto.status,
          rpoMinutes: input.dto.rpoMinutes,
          rtoMinutes: input.dto.rtoMinutes,
          verifiedBy: input.principal.userId,
          notes: input.dto.notes,
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed inserting backup restore drill record');
      }

      await this.auditService.record(tx, {
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'platform.restore_drill_logged',
        entityType: 'backup_record',
        entityId: inserted.id,
        afterData: {
          status: inserted.status,
          rpoMinutes: inserted.rpoMinutes,
          rtoMinutes: inserted.rtoMinutes,
        },
        reason: input.dto.notes,
        ipAddress: input.ipAddress,
      });

      return {
        id: inserted.id,
        backupType: inserted.backupType,
        status: inserted.status,
        rpoMinutes: inserted.rpoMinutes,
        rtoMinutes: inserted.rtoMinutes,
        verifiedBy: inserted.verifiedBy,
        verifiedByName: input.principal.fullName,
        notes: inserted.notes,
        executedAt: inserted.executedAt.toISOString(),
      };
    });
  }

  async listSecurityEvents(
    query: SecurityEventsQueryDto,
  ): Promise<PaginatedResult<SecurityEventDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (query.eventType) {
        filters.push(eq(securityEvents.eventType, query.eventType));
      }
      if (query.severity) {
        filters.push(eq(securityEvents.severity, query.severity));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        const searchCond = or(
          ilike(securityEvents.eventType, pattern),
          ilike(securityEvents.ipAddress, pattern),
        );
        if (searchCond) filters.push(searchCond);
      }
      const orderBy = resolveSortOrder(
        {
          createdAt: securityEvents.createdAt,
          severity: securityEvents.severity,
          eventType: securityEvents.eventType,
        },
        query.sortBy,
        query.sortOrder,
        desc(securityEvents.createdAt),
      );
      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(securityEvents)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const rows = await tx
        .select({
          event: securityEvents,
          tenantName: tenants.name,
          userEmail: users.email,
        })
        .from(securityEvents)
        .leftJoin(tenants, eq(tenants.id, securityEvents.tenantId))
        .leftJoin(users, eq(users.id, securityEvents.userId))
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(offset);

      const items: SecurityEventDto[] = rows.map(({ event, tenantName, userEmail }) => ({
        id: event.id,
        tenantId: event.tenantId,
        tenantName: tenantName ?? null,
        userId: event.userId,
        userEmail: userEmail ?? null,
        eventType: event.eventType,
        severity: event.severity,
        details: (event.details ?? {}) as Record<string, unknown>,
        ipAddress: event.ipAddress,
        userAgent: event.userAgent,
        createdAt: event.createdAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }
}
