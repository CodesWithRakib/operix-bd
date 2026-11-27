import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  AI_ASSISTANCE_QUEUE,
  AUTOMATION_EXECUTION_QUEUE,
  COD_VERIFICATION_QUEUE,
  COURIER_BOOKING_QUEUE,
  COURIER_TRACKING_QUEUE,
  NOTIFICATIONS_QUEUE,
  PLATFORM_ACTION_REASON_MIN_LENGTH,
  REPORT_GENERATION_QUEUE,
  SUBSCRIPTION_BILLING_QUEUE,
} from '@operix/config';
import type {
  JobFailureDto,
  JobFailuresQueryDto,
  JobFailureStatus,
  QueueDepthDto,
  RetryJobFailureDto,
} from '@operix/contracts';
import { Queue } from 'bullmq';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  invoices,
  jobFailures,
  shipments,
  tenants,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { ReconciliationService } from '../courier/reconciliation.service.js';

const MONITORED_QUEUES = [
  'webhook-ingestion',
  COURIER_BOOKING_QUEUE,
  COURIER_TRACKING_QUEUE,
  SUBSCRIPTION_BILLING_QUEUE,
  COD_VERIFICATION_QUEUE,
  AUTOMATION_EXECUTION_QUEUE,
  AI_ASSISTANCE_QUEUE,
  NOTIFICATIONS_QUEUE,
  REPORT_GENERATION_QUEUE,
] as const;

@Injectable()
export class JobRecoveryService implements OnModuleDestroy {
  private readonly queues = new Map<string, Queue>();

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(ReconciliationService) private readonly reconciliationService: ReconciliationService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
  ) {}

  private getOrCreateQueue(queueName: string): Queue {
    const existing = this.queues.get(queueName);
    if (existing) return existing;

    const q = new Queue(queueName, {
      connection: {
        url: this.envService.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times: number) => (times <= 1 ? 100 : null),
      },
    });
    q.on('error', () => {
      // Queue inspection handles Redis absence cleanly
    });
    this.queues.set(queueName, q);
    return q;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(
      Array.from(this.queues.values()).map((q) => q.close().catch(() => undefined)),
    );
    this.queues.clear();
  }

  async getQueueDepths(): Promise<QueueDepthDto[]> {
    return Promise.all(
      MONITORED_QUEUES.map(async (queueName) => {
        try {
          const q = this.getOrCreateQueue(queueName);
          const counts = await q.getJobCounts('waiting', 'active', 'delayed', 'failed');
          return {
            queueName,
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            failed: counts.failed ?? 0,
          };
        } catch {
          return { queueName, waiting: 0, active: 0, delayed: 0, failed: 0 };
        }
      }),
    );
  }

  async listFailures(query: JobFailuresQueryDto): Promise<PaginatedResult<JobFailureDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (query.queueName) {
        filters.push(eq(jobFailures.queueName, query.queueName));
      }
      if (query.status) {
        filters.push(eq(jobFailures.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        const searchCond = or(
          ilike(jobFailures.jobId, pattern),
          ilike(jobFailures.jobName, pattern),
          ilike(jobFailures.errorMessage, pattern),
        );
        if (searchCond) filters.push(searchCond);
      }
      const orderBy = resolveSortOrder(
        {
          createdAt: jobFailures.createdAt,
          queueName: jobFailures.queueName,
          status: jobFailures.status,
          attemptsMade: jobFailures.attemptsMade,
        },
        query.sortBy,
        query.sortOrder,
        desc(jobFailures.createdAt),
      );
      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(jobFailures)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const rows = await tx
        .select({
          failure: jobFailures,
          tenantName: tenants.name,
          retriedByName: users.fullName,
        })
        .from(jobFailures)
        .leftJoin(tenants, eq(tenants.id, jobFailures.tenantId))
        .leftJoin(users, eq(users.id, jobFailures.retriedBy))
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(query.limit)
        .offset(offset);

      const items: JobFailureDto[] = rows.map(({ failure, tenantName, retriedByName }) => ({
        id: failure.id,
        queueName: failure.queueName,
        jobId: failure.jobId,
        jobName: failure.jobName,
        tenantId: failure.tenantId,
        tenantName: tenantName ?? null,
        payloadSanitized: (failure.payloadSanitized ?? {}) as Record<string, unknown>,
        errorMessage: failure.errorMessage,
        attemptsMade: failure.attemptsMade,
        status: failure.status as JobFailureStatus,
        retriedBy: failure.retriedBy,
        retriedByName: retriedByName ?? null,
        retryReason: failure.retryReason,
        createdAt: failure.createdAt.toISOString(),
        updatedAt: failure.updatedAt.toISOString(),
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

  async retryFailure(input: {
    failureId: string;
    dto: RetryJobFailureDto;
    principal: AuthenticatedPrincipal;
    ipAddress: string | null;
  }): Promise<JobFailureDto> {
    const reason = input.dto.reason.trim();
    if (reason.length < PLATFORM_ACTION_REASON_MIN_LENGTH) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `Retry requires an operator reason of at least ${PLATFORM_ACTION_REASON_MIN_LENGTH} characters.`,
      );
    }

    const precheck = await this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx
        .select()
        .from(jobFailures)
        .where(eq(jobFailures.id, input.failureId))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Job failure record not found.');
      }
      if (existing.status === 'RESOLVED') {
        throw new DomainException('DUPLICATE_RESOURCE', 'Job failure is already marked RESOLVED.');
      }
      return existing;
    });

    const payload = (precheck.payloadSanitized ?? {}) as Record<string, unknown>;
    let alreadyReconciled = false;

    if (precheck.queueName === COURIER_BOOKING_QUEUE) {
      const shipmentId =
        typeof payload.shipmentId === 'string' ? payload.shipmentId : null;
      const orderId = typeof payload.orderId === 'string' ? payload.orderId : null;

      if (shipmentId || (orderId && precheck.tenantId)) {
        const shipmentRow = await this.tenantDb.withSystemBypass(async (tx) => {
          const [row] = await tx
            .select()
            .from(shipments)
            .where(
              shipmentId
                ? eq(shipments.id, shipmentId)
                : and(
                    eq(shipments.tenantId, precheck.tenantId!),
                    eq(shipments.orderId, orderId!),
                  ),
            )
            .limit(1);
          return row ?? null;
        });

        if (shipmentRow) {
          if (
            shipmentRow.status !== 'PENDING_BOOKING' &&
            shipmentRow.status !== 'UNKNOWN' &&
            shipmentRow.status !== 'CANCELLED'
          ) {
            alreadyReconciled = true;
          } else if (shipmentRow.status === 'UNKNOWN' || shipmentRow.reconciliationRequired) {
            const reconciled = await this.reconciliationService
              .reconcileShipment({
                tenantId: shipmentRow.tenantId,
                shipmentId: shipmentRow.id,
                ipAddress: input.ipAddress,
              })
              .catch(() => null);
            if (reconciled && reconciled.status === 'BOOKED') {
              alreadyReconciled = true;
            }
          }
        }
      }
    } else if (precheck.queueName === SUBSCRIPTION_BILLING_QUEUE) {
      const invoiceId = typeof payload.invoiceId === 'string' ? payload.invoiceId : null;
      if (invoiceId) {
        const [inv] = await this.tenantDb.withSystemBypass((tx) =>
          tx
            .select({ id: invoices.id, status: invoices.status })
            .from(invoices)
            .where(eq(invoices.id, invoiceId))
            .limit(1),
        );
        if (inv && inv.status === 'PAID') {
          alreadyReconciled = true;
        }
      }
    }

    const nextStatus: JobFailureStatus = alreadyReconciled ? 'RESOLVED' : 'RETRIED';

    const { dto, outboxId } = await this.tenantDb.withSystemBypass(async (tx) => {
      const [locked] = await tx
        .select()
        .from(jobFailures)
        .where(eq(jobFailures.id, input.failureId))
        .for('update');

      if (!locked) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Job failure record not found.');
      }

      const now = new Date();
      const [updated] = await tx
        .update(jobFailures)
        .set({
          status: nextStatus,
          retriedBy: input.principal.userId,
          retryReason: reason,
          updatedAt: now,
        })
        .where(eq(jobFailures.id, locked.id))
        .returning();

      if (!updated) {
        throw new Error('Failed updating job_failures record');
      }

      let createdOutboxId: string | null = null;
      if (!alreadyReconciled) {
        createdOutboxId = await this.outboxService.writeInTx(tx, {
          tenantId: updated.tenantId,
          aggregateType: 'job_failure',
          aggregateId: updated.id,
          eventName: updated.jobName,
          queueName: updated.queueName,
          payload: {
            ...payload,
            retriedFromDlqId: updated.id,
            originalJobId: updated.jobId,
          },
        });
      }

      const [tenantRow] = updated.tenantId
        ? await tx
            .select({ name: tenants.name })
            .from(tenants)
            .where(eq(tenants.id, updated.tenantId))
            .limit(1)
        : [null];

      await this.auditService.record(tx, {
        tenantId: updated.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'platform.job_retried',
        entityType: 'job_failure',
        entityId: updated.id,
        beforeData: { status: locked.status, queueName: locked.queueName, jobId: locked.jobId },
        afterData: {
          status: updated.status,
          reconciledWithoutReenqueue: alreadyReconciled,
          queueName: updated.queueName,
        },
        reason,
        ipAddress: input.ipAddress,
      });

      return {
        outboxId: createdOutboxId,
        dto: {
          id: updated.id,
          queueName: updated.queueName,
          jobId: updated.jobId,
          jobName: updated.jobName,
          tenantId: updated.tenantId,
          tenantName: tenantRow?.name ?? null,
          payloadSanitized: (updated.payloadSanitized ?? {}) as Record<string, unknown>,
          errorMessage: updated.errorMessage,
          attemptsMade: updated.attemptsMade,
          status: updated.status as JobFailureStatus,
          retriedBy: updated.retriedBy,
          retriedByName: input.principal.fullName,
          retryReason: updated.retryReason,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        } satisfies JobFailureDto,
      };
    });

    if (outboxId) {
      await this.outboxService.notifyRelayBestEffort(outboxId);
      try {
        const q = this.getOrCreateQueue(dto.queueName);
        await q.add(
          dto.jobName,
          { ...dto.payloadSanitized, retriedFromDlqId: dto.id },
          {
            jobId: `dlq-${dto.queueName}-${dto.jobId}`,
            attempts: 3,
            removeOnComplete: true,
          },
        );
      } catch {
        // Fallback outbox_events row ensures delivery when Redis is offline
      }
    }

    return dto;
  }
}
