import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { and, asc, eq } from 'drizzle-orm';
import { ApiEnvService } from '../config/core-config.module.js';
import { outboxEvents } from '../database/schema/index.js';
import { type OperixTx, TenantDbService } from '../database/tenant-db.service.js';

export const OUTBOX_RELAY_QUEUE = 'outbox-relay';

export interface OutboxEnqueueInput {
  tenantId?: string | null;
  aggregateType: string;
  aggregateId: string;
  eventName: string;
  queueName?: string | null;
  payload: Record<string, unknown>;
}

@Injectable()
export class OutboxService implements OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private readonly relayQueue: Queue;

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    this.relayQueue = new Queue(OUTBOX_RELAY_QUEUE, {
      connection: {
        url: envService.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times: number) => (times <= 1 ? 100 : null),
      },
    });
    this.relayQueue.on('error', () => {
      // Fallback polling picks up PENDING rows if Redis was unreachable at commit time
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.relayQueue.close();
    } catch {
      // Ignore disconnect errors during shutdown
    }
  }

  async writeInTx(tx: OperixTx, input: OutboxEnqueueInput): Promise<string> {
    const [row] = await tx
      .insert(outboxEvents)
      .values({
        tenantId: input.tenantId ?? null,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        eventName: input.eventName,
        queueName: input.queueName ?? null,
        payload: input.payload,
        status: 'PENDING',
      })
      .returning({ id: outboxEvents.id });

    if (!row) {
      throw new Error('Failed to insert outbox event');
    }
    return row.id;
  }

  async notifyRelayBestEffort(eventId: string): Promise<void> {
    try {
      await this.relayQueue.add(
        'dispatch.outbox',
        { eventId },
        { jobId: `outbox-${eventId}`, removeOnComplete: true, attempts: 10 },
      );
    } catch (err) {
      this.logger.warn(
        { eventId, err: err instanceof Error ? err.message : String(err) },
        'Outbox Redis trigger unavailable; row remains PENDING in PostgreSQL for relay recovery',
      );
    }
  }

  async fetchPendingBatch(tenantDb: TenantDbService, limit = 50) {
    return tenantDb.withSystemBypass(async (tx) =>
      tx
        .select()
        .from(outboxEvents)
        .where(and(eq(outboxEvents.status, 'PENDING')))
        .orderBy(asc(outboxEvents.createdAt))
        .limit(limit),
    );
  }
}

@Global()
@Module({
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
