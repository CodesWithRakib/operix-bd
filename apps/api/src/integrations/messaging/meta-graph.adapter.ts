import { Inject, Injectable } from '@nestjs/common';
import {
  buildMetaGraphOutboundRequest,
  classifyMetaGraphResponse,
  type ChannelType,
  type MetaGraphSendClassification,
} from '@operix/contracts';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import type {
  MessagingProvider,
  OutboundDispatchRequest,
  OutboundDispatchResult,
} from '../../modules/inbox/messaging-provider.interface.js';

export type FetchLike = typeof fetch;

export interface MetaOutboundDispatchOptions {
  accessToken: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

@Injectable()
export class MetaGraphAdapter {
  private readonly graphVersion: string;

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    this.graphVersion = envService.env.META_GRAPH_API_VERSION || 'v26.0';
  }

  async dispatchOutbound(
    req: OutboundDispatchRequest,
    opts: MetaOutboundDispatchOptions,
  ): Promise<OutboundDispatchResult & { metaClassification?: MetaGraphSendClassification }> {
    const fetchImpl = opts.fetchImpl ?? fetch;
    const attachmentUrl = req.attachments[0]?.signedUrl ?? null;

    const spec = buildMetaGraphOutboundRequest({
      channel: req.channel,
      graphVersion: this.graphVersion,
      externalAccountId: req.externalAccountId,
      externalThreadId: req.externalThreadId,
      messageType: req.messageType,
      body: req.body,
      attachmentUrl,
      templateName: req.templateName,
      templateVars: req.templateVars,
      useHumanAgentTag: req.useHumanAgentTag,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12000);

    try {
      const response = await fetchImpl(spec.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${opts.accessToken}`,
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
        metaClassification: classified,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Meta Graph API request timed out';
      return {
        deliveryStatus: 'UNKNOWN',
        externalMessageId: null,
        providerErrorCode: 'PROVIDER_TIMEOUT',
        providerErrorMessage: msg,
        providerPayload: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class ChannelBoundMetaProvider implements MessagingProvider {
  constructor(
    readonly supportsChannel: ChannelType,
    private readonly graphAdapter: MetaGraphAdapter,
    private readonly resolveToken: (channelConnectionId: string) => Promise<string | null>,
  ) {}

  async sendOutbound(req: OutboundDispatchRequest): Promise<OutboundDispatchResult> {
    const token = await this.resolveToken(req.channelConnectionId);
    if (!token) {
      return {
        deliveryStatus: 'FAILED',
        externalMessageId: null,
        providerErrorCode: 'MISSING_CHANNEL_CREDENTIAL',
        providerErrorMessage: 'Encrypted channel credential is missing or revoked.',
        providerPayload: null,
      };
    }
    return this.graphAdapter.dispatchOutbound(req, { accessToken: token });
  }
}
