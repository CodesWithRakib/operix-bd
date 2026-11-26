import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  REDIS_REPORT_EXPORT_RL_PREFIX,
  REPORT_EXPORT_RATE_LIMIT_MAX,
  REPORT_EXPORT_RATE_LIMIT_WINDOW_SECONDS,
  REPORT_EXPORT_SIGNED_URL_TTL_SECONDS,
  REPORT_GENERATION_QUEUE,
} from '@operix/config';
import type {
  CreateReportExportDto,
  ReportExportDto,
  ReportExportFormat,
  ReportExportStatus,
  ReportExportsListQueryDto,
  ReportKey,
} from '@operix/contracts';
import { Queue } from 'bullmq';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { reportExports } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { KpiDefinitionsService } from './kpi-definitions.service.js';
import { ReportsQueryService } from './reports-query.service.js';

@Injectable()
export class ReportExportService implements OnModuleDestroy {
  private readonly logger = new Logger(ReportExportService.name);
  private readonly exportQueue: Queue;
  private readonly memoryRateBuckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    @Inject(ApiEnvService) envService: ApiEnvService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(KpiDefinitionsService) private readonly kpis: KpiDefinitionsService,
    @Inject(ReportsQueryService) private readonly reportsQuery: ReportsQueryService,
  ) {
    this.exportQueue = new Queue(REPORT_GENERATION_QUEUE, {
      connection: {
        url: envService.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times: number) => (times <= 1 ? 100 : null),
      },
    });
    this.exportQueue.on('error', () => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    await this.exportQueue.close().catch(() => undefined);
  }

  private async consumeExportRateLimit(userId: string): Promise<void> {
    if (
      process.env.NODE_ENV === 'test' &&
      process.env.ENABLE_REPORT_EXPORT_RATE_LIMIT_IN_TEST !== 'true'
    ) {
      return;
    }

    const redisKey = `${REDIS_REPORT_EXPORT_RL_PREFIX}${userId}`;
    if (await this.redisService.ensureConnected()) {
      const count = await this.redisService.client.incr(redisKey);
      if (count === 1) {
        await this.redisService.client.expire(redisKey, REPORT_EXPORT_RATE_LIMIT_WINDOW_SECONDS);
      }
      if (count > REPORT_EXPORT_RATE_LIMIT_MAX) {
        const ttl = await this.redisService.client.ttl(redisKey);
        throw new DomainException(
          'RATE_LIMITED',
          `Export rate limit reached (${REPORT_EXPORT_RATE_LIMIT_MAX} per 10 minutes). Retry in ${Math.max(ttl, 1)}s.`,
          { retryAfterSeconds: Math.max(ttl, 1) },
        );
      }
      return;
    }

    const now = Date.now();
    const bucket = this.memoryRateBuckets.get(redisKey);
    if (!bucket || bucket.resetAt <= now) {
      this.memoryRateBuckets.set(redisKey, {
        count: 1,
        resetAt: now + REPORT_EXPORT_RATE_LIMIT_WINDOW_SECONDS * 1000,
      });
      return;
    }
    bucket.count += 1;
    if (bucket.count > REPORT_EXPORT_RATE_LIMIT_MAX) {
      const retryAfterSeconds = Math.max(Math.ceil((bucket.resetAt - now) / 1000), 1);
      throw new DomainException(
        'RATE_LIMITED',
        `Export rate limit reached. Retry in ${retryAfterSeconds}s.`,
        { retryAfterSeconds },
      );
    }
  }

  async requestExport(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    dto: CreateReportExportDto;
    ipAddress: string | null;
  }): Promise<ReportExportDto> {
    if (!input.principal.effectivePermissions.has('reports.export')) {
      throw new DomainException('PERMISSION_DENIED', 'Missing required permission: reports.export');
    }

    // Validate caller is also authorized to read this specific report category
    this.reportsQuery.assertCanReadReport(input.principal, input.dto.reportKey, input.tenantId);

    await this.consumeExportRateLimit(input.principal.userId);

    const timezone = await this.kpis.resolveTenantTimezone(
      input.tenantId,
      input.dto.filters.timezone,
    );

    const filtersPayload: Record<string, unknown> = {
      ...input.dto.filters,
      timezone,
    };

    const runTx = async (tx: OperixTx) => {
      const [created] = await tx
        .insert(reportExports)
        .values({
          tenantId: input.tenantId,
          reportKey: input.dto.reportKey,
          format: input.dto.format,
          filtersJson: filtersPayload,
          status: 'QUEUED',
          rowCount: 0,
          requestedBy: input.principal.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create report export record');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'reports.export_requested',
        entityType: 'report_export',
        entityId: created.id,
        afterData: {
          reportKey: created.reportKey,
          format: created.format,
          filters: filtersPayload,
        },
        ipAddress: input.ipAddress,
      });

      return created;
    };

    const row = input.tenantId
      ? await this.tenantDb.withTenant(input.tenantId, runTx)
      : await this.tenantDb.withPlatformScope(runTx);

    await this.exportQueue
      .add(
        'report.export',
        {
          exportId: row.id,
          tenantId: input.tenantId,
          requestedBy: input.principal.userId,
        },
        {
          jobId: `report-export-${row.id}`,
          removeOnComplete: true,
          attempts: 3,
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { exportId: row.id, err: err instanceof Error ? err.message : String(err) },
          'Failed dispatching report.export BullMQ job cleanly',
        );
      });

    return this.toDto(row, null);
  }

  async listExports(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    query: ReportExportsListQueryDto;
  }): Promise<ReportExportDto[]> {
    if (
      !input.principal.effectivePermissions.has('reports.export') &&
      !input.principal.effectivePermissions.has('reports.operations.read')
    ) {
      throw new DomainException('PERMISSION_DENIED', 'Missing reports permission.');
    }

    const runner = async (tx: OperixTx) => {
      const conditions = [];
      if (input.tenantId) {
        conditions.push(eq(reportExports.tenantId, input.tenantId));
      } else {
        conditions.push(sql`${reportExports.tenantId} IS NULL`);
      }
      if (input.query.reportKey) {
        conditions.push(eq(reportExports.reportKey, input.query.reportKey));
      }

      return tx
        .select()
        .from(reportExports)
        .where(and(...conditions))
        .orderBy(desc(reportExports.createdAt))
        .limit(input.query.limit);
    };

    const rows = input.tenantId
      ? await this.tenantDb.withTenant(input.tenantId, runner)
      : await this.tenantDb.withPlatformScope(runner);

    const results: ReportExportDto[] = [];
    for (const row of rows) {
      const isExpired =
        row.status === 'EXPIRED' ||
        (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now());
      let downloadUrl: string | null = null;
      if (row.status === 'READY' && !isExpired && row.objectKey) {
        downloadUrl = await this.storageService.createSignedDownloadUrl(row.objectKey, {
          downloadFileName: `${row.reportKey}-${row.id.slice(0, 8)}.${row.format.toLowerCase()}`,
          expiresInSeconds: REPORT_EXPORT_SIGNED_URL_TTL_SECONDS,
        });
      }
      results.push(this.toDto({ ...row, status: isExpired && row.status === 'READY' ? 'EXPIRED' : row.status }, downloadUrl));
    }
    return results;
  }

  async getExportById(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    exportId: string;
    ipAddress: string | null;
  }): Promise<ReportExportDto> {
    const runner = async (tx: OperixTx) => {
      const [found] = await tx
        .select()
        .from(reportExports)
        .where(eq(reportExports.id, input.exportId))
        .limit(1);

      if (!found) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Report export was not found.');
      }

      const isRequester = found.requestedBy === input.principal.userId;
      const isTenantAdmin =
        input.principal.effectivePermissions.has('reports.operations.read') ||
        input.principal.effectivePermissions.has('reports.finance.read');

      if (!isRequester && !isTenantAdmin) {
        throw new DomainException('PERMISSION_DENIED', 'Not permitted to access this export.');
      }

      const expired =
        found.status === 'EXPIRED' ||
        (found.expiresAt !== null && found.expiresAt.getTime() <= Date.now());

      if (expired) {
        if (found.status !== 'EXPIRED') {
          await tx
            .update(reportExports)
            .set({ status: 'EXPIRED', updatedAt: new Date() })
            .where(eq(reportExports.id, found.id));
        }
        if (found.objectKey) {
          await this.storageService.deleteStoredObject(found.objectKey);
        }
        throw new DomainException(
          'VALIDATION_ERROR',
          'This report export has expired after 24 hours. Please generate a new export.',
        );
      }

      let downloadUrl: string | null = null;
      if (found.status === 'READY' && found.objectKey) {
        downloadUrl = await this.storageService.createSignedDownloadUrl(found.objectKey, {
          downloadFileName: `${found.reportKey}-${found.id.slice(0, 8)}.${found.format.toLowerCase()}`,
          expiresInSeconds: REPORT_EXPORT_SIGNED_URL_TTL_SECONDS,
        });
        await this.auditService.record(tx, {
          tenantId: found.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'reports.export_downloaded',
          entityType: 'report_export',
          entityId: found.id,
          afterData: {
            reportKey: found.reportKey,
            format: found.format,
          },
          ipAddress: input.ipAddress,
        });
      }

      return this.toDto(found, downloadUrl);
    };

    return input.tenantId
      ? this.tenantDb.withTenant(input.tenantId, runner)
      : this.tenantDb.withPlatformScope(runner);
  }

  private toDto(
    row: typeof reportExports.$inferSelect,
    downloadUrl: string | null,
  ): ReportExportDto {
    return {
      id: row.id,
      tenantId: row.tenantId,
      reportKey: row.reportKey as ReportKey,
      format: row.format as ReportExportFormat,
      status: row.status as ReportExportStatus,
      filtersJson: row.filtersJson,
      rowCount: row.rowCount,
      objectKey: row.objectKey,
      downloadUrl,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      errorMessage: row.errorMessage,
      requestedBy: row.requestedBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
