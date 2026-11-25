import { Inject, Injectable } from '@nestjs/common';
import type {
  MessagingProvider,
  OutboundDispatchRequest,
  OutboundDispatchResult,
} from '../../modules/inbox/messaging-provider.interface.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';

@Injectable()
export class WidgetAdapter implements MessagingProvider {
  readonly supportsChannel = 'WEBSITE_CHAT' as const;

  constructor(
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  async sendOutbound(req: OutboundDispatchRequest): Promise<OutboundDispatchResult> {
    return this.dispatchToConversation(req, req.externalThreadId);
  }

  async dispatchToConversation(
    req: OutboundDispatchRequest,
    conversationId: string,
  ): Promise<OutboundDispatchResult> {
    const externalMessageId = `webmid.live.${req.messageId}`;
    const sentAt = new Date().toISOString();

    await this.realtimeEmitter.emitWidgetMessage(req.tenantId, conversationId, {
      id: req.messageId,
      conversationId,
      direction: 'OUTBOUND',
      senderType: 'AGENT',
      body: req.body,
      deliveryStatus: 'SENT',
      createdAt: sentAt,
    });

    return {
      deliveryStatus: 'SENT',
      externalMessageId,
      providerErrorCode: null,
      providerErrorMessage: null,
      providerPayload: {
        adapter: 'WIDGET_GATEWAY',
        dispatchedAt: sentAt,
      },
    };
  }
}
