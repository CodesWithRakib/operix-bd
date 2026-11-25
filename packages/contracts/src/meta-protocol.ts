import type { ChannelType, DeliveryStatus, MessageType } from './enums.js';
import type { NormalizedWebhookEvent } from './inbox.js';

export type NormalizedMetaExtractedItem =
  | {
      kind: 'INBOUND_EVENT';
      event: NormalizedWebhookEvent;
    }
  | {
      kind: 'STATUS_RECEIPT';
      provider: string;
      channel: ChannelType;
      externalAccountId: string;
      externalEventId: string;
      externalThreadId: string;
      targetExternalMessageIds: string[];
      watermarkMs: number | null;
      deliveryStatus: Extract<DeliveryStatus, 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'>;
      providerErrorCode: string | null;
      providerErrorMessage: string | null;
      occurredAt: string;
    };

const SECRET_FIELD_REGEX = /token|secret|authorization|password|cookie|signature|apikey/i;

export function sanitizeWebhookPayload(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value ?? null;
  }
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeWebhookPayload(v, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_FIELD_REGEX.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeWebhookPayload(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function mapAttachmentType(metaType: unknown): MessageType {
  switch (metaType) {
    case 'image':
      return 'IMAGE';
    case 'video':
      return 'VIDEO';
    case 'audio':
      return 'AUDIO';
    case 'file':
    case 'document':
      return 'FILE';
    default:
      return 'FILE';
  }
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function toIsoFromMs(ts: unknown): string {
  const num = typeof ts === 'number' ? ts : Number(ts);
  if (Number.isFinite(num) && num > 0) {
    return new Date(num).toISOString();
  }
  return new Date().toISOString();
}

function toIsoFromUnixSec(ts: unknown): string {
  const num = typeof ts === 'number' ? ts : Number(ts);
  if (Number.isFinite(num) && num > 0) {
    return new Date(num * 1000).toISOString();
  }
  return new Date().toISOString();
}

export function normalizeMetaWebhookPayload(
  body: unknown,
  providerHint?: string,
): NormalizedMetaExtractedItem[] {
  const root = asRecord(body);
  if (!root) {
    return [];
  }

  const objectType = typeof root.object === 'string' ? root.object.toLowerCase() : '';
  const entries = asArray(root.entry);
  const items: NormalizedMetaExtractedItem[] = [];

  if (
    objectType === 'whatsapp_business_account' ||
    providerHint === 'whatsapp' ||
    providerHint === 'WHATSAPP_CLOUD'
  ) {
    if (objectType === 'whatsapp_business_account' || entries.some((e) => asRecord(e)?.changes)) {
      for (const rawEntry of entries) {
        const entry = asRecord(rawEntry);
        if (!entry) continue;
        for (const rawChange of asArray(entry.changes)) {
          const change = asRecord(rawChange);
          if (!change) continue;
          const value = asRecord(change.value);
          if (!value) continue;
          const metadata = asRecord(value.metadata);
          const phoneNumberId =
            typeof metadata?.phone_number_id === 'string'
              ? metadata.phone_number_id
              : typeof entry.id === 'string'
                ? entry.id
                : '';
          if (!phoneNumberId) continue;

          const contactNameByWaId = new Map<string, string>();
          for (const rawContact of asArray(value.contacts)) {
            const c = asRecord(rawContact);
            const waId = typeof c?.wa_id === 'string' ? c.wa_id : null;
            const profile = asRecord(c?.profile);
            const name = typeof profile?.name === 'string' ? profile.name : null;
            if (waId && name) {
              contactNameByWaId.set(waId, name);
            }
          }

          for (const rawMsg of asArray(value.messages)) {
            const msg = asRecord(rawMsg);
            if (!msg) continue;
            const msgId = typeof msg.id === 'string' ? msg.id : null;
            const from = typeof msg.from === 'string' ? msg.from : null;
            if (!msgId || !from) continue;

            const waType = typeof msg.type === 'string' ? msg.type : 'text';
            const textObj = asRecord(msg.text);
            let messageType: MessageType = 'TEXT';
            let textBody: string | null = typeof textObj?.body === 'string' ? textObj.body : null;
            const attachments: NormalizedWebhookEvent['attachments'] = [];

            if (waType === 'image' || waType === 'video' || waType === 'audio' || waType === 'document') {
              messageType = mapAttachmentType(waType);
              const mediaObj = asRecord(msg[waType]);
              const caption = typeof mediaObj?.caption === 'string' ? mediaObj.caption : null;
              if (caption) textBody = caption;
              attachments.push({
                fileName:
                  typeof mediaObj?.filename === 'string'
                    ? mediaObj.filename
                    : `whatsapp-${waType}-${msgId}`,
                mimeType:
                  typeof mediaObj?.mime_type === 'string'
                    ? mediaObj.mime_type
                    : 'application/octet-stream',
                sizeBytes: 0,
              });
            }

            items.push({
              kind: 'INBOUND_EVENT',
              event: {
                provider: 'WHATSAPP_CLOUD',
                channel: 'WHATSAPP',
                externalAccountId: phoneNumberId,
                externalEventId: `wa_msg:${msgId}`,
                eventType: 'MESSAGE_RECEIVED',
                externalThreadId: from,
                externalUserId: from,
                externalMessageId: msgId,
                senderDisplayName: contactNameByWaId.get(from) ?? null,
                senderPhone: from.startsWith('+') ? from : `+${from}`,
                messageType,
                body: textBody ?? (attachments.length > 0 ? `[Attachment: ${waType}]` : null),
                attachments,
                occurredAt: toIsoFromUnixSec(msg.timestamp),
                rawSanitized: sanitizeWebhookPayload(msg) as Record<string, unknown>,
              },
            });
          }

          for (const rawStatus of asArray(value.statuses)) {
            const st = asRecord(rawStatus);
            if (!st) continue;
            const wamid = typeof st.id === 'string' ? st.id : null;
            const recipientId = typeof st.recipient_id === 'string' ? st.recipient_id : '';
            const statusStr = typeof st.status === 'string' ? st.status.toLowerCase() : '';
            if (!wamid || !statusStr) continue;

            let mappedStatus: Extract<DeliveryStatus, 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'> | null =
              null;
            if (statusStr === 'sent') mappedStatus = 'SENT';
            else if (statusStr === 'delivered') mappedStatus = 'DELIVERED';
            else if (statusStr === 'read') mappedStatus = 'READ';
            else if (statusStr === 'failed') mappedStatus = 'FAILED';
            if (!mappedStatus) continue;

            const errs = asArray(st.errors);
            const firstErr = asRecord(errs[0]);
            const errCode =
              firstErr?.code !== undefined ? String(firstErr.code) : null;
            const errMsg =
              typeof firstErr?.title === 'string'
                ? firstErr.title
                : typeof firstErr?.message === 'string'
                  ? firstErr.message
                  : null;

            items.push({
              kind: 'STATUS_RECEIPT',
              provider: 'WHATSAPP_CLOUD',
              channel: 'WHATSAPP',
              externalAccountId: phoneNumberId,
              externalEventId: `wa_status:${wamid}:${statusStr}:${String(st.timestamp ?? '')}`,
              externalThreadId: recipientId,
              targetExternalMessageIds: [wamid],
              watermarkMs: null,
              deliveryStatus: mappedStatus,
              providerErrorCode: errCode,
              providerErrorMessage: errMsg,
              occurredAt: toIsoFromUnixSec(st.timestamp),
            });
          }
        }
      }
      return items;
    }
  }

  // Messenger ("page") and Instagram ("instagram") webhooks
  const isInstagram =
    objectType === 'instagram' ||
    providerHint === 'instagram' ||
    providerHint === 'META_INSTAGRAM';
  const channel: ChannelType = isInstagram ? 'INSTAGRAM' : 'MESSENGER';
  const providerName = isInstagram ? 'META_INSTAGRAM' : 'META_MESSENGER';

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    if (!entry || typeof entry.id !== 'string') continue;
    const pageOrIgId = entry.id;

    for (const rawMessaging of asArray(entry.messaging)) {
      const m = asRecord(rawMessaging);
      if (!m) continue;
      const sender = asRecord(m.sender);
      const recipient = asRecord(m.recipient);
      const senderId = typeof sender?.id === 'string' ? sender.id : null;
      const recipientId = typeof recipient?.id === 'string' ? recipient.id : null;
      const occurredAt = toIsoFromMs(m.timestamp ?? entry.time);

      const message = asRecord(m.message);
      if (message && typeof message.mid === 'string') {
        const isEcho = Boolean(message.is_echo);
        const customerPsid = isEcho ? recipientId : senderId;
        if (!customerPsid) continue;

        const rawAtts = asArray(message.attachments);
        const attachments: NormalizedWebhookEvent['attachments'] = [];
        let inferredType: MessageType = 'TEXT';

        for (const rawAtt of rawAtts) {
          const att = asRecord(rawAtt);
          if (!att) continue;
          inferredType = mapAttachmentType(att.type);
          const payload = asRecord(att.payload);
          const url = typeof payload?.url === 'string' ? payload.url : undefined;
          attachments.push({
            url,
            fileName: `${channel.toLowerCase()}-${String(att.type ?? 'file')}-${message.mid}`,
            mimeType: 'application/octet-stream',
            sizeBytes: 0,
          });
        }

        const textBody = typeof message.text === 'string' ? message.text : null;
        items.push({
          kind: 'INBOUND_EVENT',
          event: {
            provider: providerName,
            channel,
            externalAccountId: pageOrIgId,
            externalEventId: isEcho ? `meta_echo:${message.mid}` : `meta_msg:${message.mid}`,
            eventType: isEcho ? 'ECHO' : 'MESSAGE_RECEIVED',
            externalThreadId: customerPsid,
            externalUserId: customerPsid,
            externalMessageId: message.mid,
            messageType: textBody ? 'TEXT' : inferredType,
            body: textBody ?? (attachments.length > 0 ? `[Attachment: ${inferredType}]` : null),
            attachments,
            occurredAt,
            rawSanitized: sanitizeWebhookPayload(m) as Record<string, unknown>,
          },
        });
        continue;
      }

      const delivery = asRecord(m.delivery);
      if (delivery && senderId) {
        const mids = asArray(delivery.mids).filter((x): x is string => typeof x === 'string');
        const watermark = typeof delivery.watermark === 'number' ? delivery.watermark : Number(delivery.watermark ?? 0);
        if (mids.length > 0) {
          items.push({
            kind: 'STATUS_RECEIPT',
            provider: providerName,
            channel,
            externalAccountId: pageOrIgId,
            externalEventId: `meta_deliv:${pageOrIgId}:${senderId}:${watermark}:${mids[0]}`,
            externalThreadId: senderId,
            targetExternalMessageIds: mids,
            watermarkMs: Number.isFinite(watermark) && watermark > 0 ? watermark : null,
            deliveryStatus: 'DELIVERED',
            providerErrorCode: null,
            providerErrorMessage: null,
            occurredAt,
          });
        }
        continue;
      }

      const read = asRecord(m.read);
      if (read && senderId) {
        const watermark = typeof read.watermark === 'number' ? read.watermark : Number(read.watermark ?? 0);
        if (Number.isFinite(watermark) && watermark > 0) {
          items.push({
            kind: 'STATUS_RECEIPT',
            provider: providerName,
            channel,
            externalAccountId: pageOrIgId,
            externalEventId: `meta_read:${pageOrIgId}:${senderId}:${watermark}`,
            externalThreadId: senderId,
            targetExternalMessageIds: [],
            watermarkMs: watermark,
            deliveryStatus: 'READ',
            providerErrorCode: null,
            providerErrorMessage: null,
            occurredAt,
          });
        }
      }
    }
  }

  return items;
}

export interface MetaGraphOutboundHttpSpec {
  url: string;
  body: Record<string, unknown>;
}

export function buildMetaGraphOutboundRequest(input: {
  channel: ChannelType;
  graphVersion: string;
  externalAccountId: string;
  externalThreadId: string;
  messageType: MessageType;
  body: string | null;
  attachmentUrl?: string | null;
  templateName?: string | null;
  templateVars?: Record<string, string> | null;
  useHumanAgentTag?: boolean;
}): MetaGraphOutboundHttpSpec {
  const version = input.graphVersion.startsWith('v')
    ? input.graphVersion
    : `v${input.graphVersion}`;

  if (input.channel === 'WHATSAPP') {
    const recipient = input.externalThreadId.replace(/^\+/, '');
    if (input.messageType === 'TEMPLATE' && input.templateName) {
      const vars = input.templateVars ? Object.values(input.templateVars) : [];
      return {
        url: `https://graph.facebook.com/${version}/${encodeURIComponent(input.externalAccountId)}/messages`,
        body: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'template',
          template: {
            name: input.templateName,
            language: { code: 'en_US' },
            ...(vars.length > 0
              ? {
                  components: [
                    {
                      type: 'body',
                      parameters: vars.map((text) => ({ type: 'text', text })),
                    },
                  ],
                }
              : {}),
          },
        },
      };
    }

    if (input.attachmentUrl) {
      const waMediaType =
        input.messageType === 'IMAGE'
          ? 'image'
          : input.messageType === 'VIDEO'
            ? 'video'
            : input.messageType === 'AUDIO'
              ? 'audio'
              : 'document';
      return {
        url: `https://graph.facebook.com/${version}/${encodeURIComponent(input.externalAccountId)}/messages`,
        body: {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: waMediaType,
          [waMediaType]: {
            link: input.attachmentUrl,
            ...(input.body && (waMediaType === 'image' || waMediaType === 'video' || waMediaType === 'document')
              ? { caption: input.body }
              : {}),
          },
        },
      };
    }

    return {
      url: `https://graph.facebook.com/${version}/${encodeURIComponent(input.externalAccountId)}/messages`,
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: {
          preview_url: false,
          body: input.body ?? '',
        },
      },
    };
  }

  // MESSENGER or INSTAGRAM via Graph API v26.0
  const messagePayload: Record<string, unknown> = input.attachmentUrl
    ? {
        attachment: {
          type:
            input.messageType === 'IMAGE'
              ? 'image'
              : input.messageType === 'VIDEO'
                ? 'video'
                : input.messageType === 'AUDIO'
                  ? 'audio'
                  : 'file',
          payload: {
            url: input.attachmentUrl,
            is_reusable: true,
          },
        },
      }
    : {
        text: input.body ?? '',
      };

  const payload: Record<string, unknown> = {
    recipient: { id: input.externalThreadId },
    message: messagePayload,
  };

  if (input.channel === 'MESSENGER' || input.useHumanAgentTag) {
    payload.messaging_type = input.useHumanAgentTag ? 'MESSAGE_TAG' : 'RESPONSE';
    if (input.useHumanAgentTag) {
      payload.tag = 'HUMAN_AGENT';
    }
  }

  return {
    url: `https://graph.facebook.com/${version}/me/messages`,
    body: payload,
  };
}

export interface MetaGraphSendClassification {
  ok: boolean;
  deliveryStatus: Extract<DeliveryStatus, 'SENT' | 'FAILED' | 'UNKNOWN'>;
  externalMessageId: string | null;
  tokenExpired: boolean;
  rateLimited: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export function classifyMetaGraphResponse(
  httpStatus: number,
  jsonBody: unknown,
): MetaGraphSendClassification {
  const root = asRecord(jsonBody);
  const errObj = asRecord(root?.error);

  if (httpStatus >= 200 && httpStatus < 300 && !errObj) {
    const waMessages = asArray(root?.messages);
    const firstWa = asRecord(waMessages[0]);
    const extId =
      typeof root?.message_id === 'string'
        ? root.message_id
        : typeof firstWa?.id === 'string'
          ? firstWa.id
          : null;
    return {
      ok: true,
      deliveryStatus: 'SENT',
      externalMessageId: extId,
      tokenExpired: false,
      rateLimited: false,
      errorCode: null,
      errorMessage: null,
    };
  }

  const numericCode = typeof errObj?.code === 'number' ? errObj.code : Number(errObj?.code ?? 0);
  const msg =
    typeof errObj?.message === 'string'
      ? errObj.message
      : `Meta Graph API returned HTTP ${httpStatus}`;

  const tokenExpired = numericCode === 190;
  const rateLimited = numericCode === 4 || numericCode === 17 || numericCode === 613 || httpStatus === 429;
  const isTransient = httpStatus >= 500 || rateLimited;

  return {
    ok: false,
    deliveryStatus: tokenExpired ? 'FAILED' : isTransient ? 'UNKNOWN' : 'FAILED',
    externalMessageId: null,
    tokenExpired,
    rateLimited,
    errorCode: tokenExpired
      ? 'META_OAUTH_190'
      : Number.isFinite(numericCode) && numericCode > 0
        ? `META_ERR_${numericCode}`
        : `HTTP_${httpStatus}`,
    errorMessage: msg,
  };
}
