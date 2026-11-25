import { describe, expect, it } from 'vitest';
import {
  buildMetaGraphOutboundRequest,
  classifyMetaGraphResponse,
  normalizeMetaWebhookPayload,
  sanitizeWebhookPayload,
} from './meta-protocol.js';

describe('Phase 07 Meta Protocol Normalizers & Adapters (TEST-014)', () => {
  it('normalizes Facebook Messenger, Instagram, and WhatsApp Cloud webhook fixtures', () => {
    const fbPayload = {
      object: 'page',
      entry: [
        {
          id: 'page_100',
          time: 1795600000000,
          messaging: [
            {
              sender: { id: 'psid_buyer_1' },
              recipient: { id: 'page_100' },
              timestamp: 1795600000100,
              message: {
                mid: 'mid.fb.001',
                text: 'Price koto?',
              },
            },
            {
              sender: { id: 'psid_buyer_1' },
              recipient: { id: 'page_100' },
              timestamp: 1795600000200,
              delivery: {
                mids: ['mid.outbound.1'],
                watermark: 1795600000200,
              },
            },
          ],
        },
      ],
    };

    const fbItems = normalizeMetaWebhookPayload(fbPayload);
    expect(fbItems).toHaveLength(2);
    expect(fbItems[0]).toMatchObject({
      kind: 'INBOUND_EVENT',
      event: {
        channel: 'MESSENGER',
        externalAccountId: 'page_100',
        externalUserId: 'psid_buyer_1',
        externalMessageId: 'mid.fb.001',
        body: 'Price koto?',
      },
    });
    expect(fbItems[1]).toMatchObject({
      kind: 'STATUS_RECEIPT',
      channel: 'MESSENGER',
      deliveryStatus: 'DELIVERED',
      targetExternalMessageIds: ['mid.outbound.1'],
    });

    const igPayload = {
      object: 'instagram',
      entry: [
        {
          id: 'ig_acct_200',
          messaging: [
            {
              sender: { id: 'igsid_user_2' },
              recipient: { id: 'ig_acct_200' },
              timestamp: 1795600000300,
              message: {
                mid: 'igmid.002',
                attachments: [{ type: 'image', payload: { url: 'https://cdn.example/a.jpg' } }],
              },
            },
          ],
        },
      ],
    };
    const igItems = normalizeMetaWebhookPayload(igPayload);
    expect(igItems).toHaveLength(1);
    expect(igItems[0]).toMatchObject({
      kind: 'INBOUND_EVENT',
      event: {
        channel: 'INSTAGRAM',
        externalAccountId: 'ig_acct_200',
        messageType: 'IMAGE',
      },
    });

    const waPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba_300',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'wa_phone_300' },
                contacts: [{ wa_id: '8801715001122', profile: { name: 'Karim Uddin' } }],
                messages: [
                  {
                    id: 'wamid.003',
                    from: '8801715001122',
                    timestamp: '1795600000',
                    type: 'text',
                    text: { body: 'COD order pathan' },
                  },
                ],
                statuses: [
                  {
                    id: 'wamid.out.1',
                    recipient_id: '8801715001122',
                    status: 'read',
                    timestamp: '1795600010',
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const waItems = normalizeMetaWebhookPayload(waPayload);
    expect(waItems).toHaveLength(2);
    expect(waItems[0]).toMatchObject({
      kind: 'INBOUND_EVENT',
      event: {
        channel: 'WHATSAPP',
        externalAccountId: 'wa_phone_300',
        senderDisplayName: 'Karim Uddin',
        senderPhone: '+8801715001122',
        body: 'COD order pathan',
      },
    });
    expect(waItems[1]).toMatchObject({
      kind: 'STATUS_RECEIPT',
      channel: 'WHATSAPP',
      deliveryStatus: 'READ',
      targetExternalMessageIds: ['wamid.out.1'],
    });
  });

  it('builds Graph API v26.0 outbound specs and classifies OAuth 190 expiration errors', () => {
    const spec = buildMetaGraphOutboundRequest({
      channel: 'MESSENGER',
      graphVersion: 'v26.0',
      externalAccountId: 'page_100',
      externalThreadId: 'psid_1',
      messageType: 'TEXT',
      body: 'Follow-up after 24h',
      useHumanAgentTag: true,
    });
    expect(spec.url).toBe('https://graph.facebook.com/v26.0/me/messages');
    expect(spec.body).toMatchObject({
      messaging_type: 'MESSAGE_TAG',
      tag: 'HUMAN_AGENT',
    });

    const expired = classifyMetaGraphResponse(400, {
      error: { message: 'Error validating access token', code: 190 },
    });
    expect(expired.tokenExpired).toBe(true);
    expect(expired.errorCode).toBe('META_OAUTH_190');

    const redacted = sanitizeWebhookPayload({
      access_token: 'secret_abc',
      entry: [{ id: '1' }],
    }) as Record<string, unknown>;
    expect(redacted.access_token).toBe('[REDACTED]');
  });
});
