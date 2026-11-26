import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  parseWorkerEnv,
  REDIS_WORKER_HEARTBEAT_PREFIX,
  type WorkerEnv,
  WORKER_HEARTBEAT_INTERVAL_MS,
  WORKER_HEARTBEAT_TTL_SECONDS,
} from '@operix/config';
import type { Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { pino } from 'pino';

const SENSITIVE_KEY_RE =
  /password|token|secret|authorization|cookie|csrf|encrypted|privatekey|apikey|backupcodes/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value ?? null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecrets(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface PersistJobFailureInput {
  queueName: string;
  jobId: string;
  jobName: string;
  data: unknown;
  errorMessage: string;
  attemptsMade: number;
}

@Injectable()
export class DlqListenerService implements OnModuleInit, OnModuleDestroy {
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly logger = pino({ level: this.env.LOG_LEVEL, name: 'operix-dlq-listener' });
  private pool: Pool | null = null;
  private redis: Redis | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly registeredQueues = new Set<string>(['operix-worker']);

  onModuleInit(): void {
    if (this.env.DATABASE_URL) {
      this.pool = new Pool({ connectionString: this.env.DATABASE_URL, max: 3 });
    }
    if (this.env.NODE_ENV === 'test') {
      return;
    }

    this.redis = new Redis(this.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
    });
    this.redis.on('error', () => {
      // Heartbeat writes are best-effort and retried on next tick
    });

    void this.publishHeartbeats();
    this.heartbeatTimer = setInterval(() => {
      void this.publishHeartbeats();
    }, WORKER_HEARTBEAT_INTERVAL_MS);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.redis) {
      if (this.redis.status !== 'wait' && this.redis.status !== 'end') {
        try {
          await this.redis.quit();
        } catch {
          this.redis.disconnect();
        }
      }
      this.redis = null;
    }
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  registerQueueName(queueName: string): void {
    this.registeredQueues.add(queueName);
  }

  attachWorker(queueName: string, worker: Worker): void {
    this.registerQueueName(queueName);
    worker.on('failed', (job: Job | undefined, err: Error) => {
      void this.handleWorkerFailed(queueName, job, err);
    });
  }

  async handleWorkerFailed(queueName: string, job: Job | undefined, err: Error): Promise<boolean> {
    if (!job) {
      return false;
    }
    const maxAttempts = typeof job.opts?.attempts === 'number' && job.opts.attempts > 0
      ? job.opts.attempts
      : 1;
    if (job.attemptsMade < maxAttempts) {
      return false;
    }

    await this.persistFailedJob({
      queueName,
      jobId: String(job.id ?? 'unknown'),
      jobName: job.name || queueName,
      data: job.data,
      errorMessage: err?.message ? `${err.message}`.slice(0, 2000) : 'Terminal job failure',
      attemptsMade: job.attemptsMade,
    });
    return true;
  }

  async persistFailedJob(input: PersistJobFailureInput): Promise<void> {
    const sanitized = redactSecrets(input.data ?? {});
    const payloadObj =
      sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)
        ? (sanitized as Record<string, unknown>)
        : { raw: sanitized };

    const rawTenantId =
      input.data && typeof input.data === 'object' && 'tenantId' in input.data
        ? (input.data as { tenantId?: unknown }).tenantId
        : null;
    const tenantId =
      typeof rawTenantId === 'string' && UUID_RE.test(rawTenantId.trim())
        ? rawTenantId.trim()
        : null;

    if (!this.pool) {
      this.logger.error(
        {
          queueName: input.queueName,
          jobId: input.jobId,
          attemptsMade: input.attemptsMade,
          errorMessage: input.errorMessage,
        },
        'Terminal DLQ failure observed without active DB pool',
      );
      return;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      await client.query(
        `INSERT INTO job_failures (
           queue_name, job_id, job_name, tenant_id, payload_sanitized, error_message, attempts_made, status
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'DEAD_LETTERED')`,
        [
          input.queueName,
          input.jobId,
          input.jobName,
          tenantId,
          JSON.stringify(payloadObj),
          input.errorMessage,
          input.attemptsMade,
        ],
      );
      await client.query('COMMIT');
    } catch (dbErr) {
      await client.query('ROLLBACK').catch(() => undefined);
      this.logger.error(
        { err: dbErr instanceof Error ? dbErr.message : String(dbErr), jobId: input.jobId },
        'Failed persisting job failure record to job_failures',
      );
    } finally {
      client.release();
    }
  }

  async publishHeartbeats(): Promise<void> {
    if (!this.redis) return;
    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }
      const nowIso = new Date().toISOString();
      for (const name of this.registeredQueues) {
        await this.redis.set(
          `${REDIS_WORKER_HEARTBEAT_PREFIX}${name}`,
          nowIso,
          'EX',
          WORKER_HEARTBEAT_TTL_SECONDS,
        );
      }
    } catch {
      // Best-effort heartbeat; readiness reports 0 active workers when Redis/worker unavailable
    }
  }
}
