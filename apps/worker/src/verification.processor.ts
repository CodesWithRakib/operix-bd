import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { COD_VERIFICATION_QUEUE, parseWorkerEnv, type WorkerEnv } from '@operix/config';
import { REALTIME_EVENTS, REALTIME_NAMESPACE } from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { pino } from 'pino';

export interface VerificationQueueJobData {
  scheduleId?: string;
  tenantId?: string;
  verificationTaskId?: string;
  orderId?: string;
  scheduledFor?: string;
  payload?: {
    tenantId?: string;
    orderId?: string;
    status?: string;
  };
}

@Injectable()
export class VerificationProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly logger = pino({ level: this.env.LOG_LEVEL, name: 'operix-cod-verification' });
  private pool: Pool | null = null;
  private redisClient: Redis | null = null;
  private emitter: Emitter | null = null;
  private worker: Worker<VerificationQueueJobData> | null = null;

  async onModuleInit(): Promise<void> {
    if (this.env.DATABASE_URL) {
      this.pool = new Pool({ connectionString: this.env.DATABASE_URL, max: 5 });
    }
    if (this.env.NODE_ENV === 'test') {
      return;
    }

    await this.ensureEmitter();
    this.startBullWorker();
  }

  private async ensureEmitter(): Promise<Emitter | null> {
    if (this.emitter) {
      return this.emitter;
    }
    try {
      const redis = new Redis(this.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times <= 1 ? 100 : null),
      });
      redis.on('error', () => {
        // Best-effort Socket.IO emitter
      });
      await redis.connect();
      this.redisClient = redis;
      this.emitter = new Emitter(redis).of(REALTIME_NAMESPACE) as unknown as Emitter;
      return this.emitter;
    } catch {
      return null;
    }
  }

  private startBullWorker(): void {
    try {
      this.worker = new Worker<VerificationQueueJobData>(
        COD_VERIFICATION_QUEUE,
        async (job: Job<VerificationQueueJobData>) => {
          await this.processJob(job.name, job.data);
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
        this.logger.warn({ err: err.message }, 'COD verification BullMQ worker warning');
      });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Failed to start COD verification BullMQ worker',
      );
    }
  }

  async processJob(jobName: string, data: VerificationQueueJobData): Promise<boolean> {
    if (!this.pool) {
      return false;
    }

    if (jobName === 'orders.created') {
      const tenantId = data.tenantId ?? data.payload?.tenantId;
      const orderId = data.orderId ?? data.payload?.orderId;
      const status = data.payload?.status;
      if (!tenantId || !orderId || status !== 'PENDING_VERIFICATION') {
        return false;
      }

      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);
        await client.query(
          `INSERT INTO verification_tasks (tenant_id, order_id, status, attempt_count, advisory_risk_flags)
           VALUES ($1, $2, 'PENDING', 0, '[]'::jsonb)
           ON CONFLICT (order_id) DO NOTHING`,
          [tenantId, orderId],
        );
        await client.query('COMMIT');
        return true;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    if (jobName === 'verification.callback_due' && data.scheduleId) {
      const client = await this.pool.connect();
      let triggeredPayload: {
        tenantId: string;
        taskId: string;
        orderId: string;
        orderNumber: string;
        scheduleId: string;
        assignedUserId: string | null;
      } | null = null;

      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);

        const { rows } = await client.query<{
          schedule_id: string;
          tenant_id: string;
          task_id: string;
          task_status: string;
          assigned_user_id: string | null;
          order_id: string;
          order_number: string;
        }>(
          `SELECT cs.id AS schedule_id,
                  cs.tenant_id,
                  vt.id AS task_id,
                  vt.status AS task_status,
                  vt.assigned_user_id,
                  o.id AS order_id,
                  o.order_number
           FROM callback_schedules cs
           INNER JOIN verification_tasks vt ON vt.id = cs.verification_task_id
           INNER JOIN orders o ON o.id = vt.order_id
           WHERE cs.id = $1 AND cs.status = 'PENDING'
           FOR UPDATE OF cs SKIP LOCKED`,
          [data.scheduleId],
        );

        const row = rows[0];
        if (row) {
          const isTerminal =
            row.task_status === 'CONFIRMED' || row.task_status === 'CANCELLED';
          await client.query(`UPDATE callback_schedules SET status = $2 WHERE id = $1`, [
            row.schedule_id,
            isTerminal ? 'CANCELLED' : 'TRIGGERED',
          ]);

          if (!isTerminal) {
            triggeredPayload = {
              tenantId: row.tenant_id,
              taskId: row.task_id,
              orderId: row.order_id,
              orderNumber: row.order_number,
              scheduleId: row.schedule_id,
              assignedUserId: row.assigned_user_id,
            };
          }
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (triggeredPayload) {
        const emitter = await this.ensureEmitter();
        if (emitter) {
          const room = `tenant:${triggeredPayload.tenantId}:inbox`;
          emitter.to(room).emit(REALTIME_EVENTS.VERIFICATION_CALLBACK_DUE, triggeredPayload);
          emitter.to(room).emit(REALTIME_EVENTS.VERIFICATION_TASK_UPDATED, {
            tenantId: triggeredPayload.tenantId,
            taskId: triggeredPayload.taskId,
          });
        }
        return true;
      }
    }

    return false;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.redisClient) {
      this.redisClient.disconnect();
      this.redisClient = null;
    }
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}
