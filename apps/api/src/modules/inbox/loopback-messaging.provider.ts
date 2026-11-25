import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ChannelType } from '@operix/contracts';
import type {
  MessagingProvider,
  OutboundDispatchRequest,
  OutboundDispatchResult,
} from './messaging-provider.interface.js';

/**
 * Deterministic Phase 06 loopback adapter supporting all 4 canonical channels
 * before external Meta Graph API (Phase 07) and Website Widget (Phase 08) adapters plug in.
 *
 * Test hooks via message body markers (active only in non-production environments):
 * - "[SIMULATE_FAIL]" -> returns FAILED
 * - "[SIMULATE_TIMEOUT]" -> returns UNKNOWN (for reconciliation / retry UX)
 */
@Injectable()
export class LoopbackMessagingProvider implements MessagingProvider {
  readonly supportsChannel: ChannelType = 'MESSENGER';

  async sendOutbound(req: OutboundDispatchRequest): Promise<OutboundDispatchResult> {
    const isNonProd = process.env.NODE_ENV !== 'production';
    const text = req.body ?? '';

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
      externalMessageId: `${prefixMap[req.channel]}.${randomUUID()}`,
      providerErrorCode: null,
      providerErrorMessage: null,
      providerPayload: {
        adapter: 'LOOPBACK',
        channel: req.channel,
        attachmentCount: req.attachments.length,
        dispatchedAt: new Date().toISOString(),
      },
    };
  }
}

export function createMessagingProviderMap(
  loopback: LoopbackMessagingProvider,
): Map<ChannelType, MessagingProvider> {
  return new Map<ChannelType, MessagingProvider>([
    ['MESSENGER', loopback],
    ['INSTAGRAM', loopback],
    ['WHATSAPP', loopback],
    ['WEBSITE_CHAT', loopback],
  ]);
}
