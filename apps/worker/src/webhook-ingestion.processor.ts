import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { parseWorkerEnv, type WorkerEnv } from '@operix/config';
import {
  maskBdPhone,
  tryNormalizeBdPhone,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type MessageDto,
  type NormalizedMetaExtractedItem,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { pino } from 'pino';
import { computeTenantPhoneBlindIndex, encryptAesGcmEnvelope } from './worker-crypto.util.js';

export const WEBHOOK_INGESTION_QUEUE = 'webhook-ingestion' as const;

export interface WebhookIngestionJobData {
  outboxEventId: string;
  tenantId: string | null;
  aggregateType: string;
  aggregateId: string;
  payload: {
    webhookEventId: string;
    tenantId: string;
    item: NormalizedMetaExtractedItem;
  };
}

@Injectable()
export class WebhookIngestionProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly logger = pino({ level: this.env.LOG_LEVEL, name: 'operix-webhook-ingestion' });
  private pool: Pool | null = null;
  private redisClient: Redis | null = null;
  private emitter: Emitter | null = null;
  private worker: Worker | null = null;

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
        // Best-effort realtime broadcast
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
      this.worker = new Worker(
        WEBHOOK_INGESTION_QUEUE,
        async (job) => {
          await this.processWebhookJob(job.data as WebhookIngestionJobData);
        },
        {
          connection: {
            url: this.env.REDIS_URL,
            maxRetriesPerRequest: null,
            enableOfflineQueue: false,
          },
          concurrency: 10,
        },
      );
      this.worker.on('error', (err) => {
        this.logger.warn({ err: err.message }, 'WebhookIngestionProcessor BullMQ error');
      });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Failed to start WebhookIngestionProcessor worker',
      );
    }
  }

  async processWebhookJob(data: WebhookIngestionJobData): Promise<boolean> {
    if (!this.pool || !data.payload?.webhookEventId || !data.payload?.item) {
      return false;
    }

    const { webhookEventId, item } = data.payload;
    const emitter = await this.ensureEmitter();

    if (item.kind === 'INBOUND_EVENT') {
      const evt = item.event;
      const client = await this.pool.connect();
      let emittedDto: { tenantId: string; conversationId: string; message: MessageDto } | null = null;

      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);

        const connRes = await client.query<{ id: string; tenant_id: string }>(
          `SELECT id, tenant_id FROM channel_connections WHERE channel = $1 AND external_account_id = $2 LIMIT 1`,
          [evt.channel, evt.externalAccountId],
        );
        const conn = connRes.rows[0];
        if (!conn) {
          await client.query(
            `UPDATE webhook_events SET status = 'FAILED', error_message = $2, processed_at = NOW() WHERE id = $1`,
            [webhookEventId, `Missing channel_connection (${evt.channel}, ${evt.externalAccountId})`],
          );
          await client.query('COMMIT');
          return false;
        }

        // Resolve or create customer identity + customer profile
        const existingId = await client.query<{ customer_id: string }>(
          `SELECT customer_id FROM customer_identities WHERE tenant_id = $1 AND channel = $2 AND external_user_id = $3 LIMIT 1`,
          [conn.tenant_id, evt.channel, evt.externalUserId],
        );

        let customerId = existingId.rows[0]?.customer_id;
        if (!customerId) {
          const normPhone = evt.senderPhone ? tryNormalizeBdPhone(evt.senderPhone) : null;
          const phoneHash = normPhone
            ? computeTenantPhoneBlindIndex(conn.tenant_id, normPhone, this.env.BLIND_INDEX_PEPPER)
            : null;

          if (phoneHash) {
            const byPhone = await client.query<{ id: string }>(
              `SELECT id FROM customers WHERE tenant_id = $1 AND phone_search_hash = $2 AND deleted_at IS NULL LIMIT 1`,
              [conn.tenant_id, phoneHash],
            );
            customerId = byPhone.rows[0]?.id;
          }

          if (!customerId) {
            const createdCust = await client.query<{ id: string }>(
              `INSERT INTO customers (tenant_id, display_name, primary_phone_encrypted, phone_masked, phone_search_hash)
               VALUES ($1, $2, $3, $4, $5) RETURNING id`,
              [
                conn.tenant_id,
                evt.senderDisplayName?.trim() || `Customer (${evt.channel})`,
                normPhone ? encryptAesGcmEnvelope(normPhone, this.env.PII_ENCRYPTION_KEY_V1) : null,
                normPhone ? maskBdPhone(normPhone) : null,
                phoneHash,
              ],
            );
            customerId = createdCust.rows[0]?.id;
          }

          if (customerId) {
            await client.query(
              `INSERT INTO customer_identities (tenant_id, customer_id, channel, external_user_id, display_name, avatar_url)
               VALUES ($1, $2, $3, $4, $5, $6)
               ON CONFLICT (tenant_id, channel, external_user_id) DO NOTHING`,
              [
                conn.tenant_id,
                customerId,
                evt.channel,
                evt.externalUserId,
                evt.senderDisplayName ?? null,
                evt.senderAvatarUrl ?? null,
              ],
            );
          }
        }

        const occurredAt = new Date(evt.occurredAt);
        const existingConvo = await client.query<{ id: string; status: string; unread_count: number }>(
          `SELECT id, status, unread_count FROM conversations WHERE tenant_id = $1 AND channel_connection_id = $2 AND external_thread_id = $3 LIMIT 1`,
          [conn.tenant_id, conn.id, evt.externalThreadId],
        );

        let conversationId = existingConvo.rows[0]?.id;
        if (!conversationId) {
          const createdConvo = await client.query<{ id: string }>(
            `INSERT INTO conversations (tenant_id, channel_connection_id, customer_id, external_thread_id, status, unread_count, last_message_preview, last_customer_message_at, last_message_at)
             VALUES ($1, $2, $3, $4, 'OPEN', $5, $6, $7, $7)
             RETURNING id`,
            [
              conn.tenant_id,
              conn.id,
              customerId,
              evt.externalThreadId,
              evt.eventType === 'MESSAGE_RECEIVED' ? 1 : 0,
              evt.body?.slice(0, 280) ?? null,
              occurredAt,
            ],
          );
          conversationId = createdConvo.rows[0]?.id;
        }

        if (conversationId) {
          const insertedMsg = await client.query<{
            id: string;
            created_at: Date;
          }>(
            `INSERT INTO messages (tenant_id, conversation_id, external_message_id, direction, sender_type, message_type, body, delivery_status, delivered_at, provider_payload, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'DELIVERED', $8, $9::jsonb, $8)
             ON CONFLICT DO NOTHING
             RETURNING id, created_at`,
            [
              conn.tenant_id,
              conversationId,
              evt.externalMessageId ?? null,
              evt.eventType === 'ECHO' ? 'OUTBOUND' : 'INBOUND',
              evt.eventType === 'ECHO' ? 'AGENT' : 'CUSTOMER',
              evt.messageType,
              evt.body ?? null,
              occurredAt,
              JSON.stringify(evt.rawSanitized ?? {}),
            ],
          );

          const msgRow = insertedMsg.rows[0];
          if (msgRow && evt.eventType === 'MESSAGE_RECEIVED') {
            await client.query(
              `UPDATE conversations
               SET status = CASE WHEN status IN ('RESOLVED', 'ARCHIVED') THEN 'OPEN' ELSE status END,
                   resolved_at = CASE WHEN status IN ('RESOLVED', 'ARCHIVED') THEN NULL ELSE resolved_at END,
                   unread_count = unread_count + 1,
                   last_customer_message_at = $2,
                   last_message_at = $2,
                   last_message_preview = COALESCE($3, last_message_preview),
                   updated_at = NOW()
               WHERE id = $1`,
              [conversationId, occurredAt, evt.body?.slice(0, 280) ?? null],
            );

            emittedDto = {
              tenantId: conn.tenant_id,
              conversationId,
              message: {
                id: msgRow.id,
                tenantId: conn.tenant_id,
                conversationId,
                externalMessageId: evt.externalMessageId ?? null,
                direction: 'INBOUND',
                senderType: 'CUSTOMER',
                messageType: evt.messageType,
                body: evt.body ?? null,
                replyToMessageId: null,
                deliveryStatus: 'DELIVERED',
                sentByUserId: null,
                sentByUserName: null,
                providerErrorCode: null,
                providerErrorMessage: null,
                attachments: [],
                sentAt: null,
                deliveredAt: occurredAt.toISOString(),
                readAt: null,
                createdAt: msgRow.created_at.toISOString(),
              },
            };
          }
        }

        await client.query(
          `UPDATE webhook_events SET status = 'PROCESSED', processed_at = NOW(), error_message = NULL WHERE id = $1`,
          [webhookEventId],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        client.release();
        throw err;
      }
      client.release();

      if (emittedDto && emitter) {
        emitter
          .to([
            `tenant:${emittedDto.tenantId}:inbox`,
            `tenant:${emittedDto.tenantId}:conversation:${emittedDto.conversationId}`,
          ])
          .emit(REALTIME_EVENTS.MESSAGE_RECEIVED, emittedDto);
      }

      return true;
    }

    // STATUS_RECEIPT handling
    const client = await this.pool.connect();
    const emittedStatuses: Array<{
      tenantId: string;
      conversationId: string;
      messageId: string;
      deliveryStatus: typeof item.deliveryStatus;
      externalMessageId: string | null;
      providerErrorCode: string | null;
      providerErrorMessage: string | null;
      sentAt: string | null;
    }> = [];

    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);

      const connRes = await client.query<{ id: string; tenant_id: string }>(
        `SELECT id, tenant_id FROM channel_connections WHERE channel = $1 AND external_account_id = $2 LIMIT 1`,
        [item.channel, item.externalAccountId],
      );
      const conn = connRes.rows[0];
      const isDelivered = item.deliveryStatus === 'DELIVERED';
      const isRead = item.deliveryStatus === 'READ';
      if (conn && item.targetExternalMessageIds.length > 0) {
        const res = await client.query<{
          id: string;
          conversation_id: string;
          external_message_id: string | null;
          sent_at: Date | null;
        }>(
          `UPDATE messages
           SET delivery_status = $2,
               delivered_at = CASE WHEN $6::boolean THEN NOW() ELSE delivered_at END,
               read_at = CASE WHEN $7::boolean THEN NOW() ELSE read_at END,
               provider_error_code = COALESCE($3::varchar(80), provider_error_code),
               provider_error_message = COALESCE($4::text, provider_error_message)
           WHERE tenant_id = $1 AND external_message_id = ANY($5::text[])
           RETURNING id, conversation_id, external_message_id, sent_at`,
          [
            conn.tenant_id,
            item.deliveryStatus,
            item.providerErrorCode,
            item.providerErrorMessage,
            item.targetExternalMessageIds,
            isDelivered,
            isRead,
          ],
        );
        for (const r of res.rows) {
          emittedStatuses.push({
            tenantId: conn.tenant_id,
            conversationId: r.conversation_id,
            messageId: r.id,
            deliveryStatus: item.deliveryStatus,
            externalMessageId: r.external_message_id,
            providerErrorCode: item.providerErrorCode,
            providerErrorMessage: item.providerErrorMessage,
            sentAt: r.sent_at?.toISOString() ?? null,
          });
        }
      } else if (conn && isRead && item.watermarkMs && item.externalThreadId) {
        const convoRes = await client.query<{ id: string }>(
          `SELECT id FROM conversations WHERE tenant_id = $1 AND channel_connection_id = $2 AND external_thread_id = $3 LIMIT 1`,
          [conn.tenant_id, conn.id, item.externalThreadId],
        );
        const convoId = convoRes.rows[0]?.id;
        if (convoId) {
          const watermarkDate = new Date(item.watermarkMs);
          const res = await client.query<{
            id: string;
            conversation_id: string;
            external_message_id: string | null;
            sent_at: Date | null;
          }>(
            `UPDATE messages
             SET delivery_status = 'READ',
                 read_at = NOW()
             WHERE tenant_id = $1
               AND conversation_id = $2
               AND direction = 'OUTBOUND'
               AND delivery_status IN ('SENT', 'DELIVERED')
               AND created_at <= $3::timestamptz
             RETURNING id, conversation_id, external_message_id, sent_at`,
            [conn.tenant_id, convoId, watermarkDate],
          );
          for (const r of res.rows) {
            emittedStatuses.push({
              tenantId: conn.tenant_id,
              conversationId: r.conversation_id,
              messageId: r.id,
              deliveryStatus: 'READ',
              externalMessageId: r.external_message_id,
              providerErrorCode: item.providerErrorCode,
              providerErrorMessage: item.providerErrorMessage,
              sentAt: r.sent_at?.toISOString() ?? null,
            });
          }
        }
      }

      await client.query(
        `UPDATE webhook_events SET status = 'PROCESSED', processed_at = NOW(), error_message = NULL WHERE id = $1`,
        [webhookEventId],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      client.release();
      throw err;
    }
    client.release();

    if (emitter) {
      for (const st of emittedStatuses) {
        emitter
          .to([`tenant:${st.tenantId}:inbox`, `tenant:${st.tenantId}:conversation:${st.conversationId}`])
          .emit(REALTIME_EVENTS.MESSAGE_STATUS_CHANGED, st);
      }
    }

    return true;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.redisClient) {
      this.redisClient.disconnect();
      this.redisClient = null;
      this.emitter = null;
    }
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
      this.pool = null;
    }
  }
}
