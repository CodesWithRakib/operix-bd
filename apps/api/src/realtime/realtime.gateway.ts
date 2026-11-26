import { Inject } from '@nestjs/common';
import { REALTIME_EVENTS, REALTIME_NAMESPACE } from '@operix/contracts';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { AuthenticatedPrincipal } from '../modules/access-control/access-control.types.js';
import {
  conversationRoom,
  RealtimeEmitterService,
  tenantInboxRoom,
  userNotificationsRoom,
} from './realtime-emitter.service.js';
import { SocketAuthService } from './socket-auth.service.js';

interface SocketData {
  principal?: AuthenticatedPrincipal;
  initialTenantId?: string | null;
}

@WebSocketGateway({
  namespace: REALTIME_NAMESPACE,
  cors: { origin: true, credentials: true },
})
export class RealtimeGateway
  implements OnGatewayInit<Namespace>, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Namespace;

  constructor(
    @Inject(SocketAuthService) private readonly socketAuth: SocketAuthService,
    @Inject(RealtimeEmitterService) private readonly emitter: RealtimeEmitterService,
  ) {}

  afterInit(server: Namespace): void {
    this.emitter.attachNamespace(server);
    server.use(async (socket, next) => {
      try {
        const authResult = await this.socketAuth.authenticateSocket(socket);
        if (!authResult) {
          next(new Error('AUTHENTICATION_REQUIRED'));
          return;
        }
        (socket.data as SocketData).principal = authResult.principal;
        (socket.data as SocketData).initialTenantId = authResult.initialTenantId;

        await socket.join(userNotificationsRoom(authResult.principal.userId));

        if (authResult.initialTenantId) {
          const check = await this.socketAuth.authorizeRoomJoin({
            principal: authResult.principal,
            tenantId: authResult.initialTenantId,
          });
          if (check.allowed) {
            await socket.join(tenantInboxRoom(authResult.initialTenantId));
          }
        }
        next();
      } catch {
        next(new Error('AUTHENTICATION_REQUIRED'));
      }
    });
  }

  handleConnection(client: Socket): void {
    const data = client.data as SocketData;
    if (!data.principal) {
      client.emit('auth.error', { code: 'AUTHENTICATION_REQUIRED' });
      client.disconnect(true);
    }
  }

  handleDisconnect(_client: Socket): void {
    // Socket.IO handles room cleanup on disconnect
  }

  @SubscribeMessage('inbox.join_tenant')
  async handleJoinTenant(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { tenantId?: string },
  ): Promise<{ joined: boolean; reason?: string }> {
    const principal = (client.data as SocketData).principal;
    if (!principal || typeof body?.tenantId !== 'string') {
      return { joined: false, reason: 'AUTHENTICATION_REQUIRED' };
    }

    const decision = await this.socketAuth.authorizeRoomJoin({
      principal,
      tenantId: body.tenantId,
    });
    if (!decision.allowed) {
      return { joined: false, reason: decision.reason };
    }

    await client.join(tenantInboxRoom(body.tenantId));
    return { joined: true };
  }

  @SubscribeMessage(REALTIME_EVENTS.JOIN_CONVERSATION)
  async handleJoinConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { tenantId?: string; conversationId?: string },
  ): Promise<{ joined: boolean; reason?: string }> {
    const principal = (client.data as SocketData).principal;
    if (!principal || typeof body?.tenantId !== 'string' || typeof body?.conversationId !== 'string') {
      return { joined: false, reason: 'INVALID_PAYLOAD' };
    }

    const decision = await this.socketAuth.authorizeRoomJoin({
      principal,
      tenantId: body.tenantId,
      conversationId: body.conversationId,
    });
    if (!decision.allowed) {
      return { joined: false, reason: decision.reason };
    }

    await client.join(conversationRoom(body.tenantId, body.conversationId));
    return { joined: true };
  }

  @SubscribeMessage(REALTIME_EVENTS.LEAVE_CONVERSATION)
  async handleLeaveConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { tenantId?: string; conversationId?: string },
  ): Promise<{ left: boolean }> {
    if (typeof body?.tenantId === 'string' && typeof body?.conversationId === 'string') {
      await client.leave(conversationRoom(body.tenantId, body.conversationId));
    }
    return { left: true };
  }

  @SubscribeMessage('notifications.join')
  async handleJoinNotifications(@ConnectedSocket() client: Socket): Promise<{ joined: boolean }> {
    const principal = (client.data as SocketData).principal;
    if (!principal) {
      return { joined: false };
    }
    await client.join(userNotificationsRoom(principal.userId));
    return { joined: true };
  }
}
