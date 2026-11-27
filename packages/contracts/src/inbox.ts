import { ALLOWED_UPLOAD_MIME_TYPES, MAX_UPLOAD_BYTES } from '@operix/config';
import { z } from 'zod';
import { CursorPaginationQuerySchema, OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ChannelTypeSchema,
  type ChannelType,
  type ConnectionStatus,
  ConversationStatusSchema,
  type ConversationStatus,
  DeliveryStatusSchema,
  type DeliveryStatus,
  type MessageDirection,
  type MessageSenderType,
  MessageTypeSchema,
  type MessageType,
  PriorityLevelSchema,
  type PriorityLevel,
} from './enums.js';
import type { CustomerSummaryDto } from './customers.js';
import type { ErrorCode } from './errors.js';

export const MAX_ATTACHMENTS_PER_MESSAGE = 5 as const;
export const MAX_TAGS_PER_CONVERSATION = 15 as const;
export const META_STANDARD_WINDOW_HOURS = 24 as const;
export const META_HUMAN_AGENT_WINDOW_DAYS = 7 as const;

export const ALLOWED_CONVERSATION_TRANSITIONS: Record<
  ConversationStatus,
  readonly ConversationStatus[]
> = {
  OPEN: ['PENDING', 'RESOLVED', 'SPAM'],
  PENDING: ['OPEN', 'RESOLVED', 'SPAM'],
  RESOLVED: ['OPEN', 'ARCHIVED', 'SPAM'],
  ARCHIVED: ['OPEN', 'SPAM'],
  SPAM: ['OPEN'],
};

export function isValidConversationTransition(
  from: ConversationStatus,
  to: ConversationStatus,
): boolean {
  return ALLOWED_CONVERSATION_TRANSITIONS[from]?.includes(to) ?? false;
}

export const ALLOWED_DELIVERY_TRANSITIONS: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  QUEUED: ['SENDING', 'FAILED'],
  SENDING: ['SENT', 'FAILED', 'UNKNOWN'],
  SENT: ['DELIVERED', 'READ', 'FAILED'],
  DELIVERED: ['READ'],
  READ: [],
  FAILED: ['QUEUED'],
  UNKNOWN: ['SENT', 'DELIVERED', 'READ', 'FAILED', 'QUEUED'],
};

export function isValidDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus): boolean {
  return ALLOWED_DELIVERY_TRANSITIONS[from]?.includes(to) ?? false;
}

const MessageCursorPayloadSchema = z
  .object({
    createdAt: z.string().datetime(),
    id: z.string().uuid(),
  })
  .strict();

export type MessageCursorPayload = z.infer<typeof MessageCursorPayloadSchema>;

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeUtf8Bytes(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + (((code - 0xd800) << 10) | (next - 0xdc00));
        i += 1;
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

function decodeUtf8Bytes(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b1 = bytes[i] ?? 0;
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
      i += 1;
    } else if ((b1 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const b2 = bytes[i + 1] ?? 0;
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
      i += 2;
    } else if ((b1 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const b2 = bytes[i + 1] ?? 0;
      const b3 = bytes[i + 2] ?? 0;
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
      i += 3;
    } else if ((b1 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const b2 = bytes[i + 1] ?? 0;
      const b3 = bytes[i + 2] ?? 0;
      const b4 = bytes[i + 3] ?? 0;
      const cp =
        (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      i += 4;
    } else {
      throw new Error('Invalid UTF-8 byte sequence');
    }
  }
  return out;
}

function toBase64Url(input: string): string {
  const bytes = encodeUtf8Bytes(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0;
    const b2 = bytes[i + 1];
    const b3 = bytes[i + 2];
    out += BASE64URL_ALPHABET[b1 >> 2] ?? '';
    out += BASE64URL_ALPHABET[((b1 & 0x03) << 4) | ((b2 ?? 0) >> 4)] ?? '';
    if (b2 !== undefined) {
      out += BASE64URL_ALPHABET[((b2 & 0x0f) << 2) | ((b3 ?? 0) >> 6)] ?? '';
    }
    if (b3 !== undefined) {
      out += BASE64URL_ALPHABET[b3 & 0x3f] ?? '';
    }
  }
  return out;
}

function fromBase64Url(encoded: string): string {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) {
    throw new Error('Invalid base64url token');
  }
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i += 4) {
    const c1 = BASE64URL_ALPHABET.indexOf(encoded[i] ?? '');
    const c2 = BASE64URL_ALPHABET.indexOf(encoded[i + 1] ?? '');
    const c3 = i + 2 < encoded.length ? BASE64URL_ALPHABET.indexOf(encoded[i + 2] ?? '') : -1;
    const c4 = i + 3 < encoded.length ? BASE64URL_ALPHABET.indexOf(encoded[i + 3] ?? '') : -1;
    if (c1 < 0 || c2 < 0) {
      throw new Error('Malformed base64url sequence');
    }
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) {
      bytes.push(((c2 & 0x0f) << 4) | (c3 >> 2));
    }
    if (c4 >= 0) {
      bytes.push(((c3 & 0x03) << 6) | c4);
    }
  }
  return decodeUtf8Bytes(bytes);
}

export function encodeMessageCursor(cursor: { createdAt: Date | string; id: string }): string {
  const iso =
    cursor.createdAt instanceof Date ? cursor.createdAt.toISOString() : cursor.createdAt;
  return toBase64Url(JSON.stringify({ createdAt: iso, id: cursor.id }));
}

export function decodeMessageCursor(rawCursor: string): MessageCursorPayload | null {
  try {
    const json = fromBase64Url(rawCursor);
    const parsed = MessageCursorPayloadSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function computeConversationWindows(
  channel: ChannelType,
  lastCustomerMessageAt: Date | string | null,
): {
  windowExpiresAt: Date | null;
  humanAgentEligibleUntil: Date | null;
} {
  if (!lastCustomerMessageAt || channel === 'WEBSITE_CHAT') {
    return { windowExpiresAt: null, humanAgentEligibleUntil: null };
  }
  const baseMs =
    lastCustomerMessageAt instanceof Date
      ? lastCustomerMessageAt.getTime()
      : Date.parse(lastCustomerMessageAt);
  if (Number.isNaN(baseMs)) {
    return { windowExpiresAt: null, humanAgentEligibleUntil: null };
  }
  const windowExpiresAt = new Date(baseMs + META_STANDARD_WINDOW_HOURS * 60 * 60 * 1000);
  const humanAgentEligibleUntil =
    channel === 'MESSENGER' || channel === 'INSTAGRAM'
      ? new Date(baseMs + META_HUMAN_AGENT_WINDOW_DAYS * 24 * 60 * 60 * 1000)
      : null;
  return { windowExpiresAt, humanAgentEligibleUntil };
}

export type OutboundPolicyMode =
  | 'STANDARD_24H'
  | 'HUMAN_AGENT_7D'
  | 'WHATSAPP_TEMPLATE'
  | 'WEBSITE_CHAT_OPEN';

export type OutboundPolicyEvaluation =
  | {
      allowed: true;
      mode: OutboundPolicyMode;
      windowExpiresAt: string | null;
      humanAgentEligibleUntil: string | null;
    }
  | {
      allowed: false;
      errorCode: Extract<ErrorCode, 'CHANNEL_NOT_CONNECTED' | 'PROVIDER_POLICY_REJECTED'>;
      reasonCode: string;
      messageEn: string;
      messageBn: string;
      windowExpiresAt: string | null;
      humanAgentEligibleUntil: string | null;
    };

export function evaluateOutboundMessagingPolicy(input: {
  channel: ChannelType;
  connectionStatus: ConnectionStatus;
  messageType: MessageType;
  lastCustomerMessageAt: Date | string | null;
  now?: Date;
  useHumanAgentTag?: boolean;
  isAutomatedSender?: boolean;
  hasTemplateName?: boolean;
}): OutboundPolicyEvaluation {
  const now = input.now ?? new Date();
  const { windowExpiresAt, humanAgentEligibleUntil } = computeConversationWindows(
    input.channel,
    input.lastCustomerMessageAt,
  );
  const windowIso = windowExpiresAt?.toISOString() ?? null;
  const humanAgentIso = humanAgentEligibleUntil?.toISOString() ?? null;

  if (input.connectionStatus !== 'ACTIVE') {
    return {
      allowed: false,
      errorCode: 'CHANNEL_NOT_CONNECTED',
      reasonCode: 'CHANNEL_INACTIVE',
      messageEn: `Channel connection status is ${input.connectionStatus}; reconnect or activate the channel before sending messages.`,
      messageBn: 'চ্যানেল সংযোগ সক্রিয় নয়; মেসেজ পাঠানোর আগে চ্যানেল পুনরায় সংযুক্ত করুন।',
      windowExpiresAt: windowIso,
      humanAgentEligibleUntil: humanAgentIso,
    };
  }

  if (input.channel === 'WEBSITE_CHAT') {
    return {
      allowed: true,
      mode: 'WEBSITE_CHAT_OPEN',
      windowExpiresAt: null,
      humanAgentEligibleUntil: null,
    };
  }

  const withinStandardWindow = windowExpiresAt !== null && now.getTime() <= windowExpiresAt.getTime();

  if (input.channel === 'WHATSAPP') {
    if (withinStandardWindow) {
      return {
        allowed: true,
        mode: 'STANDARD_24H',
        windowExpiresAt: windowIso,
        humanAgentEligibleUntil: null,
      };
    }
    if (input.messageType === 'TEMPLATE' && input.hasTemplateName) {
      return {
        allowed: true,
        mode: 'WHATSAPP_TEMPLATE',
        windowExpiresAt: windowIso,
        humanAgentEligibleUntil: null,
      };
    }
    return {
      allowed: false,
      errorCode: 'PROVIDER_POLICY_REJECTED',
      reasonCode: 'WA_TEMPLATE_REQUIRED',
      messageEn:
        'WhatsApp 24-hour customer care window has expired. Send an approved WhatsApp template message instead.',
      messageBn:
        'হোয়াটসঅ্যাপের ২৪ ঘণ্টার কাস্টমার কেয়ার উইন্ডো শেষ হয়েছে। অনুমোদিত WhatsApp টেমপ্লেট মেসেজ পাঠান।',
      windowExpiresAt: windowIso,
      humanAgentEligibleUntil: null,
    };
  }

  // MESSENGER / INSTAGRAM policy
  if (withinStandardWindow) {
    return {
      allowed: true,
      mode: 'STANDARD_24H',
      windowExpiresAt: windowIso,
      humanAgentEligibleUntil: humanAgentIso,
    };
  }

  if (input.isAutomatedSender) {
    return {
      allowed: false,
      errorCode: 'PROVIDER_POLICY_REJECTED',
      reasonCode: 'HUMAN_AGENT_AUTOMATION_BLOCKED',
      messageEn:
        'Automated workflows or bots cannot send messages after the 24-hour Meta messaging window.',
      messageBn:
        '২৪ ঘণ্টার মেসেজিং উইন্ডো শেষ হওয়ার পর অটোমেশন বা বট মেসেজ পাঠাতে পারে না।',
      windowExpiresAt: windowIso,
      humanAgentEligibleUntil: humanAgentIso,
    };
  }

  const withinHumanAgentWindow =
    humanAgentEligibleUntil !== null && now.getTime() <= humanAgentEligibleUntil.getTime();

  if (input.useHumanAgentTag && withinHumanAgentWindow) {
    return {
      allowed: true,
      mode: 'HUMAN_AGENT_7D',
      windowExpiresAt: windowIso,
      humanAgentEligibleUntil: humanAgentIso,
    };
  }

  if (withinHumanAgentWindow) {
    return {
      allowed: false,
      errorCode: 'PROVIDER_POLICY_REJECTED',
      reasonCode: 'META_HUMAN_AGENT_TAG_REQUIRED',
      messageEn:
        'The 24-hour standard reply window has closed. Enable HUMAN_AGENT extended tag (valid up to 7 days from customer reply) to send a manual agent message.',
      messageBn:
        '২৪ ঘণ্টার স্ট্যান্ডার্ড উত্তর উইন্ডো বন্ধ হয়েছে। ৭ দিনের মধ্যে ম্যানুয়াল উত্তর পাঠাতে HUMAN_AGENT ট্যাগ সক্রিয় করুন।',
      windowExpiresAt: windowIso,
      humanAgentEligibleUntil: humanAgentIso,
    };
  }

  return {
    allowed: false,
    errorCode: 'PROVIDER_POLICY_REJECTED',
    reasonCode: 'META_7D_WINDOW_EXPIRED',
    messageEn:
      'Both the 24-hour standard window and 7-day HUMAN_AGENT window have expired. Wait for a new customer message before replying.',
    messageBn:
      '২৪ ঘণ্টা ও ৭ দিনের HUMAN_AGENT উত্তর উইন্ডো উভয়ই শেষ হয়েছে। গ্রাহকের নতুন মেসেজের জন্য অপেক্ষা করুন।',
    windowExpiresAt: windowIso,
    humanAgentEligibleUntil: humanAgentIso,
  };
}

export const ConversationPresetQueueSchema = z.enum(['all', 'assigned', 'unassigned']);
export type ConversationPresetQueue = z.infer<typeof ConversationPresetQueueSchema>;

export const ConversationsQuerySchema = OffsetPaginationQuerySchema.extend({
  queue: ConversationPresetQueueSchema.optional(),
  channel: ChannelTypeSchema.optional(),
  status: ConversationStatusSchema.optional(),
  priority: PriorityLevelSchema.optional(),
  assignedUserId: z.string().uuid().optional(),
  unreadOnly: z.coerce.boolean().optional(),
  updatedAfter: z.string().datetime().optional(),
});
export type ConversationsQueryDto = z.infer<typeof ConversationsQuerySchema>;

export const AssignConversationSchema = z
  .object({
    assignedUserId: z.string().uuid().nullable().optional(),
    assignedTeamId: z.string().uuid().nullable().optional(),
    reason: z.string().trim().max(160).optional(),
  })
  .strict();
export type AssignConversationDto = z.infer<typeof AssignConversationSchema>;

export const ResolveConversationSchema = z
  .object({
    resolutionNote: z.string().trim().max(500).optional(),
  })
  .strict();
export type ResolveConversationDto = z.infer<typeof ResolveConversationSchema>;

export const ReopenConversationSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type ReopenConversationDto = z.infer<typeof ReopenConversationSchema>;

export const UpdateConversationTagsSchema = z
  .object({
    tags: z
      .array(z.string().trim().min(1).max(64))
      .max(MAX_TAGS_PER_CONVERSATION, `Maximum ${MAX_TAGS_PER_CONVERSATION} tags allowed per conversation`),
  })
  .strict();
export type UpdateConversationTagsDto = z.infer<typeof UpdateConversationTagsSchema>;

export const MessagesCursorQuerySchema = CursorPaginationQuerySchema.extend({
  afterMessageId: z.string().uuid().optional(),
});
export type MessagesCursorQueryDto = z.infer<typeof MessagesCursorQuerySchema>;

export const AllowedUploadMimeSchema = z.enum(ALLOWED_UPLOAD_MIME_TYPES);
export type AllowedUploadMime = z.infer<typeof AllowedUploadMimeSchema>;

export const PresignAttachmentSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    mimeType: AllowedUploadMimeSchema,
    sizeBytes: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_UPLOAD_BYTES, `Maximum file size is ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB`),
  })
  .strict();
export type PresignAttachmentDto = z.infer<typeof PresignAttachmentSchema>;

export const AttachmentInputSchema = z
  .object({
    objectKey: z.string().trim().min(1).max(500),
    fileName: z.string().trim().min(1).max(255),
    mimeType: AllowedUploadMimeSchema,
    sizeBytes: z.coerce.number().int().min(1).max(MAX_UPLOAD_BYTES),
  })
  .strict();
export type AttachmentInputDto = z.infer<typeof AttachmentInputSchema>;

export const SendMessageSchema = z
  .object({
    type: MessageTypeSchema.default('TEXT'),
    text: z.string().trim().min(1).max(4000).optional(),
    attachmentKeys: z.array(z.string().trim().min(1).max(500)).max(MAX_ATTACHMENTS_PER_MESSAGE).optional(),
    attachments: z.array(AttachmentInputSchema).max(MAX_ATTACHMENTS_PER_MESSAGE).optional(),
    templateName: z.string().trim().min(1).max(150).optional(),
    templateVars: z.record(z.string(), z.string()).optional(),
    replyToMessageId: z.string().uuid().optional(),
    useHumanAgentTag: z.boolean().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasText = Boolean(val.text && val.text.trim().length > 0);
    const hasAttachments =
      Boolean(val.attachmentKeys && val.attachmentKeys.length > 0) ||
      Boolean(val.attachments && val.attachments.length > 0);
    const hasTemplate = Boolean(val.templateName && val.templateName.trim().length > 0);

    if (val.type === 'TEMPLATE' && !hasTemplate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['templateName'],
        message: 'templateName is required when message type is TEMPLATE',
      });
    }

    if (!hasText && !hasAttachments && !hasTemplate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['text'],
        message: 'Message must contain text, attachments, or a templateName',
      });
    }
  });
export type SendMessageDto = z.infer<typeof SendMessageSchema>;

export const CreateInternalNoteSchema = z
  .object({
    body: z.string().trim().min(1, 'Internal note body is required').max(4000),
  })
  .strict();
export type CreateInternalNoteDto = z.infer<typeof CreateInternalNoteSchema>;

export const SavedRepliesQuerySchema = OffsetPaginationQuerySchema.extend({
  channelScope: ChannelTypeSchema.optional(),
});
export type SavedRepliesQueryDto = z.infer<typeof SavedRepliesQuerySchema>;

export const SavedReplyShortcutSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/^\/+/, '').toLowerCase())
  .pipe(
    z
      .string()
      .regex(/^[a-z0-9_-]{2,40}$/, 'Shortcut must be 2-40 characters (lowercase letters, numbers, -, _)'),
  );

export const CreateSavedReplySchema = z
  .object({
    shortcut: SavedReplyShortcutSchema,
    title: z.string().trim().min(2).max(150),
    bodyBn: z.string().trim().max(4000).nullable().optional(),
    bodyEn: z.string().trim().min(1).max(4000),
    channelScope: ChannelTypeSchema.nullable().optional(),
  })
  .strict();
export type CreateSavedReplyDto = z.infer<typeof CreateSavedReplySchema>;

export const UpdateSavedReplySchema = z
  .object({
    shortcut: SavedReplyShortcutSchema.optional(),
    title: z.string().trim().min(2).max(150).optional(),
    bodyBn: z.string().trim().max(4000).nullable().optional(),
    bodyEn: z.string().trim().min(1).max(4000).optional(),
    channelScope: ChannelTypeSchema.nullable().optional(),
  })
  .strict();
export type UpdateSavedReplyDto = z.infer<typeof UpdateSavedReplySchema>;

export const NormalizedWebhookEventSchema = z
  .object({
    provider: z.string().trim().min(1).max(40),
    channel: ChannelTypeSchema,
    externalAccountId: z.string().trim().min(1).max(255),
    externalEventId: z.string().trim().min(1).max(255),
    eventType: z.enum(['MESSAGE_RECEIVED', 'MESSAGE_STATUS', 'ECHO']),
    externalThreadId: z.string().trim().min(1).max(255),
    externalUserId: z.string().trim().min(1).max(255),
    externalMessageId: z.string().trim().min(1).max(255).nullable().optional(),
    senderDisplayName: z.string().trim().max(255).nullable().optional(),
    senderAvatarUrl: z.string().trim().max(1000).nullable().optional(),
    senderPhone: z.string().trim().max(40).nullable().optional(),
    messageType: MessageTypeSchema.default('TEXT'),
    body: z.string().max(4000).nullable().optional(),
    attachments: z
      .array(
        z.object({
          url: z.string().max(2000).optional(),
          objectKey: z.string().max(500).optional(),
          fileName: z.string().max(255),
          mimeType: z.string().max(120),
          sizeBytes: z.number().int().min(0).default(0),
        }),
      )
      .default([]),
    deliveryStatus: DeliveryStatusSchema.optional(),
    providerErrorCode: z.string().max(80).nullable().optional(),
    providerErrorMessage: z.string().max(1000).nullable().optional(),
    occurredAt: z.string().datetime(),
    rawSanitized: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type NormalizedWebhookEvent = z.infer<typeof NormalizedWebhookEventSchema>;

export interface ChannelConnectionSummaryDto {
  id: string;
  tenantId: string;
  channel: ChannelType;
  externalAccountId: string;
  displayName: string;
  status: ConnectionStatus;
}

export interface ConversationListDto {
  id: string;
  tenantId: string;
  channelConnectionId: string;
  channel: ChannelType;
  channelDisplayName: string;
  connectionStatus: ConnectionStatus;
  customerId: string;
  customerDisplayName: string;
  customerPhoneMasked: string | null;
  externalThreadId: string;
  status: ConversationStatus;
  priority: PriorityLevel;
  assignedUserId: string | null;
  assignedUserName: string | null;
  assignedTeamId: string | null;
  unreadCount: number;
  lastMessagePreview: string | null;
  lastCustomerMessageAt: string | null;
  lastMessageAt: string;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  windowExpiresAt: string | null;
  humanAgentEligibleUntil: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LinkedOrderSummarySlotDto {
  id: string;
  orderNumber: string;
  status: string;
  totalMinor: number;
  createdAt: string;
}

export interface ConversationDetailDto extends ConversationListDto {
  customer: CustomerSummaryDto;
  linkedOrders: LinkedOrderSummarySlotDto[];
}

export interface MessageAttachmentDto {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageObjectKey: string;
  signedUrl: string;
}

export interface MessageDto {
  id: string;
  tenantId: string;
  conversationId: string;
  externalMessageId: string | null;
  direction: MessageDirection;
  senderType: MessageSenderType;
  messageType: MessageType;
  body: string | null;
  replyToMessageId: string | null;
  deliveryStatus: DeliveryStatus;
  sentByUserId: string | null;
  sentByUserName: string | null;
  providerErrorCode: string | null;
  providerErrorMessage: string | null;
  attachments: MessageAttachmentDto[];
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface InternalNoteDto {
  id: string;
  tenantId: string;
  conversationId: string;
  authorUserId: string;
  authorName: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedReplyDto {
  id: string;
  tenantId: string;
  shortcut: string;
  title: string;
  bodyBn: string | null;
  bodyEn: string;
  channelScope: ChannelType | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssignableAgentDto {
  userId: string;
  fullName: string;
  email: string;
  roleCodes: string[];
}

export interface PresignAttachmentResponseDto {
  uploadUrl: string;
  objectKey: string;
  expiresInSeconds: number;
  storageMode: 'S3' | 'LOCAL_SIMULATED';
}

export const REALTIME_NAMESPACE = '/realtime' as const;
export const REALTIME_EVENTS = {
  JOIN_CONVERSATION: 'inbox.join_conversation',
  LEAVE_CONVERSATION: 'inbox.leave_conversation',
  MESSAGE_RECEIVED: 'inbox.message.received',
  MESSAGE_STATUS_CHANGED: 'inbox.message.status_changed',
  CONVERSATION_ASSIGNED: 'inbox.conversation.assigned',
  CONVERSATION_UPDATED: 'inbox.conversation.updated',
  VERIFICATION_CALLBACK_DUE: 'verification.callback_due',
  VERIFICATION_TASK_UPDATED: 'verification.task.updated',
  COURIER_STATUS_CHANGED: 'courier.status_changed',
  COURIER_BOOKING_UNKNOWN: 'courier.booking_unknown',
  COURIER_FAILED_DELIVERY: 'courier.failed_delivery',
  RETURNS_REQUESTED: 'returns.requested',
  RETURNS_CLIENT_APPROVAL_NEEDED: 'returns.client_approval_needed',
  REFUNDS_EXECUTED: 'refunds.executed',
  SLA_WARNING: 'sla.warning',
  SLA_BREACHED: 'sla.breached',
  QA_REVIEW_COACHING: 'qa.review_failed_coaching',
  REPORT_EXPORT_READY: 'report.export_ready',
  PORTAL_APPROVAL_UPDATED: 'approvals.updated',
  SUPPORT_TICKET_CREATED: 'support.ticket_created',
  SUPPORT_TICKET_UPDATED: 'support.ticket_updated',
  NOTIFICATIONS_CREATED: 'notifications.created',
  RBAC_UPDATED: 'rbac.updated',
} as const;

export interface InboxMessageRealtimePayload {
  tenantId: string;
  conversationId: string;
  message: MessageDto;
}

export interface InboxMessageStatusRealtimePayload {
  tenantId: string;
  conversationId: string;
  messageId: string;
  deliveryStatus: DeliveryStatus;
  externalMessageId: string | null;
  providerErrorCode: string | null;
  providerErrorMessage: string | null;
  sentAt: string | null;
}

export interface InboxConversationAssignedRealtimePayload {
  tenantId: string;
  conversationId: string;
  assignedUserId: string | null;
  assignedUserName: string | null;
  assignedTeamId: string | null;
}
