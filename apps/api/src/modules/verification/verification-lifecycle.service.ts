import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { COD_VERIFICATION_QUEUE } from '@operix/config';
import type {
  OrderVerificationSummaryDto,
  VerificationAttemptDto,
  VerificationOutcome,
  VerificationTaskStatus,
} from '@operix/contracts';
import { Queue } from 'bullmq';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  callbackSchedules,
  tenantSettings,
  users,
  verificationAttempts,
  verificationTasks,
} from '../../core/database/schema/index.js';
import type { OperixTx } from '../../core/database/tenant-db.service.js';
import { RiskAdvisorService } from './risk-advisor.service.js';

export function buildCallbackJobId(scheduleId: string): string {
  return `callback-${scheduleId}`;
}

export interface CallbackReminderJobPayload {
  scheduleId: string;
  tenantId: string;
  verificationTaskId: string;
  orderId: string;
  scheduledFor: string;
}

@Injectable()
export class VerificationLifecycleService implements OnModuleDestroy {
  private readonly logger = new Logger(VerificationLifecycleService.name);
  private readonly verificationQueue: Queue;

  constructor(
    @Inject(ApiEnvService) envService: ApiEnvService,
    @Inject(RiskAdvisorService) private readonly riskAdvisor: RiskAdvisorService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {
    this.verificationQueue = new Queue(COD_VERIFICATION_QUEUE, {
      connection: {
        url: envService.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times: number) => (times <= 1 ? 100 : null),
      },
    });
    this.verificationQueue.on('error', () => {
      // Best-effort scheduling handles offline Redis without blocking core DB commits
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.verificationQueue.close();
    } catch {
      // Ignore disconnect errors on shutdown
    }
  }

  async scheduleDelayedCallbackJob(input: {
    scheduleId: string;
    tenantId: string;
    verificationTaskId: string;
    orderId: string;
    scheduledFor: Date;
  }): Promise<boolean> {
    const delayMs = Math.max(0, input.scheduledFor.getTime() - Date.now());
    try {
      await this.verificationQueue.add(
        'verification.callback_due',
        {
          scheduleId: input.scheduleId,
          tenantId: input.tenantId,
          verificationTaskId: input.verificationTaskId,
          orderId: input.orderId,
          scheduledFor: input.scheduledFor.toISOString(),
        } satisfies CallbackReminderJobPayload,
        {
          jobId: buildCallbackJobId(input.scheduleId),
          delay: delayMs,
          removeOnComplete: 500,
          removeOnFail: 1000,
          attempts: 3,
        },
      );
      return true;
    } catch (err) {
      this.logger.warn(
        {
          scheduleId: input.scheduleId,
          err: err instanceof Error ? err.message : String(err),
        },
        'Failed to enqueue delayed verification callback job to BullMQ',
      );
      return false;
    }
  }

  async cancelDelayedCallbackJobs(scheduleIds: readonly string[]): Promise<number> {
    if (scheduleIds.length === 0) {
      return 0;
    }
    let cancelled = 0;
    for (const scheduleId of scheduleIds) {
      try {
        const res = await this.verificationQueue.remove(buildCallbackJobId(scheduleId));
        if (res === 1) {
          cancelled += 1;
        }
      } catch {
        // Ignore missing/already processed job or transient Redis outage
      }
    }
    return cancelled;
  }

  async hasPendingCallbackJob(scheduleId: string): Promise<boolean> {
    try {
      const job = await this.verificationQueue.getJob(buildCallbackJobId(scheduleId));
      return Boolean(job);
    } catch {
      return false;
    }
  }

  async ensureTaskForOrderInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      orderId: string;
      customerId: string;
      assignedUserId: string | null;
      district: string;
      area: string;
      addressLine: string;
    },
  ): Promise<string> {
    const advisoryRiskFlags = await this.riskAdvisor.computeForOrderInTx(tx, {
      tenantId: input.tenantId,
      customerId: input.customerId,
      district: input.district,
      area: input.area,
      addressLine: input.addressLine,
    });

    const [inserted] = await tx
      .insert(verificationTasks)
      .values({
        tenantId: input.tenantId,
        orderId: input.orderId,
        assignedUserId: input.assignedUserId,
        status: 'PENDING',
        attemptCount: 0,
        advisoryRiskFlags,
      })
      .onConflictDoNothing({ target: verificationTasks.orderId })
      .returning({ id: verificationTasks.id });

    if (inserted) {
      return inserted.id;
    }

    const [existing] = await tx
      .select({ id: verificationTasks.id })
      .from(verificationTasks)
      .where(
        and(
          eq(verificationTasks.tenantId, input.tenantId),
          eq(verificationTasks.orderId, input.orderId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new Error('Failed to ensure verification task for COD order');
    }
    return existing.id;
  }

  async cancelTaskForOrderInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      orderId: string;
      actorUserId: string;
      reason: string;
    },
  ): Promise<string[]> {
    const [task] = await tx
      .select()
      .from(verificationTasks)
      .where(
        and(
          eq(verificationTasks.tenantId, input.tenantId),
          eq(verificationTasks.orderId, input.orderId),
        ),
      )
      .for('update');

    if (!task || task.status === 'CONFIRMED' || task.status === 'CANCELLED') {
      return [];
    }

    const now = new Date();
    await tx
      .update(verificationTasks)
      .set({
        status: 'CANCELLED',
        nextCallbackAt: null,
        completedAt: now,
        updatedAt: now,
      })
      .where(eq(verificationTasks.id, task.id));

    const cancelledCallbacks = await tx
      .update(callbackSchedules)
      .set({ status: 'CANCELLED' })
      .where(
        and(
          eq(callbackSchedules.tenantId, input.tenantId),
          eq(callbackSchedules.verificationTaskId, task.id),
          inArray(callbackSchedules.status, ['PENDING', 'TRIGGERED']),
        ),
      )
      .returning({ id: callbackSchedules.id });

    await this.auditService.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.actorUserId,
      actorType: 'USER',
      action: 'verification.task_cancelled',
      entityType: 'verification_task',
      entityId: task.id,
      beforeData: { status: task.status },
      afterData: {
        status: 'CANCELLED',
        cancelledCallbackCount: cancelledCallbacks.length,
      },
      reason: input.reason,
      ipAddress: null,
    });

    return cancelledCallbacks.map((cb) => cb.id);
  }

  async getOrderVerificationSummaryInTx(
    tx: OperixTx,
    tenantId: string,
    orderId: string,
  ): Promise<OrderVerificationSummaryDto | null> {
    const [task] = await tx
      .select()
      .from(verificationTasks)
      .where(
        and(eq(verificationTasks.tenantId, tenantId), eq(verificationTasks.orderId, orderId)),
      )
      .limit(1);

    if (!task) {
      return null;
    }

    const [settingsRow] = await tx
      .select({ codMaxAttempts: tenantSettings.codMaxAttempts })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);

    const attemptRows = await tx
      .select({
        attempt: verificationAttempts,
        actorUserName: users.fullName,
      })
      .from(verificationAttempts)
      .leftJoin(users, eq(users.id, verificationAttempts.actorUserId))
      .where(
        and(
          eq(verificationAttempts.tenantId, tenantId),
          eq(verificationAttempts.verificationTaskId, task.id),
        ),
      )
      .orderBy(desc(verificationAttempts.createdAt));

    const mappedAttempts: VerificationAttemptDto[] = attemptRows.map((row) => ({
      id: row.attempt.id,
      verificationTaskId: row.attempt.verificationTaskId,
      orderId: row.attempt.orderId,
      actorUserId: row.attempt.actorUserId,
      actorUserName: row.actorUserName ?? null,
      outcome: row.attempt.outcome as VerificationOutcome,
      notes: row.attempt.notes,
      durationSeconds: row.attempt.durationSeconds,
      createdAt: row.attempt.createdAt.toISOString(),
    }));

    return {
      taskId: task.id,
      status: task.status as VerificationTaskStatus,
      attemptCount: task.attemptCount,
      maxAttempts: settingsRow?.codMaxAttempts ?? 3,
      advisoryRiskFlags: task.advisoryRiskFlags ?? [],
      nextCallbackAt: task.nextCallbackAt?.toISOString() ?? null,
      completedAt: task.completedAt?.toISOString() ?? null,
      attempts: mappedAttempts,
    };
  }
}
