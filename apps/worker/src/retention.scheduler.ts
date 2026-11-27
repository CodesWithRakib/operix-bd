import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  OUTBOX_RETENTION_DAYS,
  parseWorkerEnv,
  PRIVACY_RETENTION_QUEUE,
  WEBHOOK_RETENTION_DAYS,
  type WorkerEnv,
} from '@operix/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool } from 'pg';

export interface RetentionPurgeSummary {
  deletedIdempotencyKeys: number;
  deletedOutboxEvents: number;
  deletedWebhookEvents: number;
  expiredReportExports: number;
  redactedExpiredMessages: number;
}

function resolveLocalStorageRootDir(): string {
  if (process.env.LOCAL_STORAGE_DIR) {
    return path.resolve(process.env.LOCAL_STORAGE_DIR);
  }
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      return path.join(dir, '.operix-storage');
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.join(process.cwd(), '.operix-storage');
}

/**
 * Scheduled privacy & hygiene retention purge worker (`PHASE-20`).
 */
@Injectable()
export class RetentionScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionScheduler.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private readonly s3Client: S3Client | null;
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 3,
          connectionTimeoutMillis: 5000,
        })
      : null;

    if (
      this.env.S3_ENDPOINT &&
      this.env.S3_ACCESS_KEY_ID &&
      this.env.S3_SECRET_ACCESS_KEY
    ) {
      this.s3Client = new S3Client({
        region: this.env.S3_REGION,
        endpoint: this.env.S3_ENDPOINT,
        forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
        credentials: {
          accessKeyId: this.env.S3_ACCESS_KEY_ID,
          secretAccessKey: this.env.S3_SECRET_ACCESS_KEY,
        },
      });
    } else {
      this.s3Client = null;
    }
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.start();
  }

  start(): void {
    if (this.worker) return;

    this.queue = new Queue(PRIVACY_RETENTION_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.worker = new Worker(
      PRIVACY_RETENTION_QUEUE,
      async (_job: Job) => this.runRetentionPurge(),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 1,
      },
    );
    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Retention scheduler warning');
    });

    void this.queue
      .upsertJobScheduler(
        'privacy-retention-daily-purge',
        { every: 24 * 60 * 60 * 1000 },
        { name: 'retention.daily_purge', data: {} },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed scheduling privacy retention job',
        );
      });
  }

  async runRetentionPurge(now = new Date()): Promise<RetentionPurgeSummary> {
    if (!this.pool) {
      return {
        deletedIdempotencyKeys: 0,
        deletedOutboxEvents: 0,
        deletedWebhookEvents: 0,
        expiredReportExports: 0,
        redactedExpiredMessages: 0,
      };
    }

    const outboxCutoff = new Date(now.getTime() - OUTBOX_RETENTION_DAYS * 86400 * 1000);
    const webhookCutoff = new Date(now.getTime() - WEBHOOK_RETENTION_DAYS * 86400 * 1000);
    const keysToDelete: string[] = [];

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const idempRes = await client.query(
        `DELETE FROM idempotency_keys WHERE expires_at < $1`,
        [now],
      );

      const outboxRes = await client.query(
        `DELETE FROM outbox_events
         WHERE status = 'PUBLISHED' AND published_at IS NOT NULL AND published_at < $1`,
        [outboxCutoff],
      );

      const webhookRes = await client.query(
        `DELETE FROM webhook_events WHERE received_at < $1`,
        [webhookCutoff],
      );

      const expiredExports = await client.query<{ id: string; object_key: string | null }>(
        `UPDATE report_exports
         SET status = 'EXPIRED', updated_at = NOW()
         WHERE status = 'READY' AND expires_at IS NOT NULL AND expires_at < $1
         RETURNING id, object_key`,
        [now],
      );
      for (const row of expiredExports.rows) {
        if (row.object_key) keysToDelete.push(row.object_key);
      }

      const msgRes = await client.query(
        `UPDATE messages m
         SET body = '[EXPIRED_BY_RETENTION_POLICY]',
             provider_payload = NULL
         FROM tenant_settings ts
         WHERE ts.tenant_id = m.tenant_id
           AND ts.retention_days_messages > 0
           AND m.body IS DISTINCT FROM '[EXPIRED_BY_RETENTION_POLICY]'
           AND m.created_at < ($1::timestamptz - make_interval(days => ts.retention_days_messages))`,
        [now],
      );

      await client.query('COMMIT');

      for (const key of keysToDelete) {
        await this.deleteObjectBestEffort(key);
      }

      const summary: RetentionPurgeSummary = {
        deletedIdempotencyKeys: idempRes.rowCount ?? 0,
        deletedOutboxEvents: outboxRes.rowCount ?? 0,
        deletedWebhookEvents: webhookRes.rowCount ?? 0,
        expiredReportExports: expiredExports.rowCount ?? 0,
        redactedExpiredMessages: msgRes.rowCount ?? 0,
      };
      this.logger.log(summary, 'Completed privacy & storage retention purge');
      return summary;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async deleteObjectBestEffort(objectKey: string): Promise<void> {
    if (this.s3Client) {
      await this.s3Client
        .send(new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: objectKey }))
        .catch(() => undefined);
      return;
    }
    try {
      const normalized = objectKey.replace(/^\/+/, '');
      if (!normalized || normalized.includes('..')) return;
      const root = path.resolve(resolveLocalStorageRootDir());
      const fullPath = path.resolve(root, normalized);
      if (!fullPath.startsWith(`${root}${path.sep}`)) return;
      await rm(fullPath, { force: true });
      await rm(`${fullPath}.meta.json`, { force: true });
    } catch {
      // Ignore cleanup errors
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
