import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  WIDGET_NAMESPACE,
  WIDGET_REALTIME_EVENTS,
  widgetConversationRoom,
  type InboxConversationAssignedRealtimePayload,
  type InboxMessageRealtimePayload,
  type InboxMessageStatusRealtimePayload,
  type NotificationRealtimePayload,
  type RbacUpdatedRealtimePayload,
  type WidgetMessageDto,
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

export function userNotificationsRoom(userId: string): string {
  return `user:${userId}:notifications`;
}

@Injectable()
export class RealtimeEmitterService implements OnModuleDestroy {
  private server: Namespace | null = null;
  private widgetServer: Namespace | null = null;
  private redisClient: Redis | null = null;
  private redisEmitter: Emitter | null = null;
  private widgetRedisEmitter: Emitter | null = null;

  constructor(@Inject(ApiEnvService) private readonly envService: ApiEnvService) {}

  attachNamespace(server: Namespace): void {
    this.server = server;
  }

  attachWidgetNamespace(server: Namespace): void {
    this.widgetServer = server;
  }

  private async ensureRedisConnected(): Promise<Redis | null> {
    if (this.redisClient && this.redisClient.status === 'ready') {
      return this.redisClient;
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
      return client;
    } catch {
      return null;
    }
  }

  private async getRedisEmitter(): Promise<Emitter | null> {
    if (this.redisEmitter) {
      return this.redisEmitter;
    }
    const client = await this.ensureRedisConnected();
    if (!client) {
      return null;
    }
    this.redisEmitter = new Emitter(client).of(REALTIME_NAMESPACE) as unknown as Emitter;
    return this.redisEmitter;
  }

  private async getWidgetRedisEmitter(): Promise<Emitter | null> {
    if (this.widgetRedisEmitter) {
      return this.widgetRedisEmitter;
    }
    const client = await this.ensureRedisConnected();
    if (!client) {
      return null;
    }
    this.widgetRedisEmitter = new Emitter(client).of(WIDGET_NAMESPACE) as unknown as Emitter;
    return this.widgetRedisEmitter;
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

  async emitToTenant(tenantId: string, eventName: string, payload: unknown): Promise<void> {
    const rooms = [tenantInboxRoom(tenantId), `tenant:${tenantId}`];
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

  async emitNotificationCreated(
    recipientUserId: string,
    payload: NotificationRealtimePayload,
  ): Promise<void> {
    const room = userNotificationsRoom(recipientUserId);
    if (this.server) {
      this.server.to(room).emit(REALTIME_EVENTS.NOTIFICATIONS_CREATED, payload);
      return;
    }
    const emitter = await this.getRedisEmitter();
    if (emitter) {
      emitter.to(room).emit(REALTIME_EVENTS.NOTIFICATIONS_CREATED, payload);
    }
  }

  async emitRbacUpdated(
    recipientUserIds: string[],
    payload: RbacUpdatedRealtimePayload,
  ): Promise<void> {
    const rooms = Array.from(new Set(recipientUserIds.filter(Boolean))).map((id) =>
      userNotificationsRoom(id),
    );
    if (rooms.length === 0) {
      return;
    }
    if (this.server) {
      this.server.to(rooms).emit(REALTIME_EVENTS.RBAC_UPDATED, payload);
      return;
    }
    const emitter = await this.getRedisEmitter();
    if (emitter) {
      emitter.to(rooms).emit(REALTIME_EVENTS.RBAC_UPDATED, payload);
    }
  }

  async emitWidgetMessage(
    tenantId: string,
    conversationId: string,
    message: WidgetMessageDto,
  ): Promise<void> {
    const room = widgetConversationRoom(tenantId, conversationId);
    const eventPayload = { conversationId, message };
    if (this.widgetServer) {
      this.widgetServer.to(room).emit(WIDGET_REALTIME_EVENTS.MESSAGE_RECEIVED, eventPayload);
      return;
    }
    const emitter = await this.getWidgetRedisEmitter();
    if (emitter) {
      emitter.to(room).emit(WIDGET_REALTIME_EVENTS.MESSAGE_RECEIVED, eventPayload);
    }
  }

  async emitWidgetStatus(
    tenantId: string,
    conversationId: string,
    payload: { messageId: string; deliveryStatus: string },
  ): Promise<void> {
    const room = widgetConversationRoom(tenantId, conversationId);
    if (this.widgetServer) {
      this.widgetServer.to(room).emit(WIDGET_REALTIME_EVENTS.MESSAGE_STATUS_CHANGED, payload);
      return;
    }
    const emitter = await this.getWidgetRedisEmitter();
    if (emitter) {
      emitter.to(room).emit(WIDGET_REALTIME_EVENTS.MESSAGE_STATUS_CHANGED, payload);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redisClient) {
      const client = this.redisClient;
      this.redisClient = null;
      this.redisEmitter = null;
      this.widgetRedisEmitter = null;
      if (client.status !== 'wait' && client.status !== 'end') {
        try {
          await client.quit();
        } catch {
          client.disconnect();
        }
      }
    }
  }
}
