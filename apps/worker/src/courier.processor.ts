import { createDecipheriv, randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  COURIER_BOOKING_LOCK_PREFIX,
  COURIER_BOOKING_LOCK_TTL_MS,
  COURIER_BOOKING_QUEUE,
  COURIER_POLL_INTERVAL_MINUTES,
  COURIER_TRACKING_QUEUE,
  parseWorkerEnv,
  resolveSteadfastCredentials,
  type WorkerEnv,
} from '@operix/config';
import {
  normalizeCourierStatus,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  resolveOrderStatusFromShipment,
  type CourierProviderCode,
  type ShipmentStatus,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { pino } from 'pino';

export interface CourierBookingJobData {
  batchId?: string;
  tenantId: string;
  orderId?: string;
  shipmentId?: string;
  courierAccountId?: string;
  pickupStoreId?: string | null;
  actorUserId?: string;
}

export interface CourierTrackingJobData {
  tenantId?: string;
  shipmentId?: string;
}

function decryptAesEnvelope(envelope: string, base64Key: string): string {
  const parts = envelope.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid encrypted payload envelope');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed encrypted payload components');
  }
  const key = Buffer.from(base64Key, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'), {
    authTagLength: 16,
  });
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

@Injectable()
export class CourierProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly logger = pino({ level: this.env.LOG_LEVEL, name: 'operix-courier-worker' });
  private pool: Pool | null = null;
  private redisClient: Redis | null = null;
  private emitter: Emitter | null = null;
  private bookingWorker: Worker<CourierBookingJobData> | null = null;
  private trackingWorker: Worker<CourierTrackingJobData> | null = null;
  private trackingQueue: Queue<CourierTrackingJobData> | null = null;

  async onModuleInit(): Promise<void> {
    if (this.env.DATABASE_URL) {
      this.pool = new Pool({ connectionString: this.env.DATABASE_URL, max: 5 });
    }
    if (this.env.NODE_ENV === 'test') {
      return;
    }

    await this.ensureEmitter();
    this.startWorkers();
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
        // Non-fatal in offline worker test runs
      });
      await redis.connect();
      this.redisClient = redis;
      this.emitter = new Emitter(redis).of(REALTIME_NAMESPACE) as unknown as Emitter;
      return this.emitter;
    } catch {
      return null;
    }
  }

  private startWorkers(): void {
    const connection = {
      url: this.env.REDIS_URL,
      maxRetriesPerRequest: null as null,
    };

    try {
      this.bookingWorker = new Worker<CourierBookingJobData>(
        COURIER_BOOKING_QUEUE,
        async (job: Job<CourierBookingJobData>) => {
          await this.processBookingJob(job.name, job.data);
        },
        { connection, concurrency: 4 },
      );
      this.bookingWorker.on('error', (err) => {
        this.logger.warn({ err: err.message }, 'Courier booking BullMQ worker warning');
      });

      this.trackingQueue = new Queue<CourierTrackingJobData>(COURIER_TRACKING_QUEUE, {
        connection: {
          ...connection,
          enableOfflineQueue: false,
          lazyConnect: true,
        },
      });
      this.trackingQueue.on('error', () => {
        // Non-fatal when Redis unavailable
      });

      this.trackingWorker = new Worker<CourierTrackingJobData>(
        COURIER_TRACKING_QUEUE,
        async (job: Job<CourierTrackingJobData>) => {
          await this.processTrackingJob(job.name, job.data);
        },
        { connection, concurrency: 2 },
      );
      this.trackingWorker.on('error', (err) => {
        this.logger.warn({ err: err.message }, 'Courier tracking BullMQ worker warning');
      });

      void this.trackingQueue
        .upsertJobScheduler(
          'courier-tracking-periodic-poll',
          { every: COURIER_POLL_INTERVAL_MINUTES * 60 * 1000 },
          {
            name: 'shipment.poll_tracking',
            data: {},
            opts: {
              removeOnComplete: 50,
              removeOnFail: 50,
            },
          },
        )
        .catch(() => {
          // Ignore scheduler error if Redis offline
        });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Failed initializing courier workers',
      );
    }
  }

  async processBookingJob(jobName: string, data: CourierBookingJobData): Promise<boolean> {
    if (!this.pool) {
      return false;
    }

    if (jobName === 'shipment.reconcile' && data.shipmentId) {
      return this.reconcileUnknownShipment(data.tenantId, data.shipmentId);
    }

    if (jobName === 'shipment.book' && data.orderId && data.courierAccountId) {
      return this.bookSingleFromQueue(data);
    }

    return true;
  }

  async processTrackingJob(_jobName: string, data: CourierTrackingJobData): Promise<number> {
    if (!this.pool) {
      return 0;
    }

    const client = await this.pool.connect();
    try {
      await client.query("SELECT set_config('app.bypass_rls', 'true', false)");
      const res = await client.query<{
        id: string;
        tenant_id: string;
        external_shipment_id: string;
        status: string;
        provider_code: string;
        supports_api_booking: boolean;
        encrypted_credentials: string | null;
      }>(
        `SELECT s.id, s.tenant_id, s.external_shipment_id, s.status,
                cp.code AS provider_code, cp.supports_api_booking, ca.encrypted_credentials
         FROM shipments s
         JOIN courier_providers cp ON cp.id = s.courier_provider_id
         LEFT JOIN courier_accounts ca ON ca.id = s.courier_account_id
         WHERE s.external_shipment_id IS NOT NULL
           AND cp.supports_api_booking = true
           AND s.status IN ('BOOKED','PICKED_UP','IN_TRANSIT','OUT_FOR_DELIVERY','FAILED_ATTEMPT','RTO_INITIATED')
           ${data.tenantId ? 'AND s.tenant_id = $1' : ''}
         ORDER BY COALESCE(s.last_synced_at, s.created_at) ASC
         LIMIT 50`,
        data.tenantId ? [data.tenantId] : [],
      );

      let syncedCount = 0;
      for (const row of res.rows) {
        try {
          const creds = row.encrypted_credentials
            ? (JSON.parse(
                decryptAesEnvelope(row.encrypted_credentials, this.env.CREDENTIALS_MASTER_KEY_V1),
              ) as Record<string, string>)
            : null;

          let rawStatus: string | null = null;
          const steadfast =
            row.provider_code === 'STEADFAST'
              ? resolveSteadfastCredentials(creds, this.env)
              : null;
          if (steadfast) {
            const r = await fetch(
              `${steadfast.baseUrl}/status_by_cid/${encodeURIComponent(row.external_shipment_id)}`,
              {
                headers: { 'Api-Key': steadfast.apiKey, 'Secret-Key': steadfast.secretKey },
                signal: AbortSignal.timeout(8000),
              },
            );
            if (r.ok) {
              const json = (await r.json()) as Record<string, unknown>;
              rawStatus =
                typeof json.delivery_status === 'string'
                  ? json.delivery_status
                  : typeof json.status === 'string'
                    ? json.status
                    : null;
            }
          } else if (row.provider_code === 'PATHAO') {
            const pathaoClientId = creds?.clientId || this.env.PATHAO_CLIENT_ID || '';
            const pathaoClientSecret = creds?.clientSecret || this.env.PATHAO_CLIENT_SECRET || '';
            const pathaoUsername = creds?.username || this.env.PATHAO_USERNAME || '';
            const pathaoPassword = creds?.password || this.env.PATHAO_PASSWORD || '';
            const pathaoBaseUrl = (creds?.baseUrl || this.env.PATHAO_BASE_URL || 'https://api-hermes.pathao.com').replace(/\/+$/, '');
            if (pathaoClientId && pathaoClientSecret && pathaoUsername && pathaoPassword) {
              try {
                const tokenRes = await fetch(`${pathaoBaseUrl}/aladdin/api/v1/issue-token`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json', accept: 'application/json' },
                  body: JSON.stringify({
                    client_id: pathaoClientId,
                    client_secret: pathaoClientSecret,
                    username: pathaoUsername,
                    password: pathaoPassword,
                    grant_type: 'password',
                  }),
                  signal: AbortSignal.timeout(10000),
                });
                if (tokenRes.ok) {
                  const tokenJson = (await tokenRes.json()) as Record<string, unknown>;
                  const accessToken = typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
                  if (accessToken) {
                    const orderRes = await fetch(
                      `${pathaoBaseUrl}/aladdin/api/v1/orders/${encodeURIComponent(row.external_shipment_id)}/info`,
                      {
                        method: 'GET',
                        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
                        signal: AbortSignal.timeout(8000),
                      },
                    );
                    if (orderRes.ok) {
                      const orderJson = (await orderRes.json()) as Record<string, unknown>;
                      const data = orderJson.data && typeof orderJson.data === 'object'
                        ? (orderJson.data as Record<string, unknown>)
                        : orderJson;
                      rawStatus =
                        typeof data.order_status === 'string'
                          ? data.order_status
                          : typeof data.order_status_slug === 'string'
                            ? data.order_status_slug
                            : null;
                    }
                  }
                }
              } catch {
                // Pathao API unreachable — will retry on next poll cycle
              }
            }
          }

          if (!rawStatus) {
            await client.query(`UPDATE shipments SET last_synced_at = NOW() WHERE id = $1`, [
              row.id,
            ]);
            continue;
          }

          const normalized = normalizeCourierStatus(
            row.provider_code as CourierProviderCode,
            rawStatus,
          );
          if (normalized !== row.status && normalized !== 'UNKNOWN') {
            await client.query('BEGIN');
            await this.applyStatusChange(
              client,
              row.tenant_id,
              row.id,
              rawStatus,
              normalized,
              `Background tracking sync (${row.provider_code})`,
              'POLL',
            );
            await client.query('COMMIT');
            syncedCount += 1;
          } else {
            await client.query(`UPDATE shipments SET last_synced_at = NOW() WHERE id = $1`, [
              row.id,
            ]);
          }
        } catch {
          // Continue remaining shipments if single poll fails
        }
      }
      return syncedCount;
    } finally {
      await client.query("SELECT set_config('app.bypass_rls', 'false', false)").catch(() => {});
      client.release();
    }
  }

  private async reconcileUnknownShipment(tenantId: string, shipmentId: string): Promise<boolean> {
    if (!this.pool) {
      return false;
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const rowRes = await client.query<{
        id: string;
        status: string;
        order_number: string;
        provider_code: string;
        encrypted_credentials: string | null;
      }>(
        `SELECT s.id, s.status, o.order_number, cp.code AS provider_code, ca.encrypted_credentials
         FROM shipments s
         JOIN orders o ON o.id = s.order_id
         JOIN courier_providers cp ON cp.id = s.courier_provider_id
         LEFT JOIN courier_accounts ca ON ca.id = s.courier_account_id
         WHERE s.tenant_id = $1 AND s.id = $2
         LIMIT 1`,
        [tenantId, shipmentId],
      );
      const row = rowRes.rows[0];
      if (!row || row.status !== 'UNKNOWN') {
        await client.query('ROLLBACK');
        return false;
      }

      if (row.provider_code === 'STEADFAST') {
        const creds = row.encrypted_credentials
          ? (JSON.parse(
              decryptAesEnvelope(row.encrypted_credentials, this.env.CREDENTIALS_MASTER_KEY_V1),
            ) as Record<string, string>)
          : null;
        const steadfast = resolveSteadfastCredentials(creds, this.env);
        if (steadfast) {
          try {
            const resp = await fetch(
              `${steadfast.baseUrl}/status_by_invoice/${encodeURIComponent(row.order_number)}`,
              {
                headers: { 'Api-Key': steadfast.apiKey, 'Secret-Key': steadfast.secretKey },
                signal: AbortSignal.timeout(8000),
              },
            );
            if (resp.ok) {
              const json = (await resp.json()) as Record<string, unknown>;
              const cid = json.consignment_id ? String(json.consignment_id) : null;
              const rawStatus = json.delivery_status ? String(json.delivery_status) : 'in_review';
              if (cid) {
                await client.query(
                  `UPDATE shipments SET external_shipment_id = $2, tracking_number = COALESCE($3, $2), reconciliation_required = false WHERE id = $1`,
                  [row.id, cid, json.tracking_code ? String(json.tracking_code) : cid],
                );
                await this.applyStatusChange(
                  client,
                  tenantId,
                  row.id,
                  rawStatus,
                  normalizeCourierStatus('STEADFAST', rawStatus),
                  `Worker reconciled consignment ${cid} via invoice ${row.order_number}`,
                  'POLL',
                );
                await client.query('COMMIT');
                return true;
              }
            }
          } catch {
            // Keep UNKNOWN if provider still unreachable
          }
        }
      }

      await client.query('COMMIT');
      return false;
    } catch {
      await client.query('ROLLBACK').catch(() => {});
      return false;
    } finally {
      client.release();
    }
  }

  private async bookSingleFromQueue(data: CourierBookingJobData): Promise<boolean> {
    if (!this.pool || !data.orderId || !data.courierAccountId) {
      return false;
    }

    const lockKey = `${COURIER_BOOKING_LOCK_PREFIX}${data.orderId}`;
    const lockToken = randomUUID();
    let locked = false;
    if (this.redisClient && this.redisClient.status === 'ready') {
      const ok = await this.redisClient.set(
        lockKey,
        lockToken,
        'PX',
        COURIER_BOOKING_LOCK_TTL_MS,
        'NX',
      );
      locked = ok === 'OK';
      if (!locked) {
        return false;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const orderRes = await client.query<{
        id: string;
        order_number: string;
        status: string;
        cod_collectible_minor: string;
        created_by: string;
      }>(
        `SELECT id, order_number, status, cod_collectible_minor, created_by
         FROM orders WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [data.tenantId, data.orderId],
      );
      const order = orderRes.rows[0];
      if (!order || order.status !== 'READY_TO_SHIP') {
        await client.query('ROLLBACK');
        return false;
      }

      const activeRes = await client.query<{ id: string }>(
        `SELECT id FROM shipments WHERE tenant_id = $1 AND order_id = $2 AND shipment_direction = 'OUTBOUND' AND status <> 'CANCELLED' LIMIT 1`,
        [data.tenantId, order.id],
      );
      if (activeRes.rows[0]) {
        await client.query('ROLLBACK');
        return false;
      }

      const accRes = await client.query<{
        id: string;
        provider_id: string;
        provider_code: string;
      }>(
        `SELECT ca.id, cp.id AS provider_id, cp.code AS provider_code
         FROM courier_accounts ca
         JOIN courier_providers cp ON cp.id = ca.provider_id
         WHERE ca.tenant_id = $1 AND ca.id = $2 LIMIT 1`,
        [data.tenantId, data.courierAccountId],
      );
      const acc = accRes.rows[0];
      if (!acc) {
        await client.query('ROLLBACK');
        return false;
      }

      const shipmentId = randomUUID();
      const idemp = data.batchId ? `bulk:${data.batchId}:${order.id}` : `worker:${shipmentId}`;
      const isManual = acc.provider_code === 'MANUAL';
      const tracking = isManual
        ? `MAN-${order.order_number}-${shipmentId.replace(/-/g, '').slice(0, 8).toUpperCase()}`
        : null;
      const initialStatus: ShipmentStatus = isManual ? 'BOOKED' : 'UNKNOWN';

      await client.query(
        `INSERT INTO shipments (id, tenant_id, order_id, courier_provider_id, courier_account_id, shipment_direction, external_shipment_id, tracking_number, idempotency_key, status, cod_amount_minor, reconciliation_required, last_synced_at, created_by)
         VALUES ($1, $2, $3, $4, $5, 'OUTBOUND', $6, $6, $7, $8, $9, $10, NOW(), $11)
         ON CONFLICT DO NOTHING`,
        [
          shipmentId,
          data.tenantId,
          order.id,
          acc.provider_id,
          acc.id,
          tracking,
          idemp,
          initialStatus,
          Number(order.cod_collectible_minor),
          !isManual,
          data.actorUserId ?? order.created_by,
        ],
      );

      if (isManual) {
        await this.applyStatusChange(
          client,
          data.tenantId,
          shipmentId,
          'booked',
          'BOOKED',
          `Bulk booked via Manual Courier (${tracking})`,
          'MANUAL',
        );
      } else {
        await client.query(
          `INSERT INTO shipment_events (tenant_id, shipment_id, raw_status, normalized_status, description, occurred_at, source)
           VALUES ($1, $2, 'queued_bulk_check', 'UNKNOWN', 'Queued courier batch booking awaiting provider sync', NOW(), 'POLL')`,
          [data.tenantId, shipmentId],
        );
      }

      await client.query('COMMIT');
      return true;
    } catch {
      await client.query('ROLLBACK').catch(() => {});
      return false;
    } finally {
      client.release();
      if (locked && this.redisClient && this.redisClient.status === 'ready') {
        const lua = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
        await this.redisClient.eval(lua, 1, lockKey, lockToken).catch(() => {});
      }
    }
  }

  private async applyStatusChange(
    client: import('pg').PoolClient,
    tenantId: string,
    shipmentId: string,
    rawStatus: string,
    normalizedStatus: ShipmentStatus,
    description: string,
    source: 'WEBHOOK' | 'POLL' | 'MANUAL',
  ): Promise<void> {
    const sRes = await client.query<{ order_id: string; status: string }>(
      `UPDATE shipments SET status = $2, last_synced_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING order_id, status`,
      [shipmentId, normalizedStatus],
    );
    const updated = sRes.rows[0];
    if (!updated) {
      return;
    }

    await client.query(
      `INSERT INTO shipment_events (tenant_id, shipment_id, raw_status, normalized_status, description, occurred_at, source)
       VALUES ($1, $2, $3, $4, $5, NOW(), $6)`,
      [tenantId, shipmentId, rawStatus, normalizedStatus, description, source],
    );

    const targetOrder = resolveOrderStatusFromShipment(normalizedStatus);
    if (targetOrder) {
      const oRes = await client.query<{
        id: string;
        status: string;
        customer_id: string;
        created_by: string;
      }>(`SELECT id, status, customer_id, created_by FROM orders WHERE id = $1 FOR UPDATE`, [
        updated.order_id,
      ]);
      const ord = oRes.rows[0];
      if (ord && ord.status !== targetOrder && ord.status !== 'RETURNED' && ord.status !== 'CANCELLED') {
        await client.query(`UPDATE orders SET status = $2, updated_at = NOW() WHERE id = $1`, [
          ord.id,
          targetOrder,
        ]);
        await client.query(
          `INSERT INTO order_status_history (tenant_id, order_id, from_status, to_status, changed_by, reason)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [tenantId, ord.id, ord.status, targetOrder, ord.created_by, description],
        );
        if (targetOrder === 'RETURNED') {
          await client.query(
            `UPDATE customers SET rto_count = rto_count + 1, updated_at = NOW() WHERE id = $1`,
            [ord.customer_id],
          );
        }
      }
    }

    this.emitter?.to(`tenant:${tenantId}`).emit(REALTIME_EVENTS.COURIER_STATUS_CHANGED, {
      tenantId,
      shipmentId,
      status: normalizedStatus,
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.bookingWorker) {
      await this.bookingWorker.close().catch(() => {});
    }
    if (this.trackingWorker) {
      await this.trackingWorker.close().catch(() => {});
    }
    if (this.trackingQueue) {
      await this.trackingQueue.close().catch(() => {});
    }
    if (this.redisClient) {
      this.redisClient.disconnect();
    }
    if (this.pool) {
      await this.pool.end();
    }
  }
}
