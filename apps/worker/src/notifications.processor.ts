import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { NOTIFICATIONS_QUEUE, parseWorkerEnv, type WorkerEnv } from '@operix/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool } from 'pg';

export interface NotificationJobData {
  outboxEventId?: string;
  eventName?: string;
  recipientUserId?: string;
  taskId?: string;
  shiftId?: string;
  leaveId?: string;
  [key: string]: unknown;
}

/**
 * Consumes `notifications` queue events from Workforce & Tasks and runs periodic overdue task scans.
 */
@Injectable()
export class NotificationsProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private worker: Worker<NotificationJobData> | null = null;
  private queue: Queue<NotificationJobData> | null = null;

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

    this.queue = new Queue<NotificationJobData>(NOTIFICATIONS_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.worker = new Worker<NotificationJobData>(
      NOTIFICATIONS_QUEUE,
      async (job: Job<NotificationJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 4,
      },
    );

    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Notifications BullMQ worker warning');
    });

    void this.queue
      .upsertJobScheduler(
        'workforce-overdue-tasks-scan',
        { every: 60 * 60 * 1000 },
        {
          name: 'tasks.overdue_reminder_scan',
          data: {},
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed registering overdue task reminder scan',
        );
      });
  }

  async processJob(job: Job<NotificationJobData>): Promise<{ handled: boolean; note: string }> {
    if (job.name === 'tasks.overdue_reminder_scan' && this.pool) {
      const overdueCount = await this.countOverdueOpenTasks();
      this.logger.log({ overdueCount }, 'Checked overdue open tasks');
      return { handled: true, note: `overdueTasks=${overdueCount}` };
    }

    this.logger.log(
      {
        jobId: job.id,
        eventName: job.name || job.data.eventName || 'notification.event',
        recipientUserId: job.data.recipientUserId ?? null,
        taskId: job.data.taskId ?? null,
        shiftId: job.data.shiftId ?? null,
        leaveId: job.data.leaveId ?? null,
      },
      'Processed workforce/task notification trigger',
    );
    return { handled: true, note: job.name || 'dispatched' };
  }

  private async countOverdueOpenTasks(): Promise<number> {
    if (!this.pool) return 0;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const res = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM tasks
         WHERE due_at IS NOT NULL
           AND due_at < NOW()
           AND status IN ('OPEN', 'IN_PROGRESS', 'BLOCKED')`,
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
    if (this.worker) await this.worker.close().catch(() => undefined);
    if (this.queue) await this.queue.close().catch(() => undefined);
    if (this.pool) await this.pool.end().catch(() => undefined);
  }
}
