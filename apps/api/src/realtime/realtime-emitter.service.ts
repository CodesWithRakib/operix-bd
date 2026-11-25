import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type InboxConversationAssignedRealtimePayload,
  type InboxMessageRealtimePayload,
  type InboxMessageStatusRealtimePayload,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Redis } from 'ioredis';
import type { Namespace } from 'socket.io';
import { ApiEnvService } from '../core/config/core-config.module.js';

export function tenantInboxRoom(tenantId: string): string {
  return `tenant:${tenantId}:inbox`;
}

export function conversationRoom(tenantId: string, conversationId: string): string {
  return `tenant:${tenantId}:conversation:${conversationId}`;
}

@Injectable()
export class RealtimeEmitterService implements OnModuleDestroy {
  private server: Namespace | null = null;
  private redisClient: Redis | null = null;
  private redisEmitter: Emitter | null = null;

  constructor(@Inject(ApiEnvService) private readonly envService: ApiEnvService) {}

  attachNamespace(server: Namespace): void {
    this.server = server;
  }

  private async getRedisEmitter(): Promise<Emitter | null> {
    if (this.redisEmitter) {
      return this.redisEmitter;
    }
    try {
      const client = new Redis(this.envService.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times <= 1 ? 100 : null),
      });
      client.on('error', () => {
        // Best-effort emitter gracefully falls back to in-process Socket.IO namespace
      });
      await client.connect();
      this.redisClient = client;
      this.redisEmitter = new Emitter(client).of(REALTIME_NAMESPACE) as unknown as Emitter;
      return this.redisEmitter;
    } catch {
      return null;
    }
  }

  private async broadcastToInboxAndThread(
    tenantId: string,
    conversationId: string,
    eventName: string,
    payload: unknown,
  ): Promise<void> {
    const rooms = [tenantInboxRoom(tenantId), conversationRoom(tenantId, conversationId)];

    if (this.server) {
      this.server.to(rooms).emit(eventName, payload);
      return;
    }

    const emitter = await this.getRedisEmitter();
    if (emitter) {
      emitter.to(rooms).emit(eventName, payload);
    }
  }

  async emitMessageReceived(payload: InboxMessageRealtimePayload): Promise<void> {
    await this.broadcastToInboxAndThread(
      payload.tenantId,
      payload.conversationId,
      REALTIME_EVENTS.MESSAGE_RECEIVED,
      payload,
    );
  }

  async emitMessageStatusChanged(payload: InboxMessageStatusRealtimePayload): Promise<void> {
    await this.broadcastToInboxAndThread(
      payload.tenantId,
      payload.conversationId,
      REALTIME_EVENTS.MESSAGE_STATUS_CHANGED,
      payload,
    );
  }

  async emitConversationAssigned(payload: InboxConversationAssignedRealtimePayload): Promise<void> {
    await this.broadcastToInboxAndThread(
      payload.tenantId,
      payload.conversationId,
      REALTIME_EVENTS.CONVERSATION_ASSIGNED,
      payload,
    );
  }

  async emitConversationUpdated(payload: {
    tenantId: string;
    conversationId: string;
    status: string;
  }): Promise<void> {
    await this.broadcastToInboxAndThread(
      payload.tenantId,
      payload.conversationId,
      REALTIME_EVENTS.CONVERSATION_UPDATED,
      payload,
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redisClient) {
      this.redisClient.disconnect();
      this.redisClient = null;
      this.redisEmitter = null;
    }
  }
}
