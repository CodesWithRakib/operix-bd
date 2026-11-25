import { Inject } from '@nestjs/common';
import {
  WIDGET_NAMESPACE,
  WIDGET_REALTIME_EVENTS,
  widgetConversationRoom,
} from '@operix/contracts';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import { WidgetTokenService, type WidgetVisitorPrincipal } from './widget-token.service.js';

interface WidgetSocketData {
  visitor?: WidgetVisitorPrincipal;
}

@WebSocketGateway({
  namespace: WIDGET_NAMESPACE,
  cors: { origin: true, credentials: false },
})
export class WidgetGateway implements OnGatewayInit<Namespace>, OnGatewayConnection {
  @WebSocketServer()
  server!: Namespace;

  constructor(
    @Inject(WidgetTokenService) private readonly widgetTokenService: WidgetTokenService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  afterInit(server: Namespace): void {
    this.realtimeEmitter.attachWidgetNamespace(server);
    server.use(async (socket, next) => {
      try {
        const authToken =
          typeof socket.handshake.auth?.visitorJwt === 'string'
            ? socket.handshake.auth.visitorJwt
            : typeof socket.handshake.headers?.authorization === 'string' &&
                socket.handshake.headers.authorization.toLowerCase().startsWith('bearer ')
              ? socket.handshake.headers.authorization.slice(7).trim()
              : null;

        if (!authToken) {
          next(new Error('AUTHENTICATION_REQUIRED'));
          return;
        }

        const principal = await this.widgetTokenService.verifyVisitorJwt(authToken);
        if (!principal) {
          next(new Error('AUTHENTICATION_REQUIRED'));
          return;
        }

        (socket.data as WidgetSocketData).visitor = principal;
        if (principal.conversationId) {
          await socket.join(widgetConversationRoom(principal.tenantId, principal.conversationId));
        }
        next();
      } catch {
        next(new Error('AUTHENTICATION_REQUIRED'));
      }
    });
  }

  handleConnection(client: Socket): void {
    const data = client.data as WidgetSocketData;
    if (!data.visitor) {
      client.emit('auth.error', { code: 'AUTHENTICATION_REQUIRED' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage(WIDGET_REALTIME_EVENTS.JOIN_THREAD)
  async handleJoinThread(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { conversationId?: string },
  ): Promise<{ joined: boolean; reason?: string }> {
    const visitor = (client.data as WidgetSocketData).visitor;
    if (!visitor) {
      return { joined: false, reason: 'AUTHENTICATION_REQUIRED' };
    }

    if (
      typeof body?.conversationId !== 'string' ||
      !visitor.conversationId ||
      visitor.conversationId !== body.conversationId
    ) {
      return { joined: false, reason: 'TENANT_OR_THREAD_FORBIDDEN' };
    }

    await client.join(widgetConversationRoom(visitor.tenantId, visitor.conversationId));
    return { joined: true };
  }
}
