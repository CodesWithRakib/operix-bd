import { describe, expect, it } from 'vitest';
import {
  decodeMessageCursor,
  encodeMessageCursor,
  evaluateOutboundMessagingPolicy,
  isValidConversationTransition,
  isValidDeliveryTransition,
  SendMessageSchema,
} from './inbox.js';

describe('Phase 06 Inbox Contracts (TEST-013)', () => {
  describe('Cursor pagination encoding/decoding', () => {
    it('round-trips a valid cursor payload and rejects tampered tokens', () => {
      const id = '11111111-1111-4111-8111-111111111111';
      const createdAt = new Date('2026-11-25T10:15:30.000Z');
      const token = encodeMessageCursor({ id, createdAt });
      const decoded = decodeMessageCursor(token);

      expect(decoded).toEqual({ id, createdAt: createdAt.toISOString() });
      expect(decodeMessageCursor('not-valid-base64-json!!')).toBeNull();
      expect(decodeMessageCursor('eyJpZCI6ImJhZCIsImNyZWF0ZWRBdCI6Im5vcGUifQ')).toBeNull();
    });
  });

  describe('Messaging Policy Evaluator (TEST-013)', () => {
    const now = new Date('2026-11-25T12:00:00.000Z');
    const within24h = new Date('2026-11-25T02:00:00.000Z'); // 10h ago
    const within7d = new Date('2026-11-22T12:00:00.000Z'); // 3d ago
    const expired7d = new Date('2026-11-10T12:00:00.000Z'); // 15d ago

    it('blocks sending when channel connection is not ACTIVE', () => {
      const res = evaluateOutboundMessagingPolicy({
        channel: 'MESSENGER',
        connectionStatus: 'EXPIRED',
        messageType: 'TEXT',
        lastCustomerMessageAt: within24h,
        now,
      });

      expect(res.allowed).toBe(false);
      if (!res.allowed) {
        expect(res.errorCode).toBe('CHANNEL_NOT_CONNECTED');
      }
    });

    it('allows standard 24h reply on Messenger/Instagram/WhatsApp when window is open', () => {
      const res = evaluateOutboundMessagingPolicy({
        channel: 'MESSENGER',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: within24h,
        now,
      });

      expect(res).toMatchObject({ allowed: true, mode: 'STANDARD_24H' });
    });

    it('rejects Messenger reply past 24h unless HUMAN_AGENT tag is enabled by human agent', () => {
      const blocked = evaluateOutboundMessagingPolicy({
        channel: 'MESSENGER',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: within7d,
        now,
        useHumanAgentTag: false,
      });
      expect(blocked.allowed).toBe(false);
      if (!blocked.allowed) {
        expect(blocked.errorCode).toBe('PROVIDER_POLICY_REJECTED');
        expect(blocked.reasonCode).toBe('META_HUMAN_AGENT_TAG_REQUIRED');
      }

      const automatedBlocked = evaluateOutboundMessagingPolicy({
        channel: 'INSTAGRAM',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: within7d,
        now,
        useHumanAgentTag: true,
        isAutomatedSender: true,
      });
      expect(automatedBlocked.allowed).toBe(false);
      if (!automatedBlocked.allowed) {
        expect(automatedBlocked.reasonCode).toBe('HUMAN_AGENT_AUTOMATION_BLOCKED');
      }

      const allowedHuman = evaluateOutboundMessagingPolicy({
        channel: 'MESSENGER',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: within7d,
        now,
        useHumanAgentTag: true,
        isAutomatedSender: false,
      });
      expect(allowedHuman).toMatchObject({ allowed: true, mode: 'HUMAN_AGENT_7D' });
    });

    it('blocks Messenger after 7 days even with HUMAN_AGENT', () => {
      const res = evaluateOutboundMessagingPolicy({
        channel: 'MESSENGER',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: expired7d,
        now,
        useHumanAgentTag: true,
      });
      expect(res.allowed).toBe(false);
      if (!res.allowed) {
        expect(res.reasonCode).toBe('META_7D_WINDOW_EXPIRED');
      }
    });

    it('requires approved WhatsApp TEMPLATE after 24h customer care window', () => {
      const blockedText = evaluateOutboundMessagingPolicy({
        channel: 'WHATSAPP',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: within7d,
        now,
      });
      expect(blockedText.allowed).toBe(false);
      if (!blockedText.allowed) {
        expect(blockedText.reasonCode).toBe('WA_TEMPLATE_REQUIRED');
      }

      const allowedTemplate = evaluateOutboundMessagingPolicy({
        channel: 'WHATSAPP',
        connectionStatus: 'ACTIVE',
        messageType: 'TEMPLATE',
        lastCustomerMessageAt: within7d,
        hasTemplateName: true,
        now,
      });
      expect(allowedTemplate).toMatchObject({ allowed: true, mode: 'WHATSAPP_TEMPLATE' });
    });

    it('allows Website Chat without 24h window restriction', () => {
      const res = evaluateOutboundMessagingPolicy({
        channel: 'WEBSITE_CHAT',
        connectionStatus: 'ACTIVE',
        messageType: 'TEXT',
        lastCustomerMessageAt: null,
        now,
      });
      expect(res).toMatchObject({ allowed: true, mode: 'WEBSITE_CHAT_OPEN' });
    });
  });

  describe('Conversation & Delivery state machines', () => {
    it('enforces allowed conversation and delivery status transitions', () => {
      expect(isValidConversationTransition('OPEN', 'RESOLVED')).toBe(true);
      expect(isValidConversationTransition('RESOLVED', 'OPEN')).toBe(true);
      expect(isValidConversationTransition('ARCHIVED', 'RESOLVED')).toBe(false);
      expect(isValidDeliveryTransition('QUEUED', 'SENDING')).toBe(true);
      expect(isValidDeliveryTransition('SENDING', 'SENT')).toBe(true);
      expect(isValidDeliveryTransition('UNKNOWN', 'QUEUED')).toBe(true);
      expect(isValidDeliveryTransition('READ', 'SENT')).toBe(false);
    });

    it('rejects empty outbound messages and enforces TEMPLATE templateName', () => {
      expect(SendMessageSchema.safeParse({ type: 'TEXT' }).success).toBe(false);
      expect(SendMessageSchema.safeParse({ type: 'TEMPLATE', text: 'Hi' }).success).toBe(false);
      expect(
        SendMessageSchema.safeParse({ type: 'TEMPLATE', templateName: 'order_confirmed_bn' }).success,
      ).toBe(true);
    });
  });
});
