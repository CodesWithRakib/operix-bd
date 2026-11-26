import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { parseWorkerEnv, type WorkerEnv } from '@operix/config';
import {
  buildMetaGraphOutboundRequest,
  classifyMetaGraphResponse,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  WIDGET_NAMESPACE,
  WIDGET_REALTIME_EVENTS,
  widgetConversationRoom,
  type ChannelType,
  type DeliveryStatus,
  type InboxMessageStatusRealtimePayload,
  type MessageType,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { pino } from 'pino';
import { decryptAesGcmEnvelope } from './worker-crypto.util.js';

export const MESSAGE_OUTBOUND_QUEUE = 'message-outbound' as const;

export interface OutboundRelayJobData {
  outboxEventId: string;
  tenantId: string | null;
  aggregateType: string;
  aggregateId: string;
  payload: {
    messageId: string;
    tenantId: string;
    conversationId: string;
    channelConnectionId: string;
    channel: ChannelType;
    externalAccountId: string;
    externalThreadId: string;
    messageType: string;
    body: string | null;
    templateName?: string | null;
    templateVars?: Record<string, string> | null;
    useHumanAgentTag?: boolean;
    attachments?: Array<{
      objectKey: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      signedUrl?: string;
    }>;
  };
}

@Injectable()
export class MessageOutboundProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly logger = pino({ level: this.env.LOG_LEVEL, name: 'operix-message-outbound' });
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

    try {
      const redis = new Redis(this.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times <= 1 ? 100 : null),
      });
      redis.on('error', () => {
        // Best-effort realtime notification
      });
      await redis.connect();
      this.redisClient = redis;
      this.emitter = new Emitter(redis).of(REALTIME_NAMESPACE) as unknown as Emitter;
    } catch {
      this.logger.warn('Redis unavailable for Socket.IO emitter in MessageOutboundProcessor');
    }

    this.startBullWorker();
  }

  private startBullWorker(): void {
    try {
      this.worker = new Worker(
        MESSAGE_OUTBOUND_QUEUE,
        async (job) => {
          const data = job.data as OutboundRelayJobData;
          await this.processOutboundJob(data);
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
        this.logger.warn({ err: err.message }, 'MessageOutboundProcessor BullMQ worker error');
      });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Failed to start MessageOutboundProcessor BullMQ worker',
      );
    }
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
        // Ignored
      });
      await redis.connect();
      this.redisClient = redis;
      this.emitter = new Emitter(redis).of(REALTIME_NAMESPACE) as unknown as Emitter;
      return this.emitter;
    } catch {
      return null;
    }
  }

  private async emitStatus(payload: InboxMessageStatusRealtimePayload): Promise<void> {
    const emitter = await this.ensureEmitter();
    if (!emitter) {
      return;
    }
    const rooms = [
      `tenant:${payload.tenantId}:inbox`,
      `tenant:${payload.tenantId}:conversation:${payload.conversationId}`,
    ];
    emitter.to(rooms).emit(REALTIME_EVENTS.MESSAGE_STATUS_CHANGED, payload);
  }

  private async emitWidgetMessage(data: {
    tenantId: string;
    conversationId: string;
    messageId: string;
    body: string | null;
    sentAt: string | null;
  }): Promise<void> {
    await this.ensureEmitter();
    if (!this.redisClient) {
      return;
    }
    const widgetEmitter = new Emitter(this.redisClient).of(WIDGET_NAMESPACE) as unknown as Emitter;
    widgetEmitter
      .to(widgetConversationRoom(data.tenantId, data.conversationId))
      .emit(WIDGET_REALTIME_EVENTS.MESSAGE_RECEIVED, {
        conversationId: data.conversationId,
        message: {
          id: data.messageId,
          conversationId: data.conversationId,
          direction: 'OUTBOUND',
          senderType: 'AGENT',
          body: data.body,
          deliveryStatus: 'SENT',
          createdAt: data.sentAt ?? new Date().toISOString(),
        },
      });
  }

  private runLoopbackDispatch(data: OutboundRelayJobData['payload']): {
    deliveryStatus: Extract<DeliveryStatus, 'SENT' | 'FAILED' | 'UNKNOWN'>;
    externalMessageId: string | null;
    providerErrorCode: string | null;
    providerErrorMessage: string | null;
    providerPayload: Record<string, unknown>;
    tokenExpired: boolean;
  } {
    const isNonProd = this.env.NODE_ENV !== 'production';
    const text = data.body ?? '';

    if (isNonProd && text.includes('[SIMULATE_TIMEOUT]')) {
      return {
        deliveryStatus: 'UNKNOWN',
        externalMessageId: null,
        providerErrorCode: 'PROVIDER_TIMEOUT',
        providerErrorMessage: 'Loopback simulated provider timeout; reconcile or retry safely.',
        providerPayload: { adapter: 'LOOPBACK', simulated: 'TIMEOUT' },
        tokenExpired: false,
      };
    }

    if (isNonProd && text.includes('[SIMULATE_FAIL]')) {
      return {
        deliveryStatus: 'FAILED',
        externalMessageId: null,
        providerErrorCode: 'LOOPBACK_SIMULATED_ERROR',
        providerErrorMessage: 'Loopback simulated delivery rejection for testing retry flow.',
        providerPayload: { adapter: 'LOOPBACK', simulated: 'FAIL' },
        tokenExpired: false,
      };
    }

    const prefixMap: Record<ChannelType, string> = {
      MESSENGER: 'mid.loopback',
      INSTAGRAM: 'igmid.loopback',
      WHATSAPP: 'wamid.loopback',
      WEBSITE_CHAT: 'webmid.loopback',
    };

    return {
      deliveryStatus: 'SENT',
      externalMessageId: `${prefixMap[data.channel]}.${randomUUID()}`,
      providerErrorCode: null,
      providerErrorMessage: null,
      providerPayload: {
        adapter: 'LOOPBACK',
        channel: data.channel,
        attachmentCount: data.attachments?.length ?? 0,
        dispatchedAt: new Date().toISOString(),
      },
      tokenExpired: false,
    };
  }

  private async loadChannelDispatchContext(
    channelConnectionId: string,
    tenantId: string,
  ): Promise<{ status: string; encryptedTokenPayload: string | null } | null> {
    if (!this.pool) {
      return null;
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);
      const res = await client.query<{ status: string; encrypted_token_payload: string | null }>(
        `SELECT cc.status, cr.encrypted_token_payload
         FROM channel_connections cc
         LEFT JOIN channel_credentials cr ON cr.id = cc.credential_id
         WHERE cc.id = $1 AND cc.tenant_id = $2
         LIMIT 1`,
        [channelConnectionId, tenantId],
      );
      await client.query('COMMIT');
      const row = res.rows[0];
      return row
        ? { status: row.status, encryptedTokenPayload: row.encrypted_token_payload }
        : null;
    } catch (err: unknown) {
      await client.query('ROLLBACK').catch(() => undefined);
      const pgCode = (err as { code?: string } | null)?.code;
      if (pgCode === '42P01') {
        return null;
      }
      throw err;
    } finally {
      client.release();
    }
  }

  private async dispatchMessage(
    data: OutboundRelayJobData['payload'],
    fetchImpl: typeof fetch,
  ): Promise<{
    deliveryStatus: Extract<DeliveryStatus, 'SENT' | 'FAILED' | 'UNKNOWN'>;
    externalMessageId: string | null;
    providerErrorCode: string | null;
    providerErrorMessage: string | null;
    providerPayload: Record<string, unknown>;
    tokenExpired: boolean;
  }> {
    const connCtx = await this.loadChannelDispatchContext(data.channelConnectionId, data.tenantId);
    if (connCtx && (connCtx.status === 'DISCONNECTED' || connCtx.status === 'EXPIRED')) {
      return {
        deliveryStatus: 'FAILED',
        externalMessageId: null,
        providerErrorCode:
          connCtx.status === 'EXPIRED' ? 'CHANNEL_TOKEN_EXPIRED' : 'CHANNEL_DISCONNECTED',
        providerErrorMessage:
          'Channel connection is not active. Please reconnect the channel before retrying.',
        providerPayload: { adapter: 'META_GRAPH_API', channelStatus: connCtx.status },
        tokenExpired: false,
      };
    }

    if (
      connCtx?.encryptedTokenPayload &&
      (data.channel === 'MESSENGER' || data.channel === 'INSTAGRAM' || data.channel === 'WHATSAPP')
    ) {
      const decrypted = JSON.parse(
        decryptAesGcmEnvelope(connCtx.encryptedTokenPayload, this.env.CREDENTIALS_MASTER_KEY_V1),
      ) as { accessToken?: string };
      const accessToken = decrypted.accessToken ?? '';

      if (accessToken && !accessToken.startsWith('sandbox_')) {
        const spec = buildMetaGraphOutboundRequest({
          channel: data.channel,
          graphVersion: this.env.META_GRAPH_API_VERSION || 'v26.0',
          externalAccountId: data.externalAccountId,
          externalThreadId: data.externalThreadId,
          messageType: data.messageType as MessageType,
          body: data.body,
          attachmentUrl: data.attachments?.[0]?.signedUrl ?? null,
          templateName: data.templateName ?? null,
          templateVars: data.templateVars ?? null,
          useHumanAgentTag: Boolean(data.useHumanAgentTag),
        });

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
          const response = await fetchImpl(spec.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(spec.body),
            signal: controller.signal,
          });

          const rawText = await response.text();
          let parsed: unknown = null;
          try {
            parsed = rawText ? (JSON.parse(rawText) as unknown) : null;
          } catch {
            parsed = { rawText };
          }

          const classified = classifyMetaGraphResponse(response.status, parsed);
          return {
            deliveryStatus: classified.deliveryStatus,
            externalMessageId: classified.externalMessageId,
            providerErrorCode: classified.errorCode,
            providerErrorMessage: classified.errorMessage,
            providerPayload:
              typeof parsed === 'object' && parsed !== null
                ? (parsed as Record<string, unknown>)
                : { status: response.status },
            tokenExpired: classified.tokenExpired,
          };
        } catch (err) {
          return {
            deliveryStatus: 'UNKNOWN',
            externalMessageId: null,
            providerErrorCode: 'PROVIDER_TIMEOUT',
            providerErrorMessage:
              err instanceof Error ? err.message : 'Meta Graph API request timed out.',
            providerPayload: { adapter: 'META_GRAPH_API' },
            tokenExpired: false,
          };
        } finally {
          clearTimeout(timer);
        }
      }
    }

    return this.runLoopbackDispatch(data);
  }

  async processOutboundJob(
    data: OutboundRelayJobData,
    opts?: { fetchImpl?: typeof fetch },
  ): Promise<boolean> {
    if (!this.pool) {
      return false;
    }
    const jobPayload = data.payload;
    if (!jobPayload?.messageId || !jobPayload?.tenantId) {
      return false;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.bypass_rls', 'true', true)`);

      const { rows } = await client.query<{ id: string; delivery_status: string }>(
        `SELECT id, delivery_status
         FROM messages
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [jobPayload.messageId, jobPayload.tenantId],
      );

      const current = rows[0];
      if (!current || (current.delivery_status !== 'QUEUED' && current.delivery_status !== 'SENDING')) {
        await client.query('COMMIT');
        return false;
      }

      if (current.delivery_status === 'QUEUED') {
        await client.query(`UPDATE messages SET delivery_status = 'SENDING' WHERE id = $1`, [
          current.id,
        ]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      client.release();
      throw err;
    }
    client.release();

    await this.emitStatus({
      tenantId: jobPayload.tenantId,
      conversationId: jobPayload.conversationId,
      messageId: jobPayload.messageId,
      deliveryStatus: 'SENDING',
      externalMessageId: null,
      providerErrorCode: null,
      providerErrorMessage: null,
      sentAt: null,
    });

    const outcome = await this.dispatchMessage(jobPayload, opts?.fetchImpl ?? fetch);
    const sentAtIso = outcome.deliveryStatus === 'SENT' ? new Date().toISOString() : null;

    const client2 = await this.pool.connect();
    try {
      await client2.query('BEGIN');
      await client2.query(`SELECT set_config('app.bypass_rls', 'true', true)`);
      await client2.query(
        `UPDATE messages
         SET delivery_status = $2,
             external_message_id = $3,
             provider_error_code = $4,
             provider_error_message = $5,
             provider_payload = $6::jsonb,
             sent_at = COALESCE($7::timestamptz, sent_at)
         WHERE id = $1`,
        [
          jobPayload.messageId,
          outcome.deliveryStatus,
          outcome.externalMessageId,
          outcome.providerErrorCode,
          outcome.providerErrorMessage,
          JSON.stringify(outcome.providerPayload),
          sentAtIso,
        ],
      );

      if (outcome.tokenExpired) {
        await client2.query(
          `UPDATE channel_connections
           SET status = 'EXPIRED',
               last_error = $3,
               updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [
            jobPayload.channelConnectionId,
            jobPayload.tenantId,
            outcome.providerErrorMessage ?? 'Meta OAuth Error 190: access token expired or revoked.',
          ],
        );

        await client2.query(`SAVEPOINT sp_outbox_token_expired`);
        try {
          await client2.query(
            `INSERT INTO outbox_events (tenant_id, aggregate_type, aggregate_id, event_name, queue_name, payload, status, published_at)
             VALUES ($1, 'channel_connection', $2, 'channel.token_expired', NULL, $3::jsonb, 'PUBLISHED', NOW())`,
            [
              jobPayload.tenantId,
              jobPayload.channelConnectionId,
              JSON.stringify({
                channelConnectionId: jobPayload.channelConnectionId,
                channel: jobPayload.channel,
                errorCode: outcome.providerErrorCode,
                errorMessage: outcome.providerErrorMessage,
              }),
            ],
          );
        } catch (outboxErr: unknown) {
          await client2.query(`ROLLBACK TO SAVEPOINT sp_outbox_token_expired`);
          const pgCode = (outboxErr as { code?: string } | null)?.code;
          if (pgCode !== '42P01') {
            throw outboxErr;
          }
        }
      }

      await client2.query('COMMIT');
    } catch (err) {
      await client2.query('ROLLBACK');
      client2.release();
      throw err;
    }
    client2.release();

    await this.emitStatus({
      tenantId: jobPayload.tenantId,
      conversationId: jobPayload.conversationId,
      messageId: jobPayload.messageId,
      deliveryStatus: outcome.deliveryStatus,
      externalMessageId: outcome.externalMessageId,
      providerErrorCode: outcome.providerErrorCode,
      providerErrorMessage: outcome.providerErrorMessage,
      sentAt: sentAtIso,
    });

    if (jobPayload.channel === 'WEBSITE_CHAT' && outcome.deliveryStatus === 'SENT') {
      await this.emitWidgetMessage({
        tenantId: jobPayload.tenantId,
        conversationId: jobPayload.conversationId,
        messageId: jobPayload.messageId,
        body: jobPayload.body,
        sentAt: sentAtIso,
      });
    }

    return true;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.redisClient) {
      await this.redisClient.quit().catch(() => {
        this.redisClient?.disconnect();
      });
      this.redisClient = null;
      this.emitter = null;
    }
    if (this.pool) {
      await this.pool.end().catch(() => undefined);
      this.pool = null;
    }
  }
}
