import type { ChannelType, DeliveryStatus, MessageType } from '@operix/contracts';

export interface OutboundAttachmentDescriptor {
  objectKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  signedUrl?: string;
}

export interface OutboundDispatchRequest {
  tenantId: string;
  channelConnectionId: string;
  channel: ChannelType;
  externalAccountId: string;
  externalThreadId: string;
  messageId: string;
  messageType: MessageType;
  body: string | null;
  attachments: OutboundAttachmentDescriptor[];
  templateName?: string | null;
  templateVars?: Record<string, string> | null;
  useHumanAgentTag?: boolean;
}

export interface OutboundDispatchResult {
  deliveryStatus: Extract<DeliveryStatus, 'SENT' | 'FAILED' | 'UNKNOWN'>;
  externalMessageId: string | null;
  providerErrorCode: string | null;
  providerErrorMessage: string | null;
  providerPayload: Record<string, unknown> | null;
}

export const MESSAGING_PROVIDER_REGISTRY = Symbol('OPERIX_MESSAGING_PROVIDER_REGISTRY');

/**
 * Channel adapter contract implemented cleanly in Phase 06 via LoopbackProvider,
 * and extended in Phase 07 (Meta Messenger/IG/WA) & Phase 08 (Website Chat Widget).
 */
export interface MessagingProvider {
  readonly supportsChannel: ChannelType;
  sendOutbound(req: OutboundDispatchRequest): Promise<OutboundDispatchResult>;
}
