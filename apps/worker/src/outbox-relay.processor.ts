import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { parseWorkerEnv, type WorkerEnv } from '@operix/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool } from 'pg';

export const OUTBOX_RELAY_QUEUE = 'outbox-relay';
const MAX_OUTBOX_ATTEMPTS = 10;

interface OutboxRow {
  id: string;
  tenant_id: string | null;
  aggregate_type: string;
  aggregate_id: string;
  event_name: string;
  queue_name: string | null;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
}

export interface OutboxDispatchPayload {
  eventId: string;
}

@Injectable()
export class OutboxRelayProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private worker: Worker<OutboxDispatchPayload> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly downstreamQueues = new Map<string, Queue>();

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 10,
          connectionTimeoutMillis: 5000,
        })
      : null;
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.startRelay();
  }

  startRelay(pollIntervalMs = 5000): void {
    if (!this.pool || this.worker) {
      return;
    }

    this.worker = new Worker<OutboxDispatchPayload>(
      OUTBOX_RELAY_QUEUE,
      async (job: Job<OutboxDispatchPayload>) => {
        if (job.data?.eventId) {
          await this.processEventById(job.data.eventId);
        }
      },
      {
        connection: {
          url: this.env.REDIS_URL,
          maxRetriesPerRequest: null,
        },
        concurrency: 5,
      },
    );

    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Outbox relay BullMQ worker warning');
    });

    this.pollTimer = setInterval(() => {
      void this.processPendingBatch().catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Outbox fallback polling iteration failed',
        );
      });
    }, pollIntervalMs);
  }

  async processEventById(eventId: string): Promise<boolean> {
    if (!this.pool) {
      return false;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);

      const { rows } = await client.query<OutboxRow>(
        `SELECT id, tenant_id, aggregate_type, aggregate_id, event_name, queue_name, payload, status, attempts
         FROM outbox_events
         WHERE id = $1 AND status = 'PENDING'
         FOR UPDATE SKIP LOCKED`,
        [eventId],
      );

      const row = rows[0];
      if (!row) {
        await client.query('COMMIT');
        return false;
      }

      await this.dispatchRow(client, row);
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async processPendingBatch(limit = 25): Promise<number> {
    if (!this.pool) {
      return 0;
    }

    const client = await this.pool.connect();
    let processed = 0;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);

      const { rows } = await client.query<OutboxRow>(
        `SELECT id, tenant_id, aggregate_type, aggregate_id, event_name, queue_name, payload, status, attempts
         FROM outbox_events
         WHERE status = 'PENDING'
         ORDER BY created_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limit],
      );

      for (const row of rows) {
        await this.dispatchRow(client, row);
        processed += 1;
      }

      await client.query('COMMIT');
      return processed;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async dispatchRow(
    client: { query: (sqlText: string, params?: unknown[]) => Promise<unknown> },
    row: OutboxRow,
  ): Promise<void> {
    try {
      if (row.queue_name && row.queue_name !== OUTBOX_RELAY_QUEUE) {
        const targetQueue = this.getOrCreateQueue(row.queue_name);
        await targetQueue.add(
          row.event_name,
          {
            outboxEventId: row.id,
            tenantId: row.tenant_id,
            aggregateType: row.aggregate_type,
            aggregateId: row.aggregate_id,
            payload: row.payload,
          },
          {
            jobId: `outbox-${row.id}`,
            removeOnComplete: 500,
            removeOnFail: 1000,
          },
        );
      }

      await client.query(
        `UPDATE outbox_events
         SET status = 'PUBLISHED',
             published_at = NOW(),
             attempts = attempts + 1,
             last_error = NULL
         WHERE id = $1`,
        [row.id],
      );
    } catch (err) {
      const nextAttempts = row.attempts + 1;
      const nextStatus = nextAttempts >= MAX_OUTBOX_ATTEMPTS ? 'FAILED' : 'PENDING';
      const message = err instanceof Error ? err.message : String(err);

      await client.query(
        `UPDATE outbox_events
         SET status = $2,
             attempts = $3,
             last_error = $4
         WHERE id = $1`,
        [row.id, nextStatus, nextAttempts, message],
      );
    }
  }

  private getOrCreateQueue(queueName: string): Queue {
    const existing = this.downstreamQueues.get(queueName);
    if (existing) {
      return existing;
    }
    const queue = new Queue(queueName, {
      connection: {
        url: this.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
      },
    });
    queue.on('error', () => {
      // Handled per-dispatch attempt inside try/catch
    });
    this.downstreamQueues.set(queueName, queue);
    return queue;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
    }
    for (const queue of this.downstreamQueues.values()) {
      await queue.close().catch(() => undefined);
    }
    this.downstreamQueues.clear();
    if (this.pool) {
      await this.pool.end();
    }
  }
}
