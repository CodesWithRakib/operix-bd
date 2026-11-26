import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  AUTOMATION_EXECUTION_QUEUE,
  AUTOMATION_MAX_DEPTH,
  parseWorkerEnv,
  type WorkerEnv,
} from '@operix/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool } from 'pg';

export interface AutomationExecutionJobData {
  outboxEventId?: string;
  tenantId: string;
  triggerEvent?: string;
  depth?: number;
  payload?: Record<string, unknown>;
}

/**
 * Consumes `automation-execution` queue jobs and schedules weekly KB review-due sweeps.
 */
@Injectable()
export class AutomationProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private worker: Worker<AutomationExecutionJobData> | null = null;
  private queue: Queue<AutomationExecutionJobData> | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 5,
          connectionTimeoutMillis: 5000,
        })
      : null;
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.start();
  }

  start(): void {
    if (this.worker) return;

    this.queue = new Queue<AutomationExecutionJobData>(AUTOMATION_EXECUTION_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.worker = new Worker<AutomationExecutionJobData>(
      AUTOMATION_EXECUTION_QUEUE,
      async (job: Job<AutomationExecutionJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 4,
      },
    );

    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Automation BullMQ worker warning');
    });

    // Register weekly review-due Knowledge Base expiry sweep
    void this.queue
      .upsertJobScheduler(
        'knowledge-weekly-review-due-scan',
        { every: 7 * 24 * 60 * 60 * 1000 },
        {
          name: 'knowledge.review_due_sweep',
          data: { tenantId: 'SYSTEM_WEEKLY_SWEEP' },
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed scheduling weekly knowledge review sweep',
        );
      });
  }

  async processJob(job: Job<AutomationExecutionJobData>): Promise<{ handled: boolean; note?: string }> {
    const depth = job.data.depth ?? 1;
    if (depth > AUTOMATION_MAX_DEPTH) {
      this.logger.warn(
        { jobId: job.id, tenantId: job.data.tenantId, depth },
        'LOOP_GUARD_ABORT inside automation worker job',
      );
      return { handled: false, note: 'LOOP_GUARD_ABORT' };
    }

    if (job.name === 'knowledge.review_due_sweep' && this.pool) {
      const dueCount = await this.countOverdueArticles();
      return { handled: true, note: `overdueArticles=${dueCount}` };
    }

    return { handled: true, note: job.name };
  }

  async countOverdueArticles(): Promise<number> {
    if (!this.pool) return 0;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);
      const res = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM knowledge_articles
         WHERE status = 'PUBLISHED'
           AND deleted_at IS NULL
           AND review_due_at IS NOT NULL
           AND review_due_at < CURRENT_DATE`,
      );
      await client.query('COMMIT');
      return Number(res.rows[0]?.total ?? 0);
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      return 0;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.queue) {
      await this.queue.close().catch(() => undefined);
      this.queue = null;
    }
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
    }
  }
}
