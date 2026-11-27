import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  DATA_PRIVACY_QUEUE,
  NOTIFICATIONS_QUEUE,
  parseWorkerEnv,
  type WorkerEnv,
} from '@operix/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Pool, type PoolClient } from 'pg';
import { buildZipArchive } from './common/zip-builder.js';

export interface PrivacyJobData {
  outboxEventId?: string;
  eventName?: string;
  tenantId?: string | null;
  aggregateId?: string;
  payload?: {
    dataRequestId?: string;
    tenantId?: string | null;
    requestType?: 'EXPORT' | 'DELETION';
    subjectCustomerId?: string | null;
    approvedBy?: string | null;
  };
  dataRequestId?: string;
}

function escapeCsv(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(escapeCsv).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsv).join(','));
  }
  return lines.join('\n');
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
 * Worker processor for approved PDPA-aligned data_requests (`EXPORT` ZIP archive & `DELETION` PII erasure).
 */
@Injectable()
export class PrivacyProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrivacyProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private readonly s3Client: S3Client | null;
  private worker: Worker<PrivacyJobData> | null = null;
  private notificationsQueue: Queue | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 4,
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

    this.notificationsQueue = new Queue(NOTIFICATIONS_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.notificationsQueue.on('error', () => undefined);

    this.worker = new Worker<PrivacyJobData>(
      DATA_PRIVACY_QUEUE,
      async (job: Job<PrivacyJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 2,
      },
    );

    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Privacy processor BullMQ warning');
    });
  }

  async processJob(job: Job<PrivacyJobData>): Promise<{ handled: boolean; status: string }> {
    const requestId =
      job.data.payload?.dataRequestId ??
      job.data.dataRequestId ??
      job.data.aggregateId;

    if (!requestId) {
      return { handled: false, status: 'MISSING_REQUEST_ID' };
    }

    return this.executeDataRequestById(requestId);
  }

  async executeDataRequestById(
    dataRequestId: string,
  ): Promise<{ handled: boolean; status: string; exportObjectKey?: string | null }> {
    if (!this.pool) {
      return { handled: false, status: 'NO_DATABASE' };
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const reqRes = await client.query<{
        id: string;
        tenant_id: string | null;
        request_type: 'EXPORT' | 'DELETION';
        subject_customer_id: string | null;
        status: string;
        requested_by: string;
        approved_by: string | null;
      }>(
        `SELECT id, tenant_id, request_type, subject_customer_id, status, requested_by, approved_by
         FROM data_requests
         WHERE id = $1
         FOR UPDATE`,
        [dataRequestId],
      );

      const reqRow = reqRes.rows[0];
      if (!reqRow) {
        await client.query('COMMIT');
        return { handled: false, status: 'NOT_FOUND' };
      }

      if (reqRow.status !== 'APPROVED') {
        await client.query('COMMIT');
        return { handled: true, status: reqRow.status };
      }

      if (!reqRow.approved_by || reqRow.approved_by === reqRow.requested_by) {
        await client.query(
          `UPDATE data_requests SET status = 'FAILED', updated_at = NOW() WHERE id = $1`,
          [reqRow.id],
        );
        await client.query('COMMIT');
        return { handled: true, status: 'FAILED' };
      }

      await client.query(
        `UPDATE data_requests SET status = 'PROCESSING', updated_at = NOW() WHERE id = $1`,
        [reqRow.id],
      );

      let exportObjectKey: string | null = null;
      if (reqRow.request_type === 'EXPORT') {
        exportObjectKey = await this.runExportBundle(client, reqRow);
      } else {
        await this.runCustomerDeletion(client, reqRow);
      }

      await client.query(
        `UPDATE data_requests
         SET status = 'COMPLETED',
             export_object_key = $2,
             completed_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [reqRow.id, exportObjectKey],
      );

      await client.query(
        `INSERT INTO audit_logs (
           tenant_id, actor_user_id, actor_type, action, entity_type, entity_id, after_data
         ) VALUES ($1, $2, 'SYSTEM_WORKER', $3, 'data_request', $4, $5::jsonb)`,
        [
          reqRow.tenant_id,
          reqRow.approved_by,
          `PRIVACY_${reqRow.request_type}_COMPLETED`,
          reqRow.id,
          JSON.stringify({
            requestType: reqRow.request_type,
            subjectCustomerId: reqRow.subject_customer_id,
            exportObjectKey,
          }),
        ],
      );

      await client.query('COMMIT');

      if (this.notificationsQueue && reqRow.requested_by) {
        await this.notificationsQueue
          .add(
            'security.data_request_completed',
            {
              tenantId: reqRow.tenant_id,
              recipientUserId: reqRow.requested_by,
              payload: {
                recipientUserId: reqRow.requested_by,
                tenantId: reqRow.tenant_id,
                title: `Privacy ${reqRow.request_type} request completed`,
              },
            },
            { removeOnComplete: 100 },
          )
          .catch(() => undefined);
      }

      return { handled: true, status: 'COMPLETED', exportObjectKey };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      await this.markFailedBestEffort(dataRequestId);
      this.logger.error(
        {
          dataRequestId,
          err: err instanceof Error ? err.message : String(err),
        },
        'Privacy data request execution failed',
      );
      return { handled: true, status: 'FAILED' };
    } finally {
      client.release();
    }
  }

  private async runExportBundle(
    client: PoolClient,
    reqRow: {
      id: string;
      tenant_id: string | null;
      subject_customer_id: string | null;
    },
  ): Promise<string> {
    const scopeTenant = reqRow.tenant_id ?? 'platform';
    const customerRows = await client.query<{
      id: string;
      display_name: string;
      phone_masked: string | null;
      default_district: string | null;
      total_orders_count: number;
      rto_count: number;
      created_at: Date;
      deleted_at: Date | null;
    }>(
      `SELECT id, display_name, phone_masked, default_district, total_orders_count, rto_count, created_at, deleted_at
       FROM customers
       WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid)
         AND ($2::uuid IS NULL OR id = $2::uuid)
       ORDER BY created_at DESC
       LIMIT 5000`,
      [reqRow.tenant_id, reqRow.subject_customer_id],
    );

    const orderRows = await client.query<{
      id: string;
      order_number: string;
      customer_id: string;
      status: string;
      payment_method: string;
      total_minor: number;
      currency: string;
      created_at: Date;
    }>(
      `SELECT id, order_number, customer_id, status, payment_method, total_minor, currency, created_at
       FROM orders
       WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid)
         AND ($2::uuid IS NULL OR customer_id = $2::uuid)
       ORDER BY created_at DESC
       LIMIT 5000`,
      [reqRow.tenant_id, reqRow.subject_customer_id],
    );

    const consentRows = await client.query<{
      id: string;
      subject_type: string;
      subject_id: string;
      consent_type: string;
      granted: boolean;
      recorded_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT id, subject_type, subject_id, consent_type, granted, recorded_at, revoked_at
       FROM consent_records
       WHERE ($1::uuid IS NULL OR tenant_id = $1::uuid)
         AND ($2::uuid IS NULL OR subject_id = $2::uuid)
       ORDER BY recorded_at DESC
       LIMIT 5000`,
      [reqRow.tenant_id, reqRow.subject_customer_id],
    );

    const archive = buildZipArchive([
      {
        name: 'manifest.json',
        content: JSON.stringify(
          {
            dataRequestId: reqRow.id,
            tenantId: reqRow.tenant_id,
            subjectCustomerId: reqRow.subject_customer_id,
            generatedAt: new Date().toISOString(),
            recordCounts: {
              customers: customerRows.rows.length,
              orders: orderRows.rows.length,
              consents: consentRows.rows.length,
            },
          },
          null,
          2,
        ),
      },
      {
        name: 'customers.csv',
        content: toCsv(
          ['id', 'display_name', 'phone_masked', 'default_district', 'total_orders', 'rto_count', 'created_at'],
          customerRows.rows.map((c) => [
            c.id,
            c.display_name,
            c.phone_masked,
            c.default_district,
            c.total_orders_count,
            c.rto_count,
            c.created_at.toISOString(),
          ]),
        ),
      },
      {
        name: 'orders.csv',
        content: toCsv(
          ['id', 'order_number', 'customer_id', 'status', 'payment_method', 'total_minor', 'currency', 'created_at'],
          orderRows.rows.map((o) => [
            o.id,
            o.order_number,
            o.customer_id,
            o.status,
            o.payment_method,
            o.total_minor,
            o.currency,
            o.created_at.toISOString(),
          ]),
        ),
      },
      {
        name: 'consents.json',
        content: JSON.stringify(consentRows.rows, null, 2),
      },
    ]);

    const objectKey = `tenants/${scopeTenant}/exports/privacy-export-${reqRow.id}.zip`;
    await this.storeObject(objectKey, 'application/zip', archive);
    return objectKey;
  }

  private async runCustomerDeletion(
    client: PoolClient,
    reqRow: {
      id: string;
      tenant_id: string | null;
      subject_customer_id: string | null;
    },
  ): Promise<void> {
    if (!reqRow.subject_customer_id) {
      throw new Error('DELETION request missing subject_customer_id');
    }

    const updated = await client.query(
      `UPDATE customers
       SET display_name = 'Deleted Customer',
           primary_phone_encrypted = NULL,
           phone_masked = NULL,
           phone_search_hash = NULL,
           email_encrypted = NULL,
           default_district = NULL,
           default_area = NULL,
           default_address_encrypted = NULL,
           notes = NULL,
           deleted_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND ($2::uuid IS NULL OR tenant_id = $2::uuid)`,
      [reqRow.subject_customer_id, reqRow.tenant_id],
    );

    if ((updated.rowCount ?? 0) === 0) {
      throw new Error('Target customer not found during anonymization');
    }

    await client.query(
      `DELETE FROM customer_identities
       WHERE customer_id = $1
         AND ($2::uuid IS NULL OR tenant_id = $2::uuid)`,
      [reqRow.subject_customer_id, reqRow.tenant_id],
    );

    // Strip buyer PII inside historical shipping snapshots while preserving accounting totals & FKs
    const wipedSnapshot = JSON.stringify({
      recipientName: 'Deleted Customer',
      phoneMasked: '',
      phoneEncrypted: '',
      district: '',
      area: '',
      addressLineEncrypted: '',
    });
    await client.query(
      `UPDATE orders
       SET shipping_address_snapshot = $2::jsonb,
           updated_at = NOW()
       WHERE customer_id = $1
         AND ($3::uuid IS NULL OR tenant_id = $3::uuid)`,
      [reqRow.subject_customer_id, wipedSnapshot, reqRow.tenant_id],
    );
  }

  private async storeObject(objectKey: string, mimeType: string, buffer: Buffer): Promise<void> {
    if (this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.env.S3_BUCKET,
          Key: objectKey,
          Body: buffer,
          ContentType: mimeType,
          ContentLength: buffer.byteLength,
        }),
      );
      return;
    }

    const fullPath = path.resolve(resolveLocalStorageRootDir(), objectKey);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, buffer);
    await writeFile(
      `${fullPath}.meta.json`,
      JSON.stringify({ mimeType, sizeBytes: buffer.byteLength }),
      'utf8',
    );
  }

  private async markFailedBestEffort(requestId: string): Promise<void> {
    if (!this.pool) return;
    const client = await this.pool.connect().catch(() => null);
    if (!client) return;
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      await client.query(
        `UPDATE data_requests SET status = 'FAILED', updated_at = NOW() WHERE id = $1`,
        [requestId],
      );
      await client.query('COMMIT');
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.notificationsQueue) {
      await this.notificationsQueue.close().catch(() => undefined);
      this.notificationsQueue = null;
    }
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
    }
  }
}
