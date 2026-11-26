import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  parseWorkerEnv,
  QA_SAMPLING_QUEUE,
  type WorkerEnv,
} from '@operix/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool } from 'pg';

export interface QaSamplingJobData {
  tenantId?: string;
  limit?: number;
}

@Injectable()
export class QaSamplingProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QaSamplingProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private worker: Worker<QaSamplingJobData> | null = null;
  private queue: Queue<QaSamplingJobData> | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 4,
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

    this.queue = new Queue<QaSamplingJobData>(QA_SAMPLING_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.worker = new Worker<QaSamplingJobData>(
      QA_SAMPLING_QUEUE,
      async (job: Job<QaSamplingJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 2,
      },
    );
    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'QA sampling BullMQ worker warning');
    });

    void this.queue
      .upsertJobScheduler(
        'quality-qa-sampling-sweep',
        { every: 60 * 60 * 1000 },
        {
          name: 'qa.sampling_sweep',
          data: { limit: 25 },
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed registering QA sampling scheduler',
        );
      });
  }

  async processJob(job: Job<QaSamplingJobData>): Promise<{ sampledCandidates: number }> {
    const sampledCandidates = await this.countUnreviewedEligibleTargets(
      job.data.tenantId,
      job.data.limit ?? 25,
    );
    this.logger.log({ sampledCandidates, jobId: job.id }, 'Completed QA sampling queue scan');
    return { sampledCandidates };
  }

  async countUnreviewedEligibleTargets(onlyTenantId?: string, limit = 25): Promise<number> {
    if (!this.pool) return 0;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const res = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM (
           SELECT c.id
           FROM conversations c
           LEFT JOIN qa_reviews r ON r.target_type = 'CONVERSATION' AND r.target_id = c.id
           WHERE c.status = 'RESOLVED'
             AND c.assigned_user_id IS NOT NULL
             AND r.id IS NULL
             AND ($1::uuid IS NULL OR c.tenant_id = $1::uuid)
           LIMIT $2
         ) q`,
        [onlyTenantId ?? null, limit],
      );
      await client.query('COMMIT');
      return Number(res.rows[0]?.total ?? 0);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    await this.pool?.end();
  }
}
