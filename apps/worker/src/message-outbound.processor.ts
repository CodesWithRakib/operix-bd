import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { parseWorkerEnv, type WorkerEnv } from '@operix/config';
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type ChannelType,
  type DeliveryStatus,
  type InboxMessageStatusRealtimePayload,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { pino } from 'pino';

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
    attachments?: Array<{ objectKey: string; fileName: string; mimeType: string; sizeBytes: number }>;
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

  private runLoopbackDispatch(data: OutboundRelayJobData['payload']): {
    deliveryStatus: Extract<DeliveryStatus, 'SENT' | 'FAILED' | 'UNKNOWN'>;
    externalMessageId: string | null;
    providerErrorCode: string | null;
    providerErrorMessage: string | null;
    providerPayload: Record<string, unknown>;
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
      };
    }

    if (isNonProd && text.includes('[SIMULATE_FAIL]')) {
      return {
        deliveryStatus: 'FAILED',
        externalMessageId: null,
        providerErrorCode: 'LOOPBACK_SIMULATED_ERROR',
        providerErrorMessage: 'Loopback simulated delivery rejection for testing retry flow.',
        providerPayload: { adapter: 'LOOPBACK', simulated: 'FAIL' },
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
    };
  }

  async processOutboundJob(data: OutboundRelayJobData): Promise<boolean> {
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

    const outcome = this.runLoopbackDispatch(jobPayload);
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
