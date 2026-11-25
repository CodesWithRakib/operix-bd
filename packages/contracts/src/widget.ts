import { z } from 'zod';
import type { DeliveryStatus, MessageDirection, MessageSenderType } from './enums.js';
import { CursorPaginationQuerySchema } from './envelopes.js';
import { normalizeBdPhone } from './phone.js';

export const WIDGET_NAMESPACE = '/widget' as const;

export const WIDGET_REALTIME_EVENTS = {
  JOIN_THREAD: 'widget.join_thread',
  MESSAGE_RECEIVED: 'widget.message.received',
  MESSAGE_STATUS_CHANGED: 'widget.message.status_changed',
} as const;

export function widgetConversationRoom(tenantId: string, conversationId: string): string {
  return `widget:${tenantId}:${conversationId}`;
}

export function generateWidgetPublicKey(): string {
  const bytes = new Uint8Array(12);
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (webCrypto?.getRandomValues) {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `opx_wk_${hex}`;
}

interface ParsedOrigin {
  protocol: 'http:' | 'https:';
  hostname: string;
  port: string;
  host: string;
  pathname: string;
}

function parseHttpOriginParts(raw: string): ParsedOrigin | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') {
    return null;
  }
  const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?(?:#.*)?$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  const protoLower = `${match[1]!.toLowerCase()}:` as 'http:' | 'https:';
  const authority = match[2]!.toLowerCase();
  const pathname = match[3] ?? '';

  if (!authority || authority.includes('@') || /\s/.test(authority)) {
    return null;
  }

  let hostname = authority;
  let port = '';
  const portMatch = /^(.+):(\d+)$/.exec(authority);
  if (portMatch) {
    hostname = portMatch[1]!;
    const portNum = Number(portMatch[2]);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }
    const isDefault =
      (protoLower === 'https:' && portNum === 443) ||
      (protoLower === 'http:' && portNum === 80);
    port = isDefault ? '' : String(portNum);
  }

  if (!/^[a-z0-9.-]+$/.test(hostname) || hostname.startsWith('.') || hostname.endsWith('.')) {
    return null;
  }

  const host = port ? `${hostname}:${port}` : hostname;
  return { protocol: protoLower, hostname, port, host, pathname };
}

export function normalizeOriginHeader(rawOrigin: string): string | null {
  const parts = parseHttpOriginParts(rawOrigin);
  if (!parts) {
    return null;
  }
  return `${parts.protocol}//${parts.host}`;
}

export function isOriginAllowed(
  originHeader: string | undefined | null,
  allowedOrigins: readonly string[],
): boolean {
  if (!originHeader || allowedOrigins.length === 0) {
    return false;
  }
  const reqParts = parseHttpOriginParts(originHeader);
  if (!reqParts) {
    return false;
  }
  const normalizedRequest = `${reqParts.protocol}//${reqParts.host}`;

  for (const rawAllowed of allowedOrigins) {
    const candidate = rawAllowed.trim().toLowerCase();
    if (!candidate) continue;

    // Support exact subdomain wildcard e.g. https://*.example.com
    const wildcardMatch = /^(https?:)\/\/\*\.([a-z0-9.-]+)(?::(\d+))?$/i.exec(candidate);
    if (wildcardMatch) {
      const proto = wildcardMatch[1]!.toLowerCase();
      const baseDomain = wildcardMatch[2]!.toLowerCase();
      const port = wildcardMatch[3] ?? '';
      if (reqParts.protocol !== proto) continue;
      if (port && reqParts.port !== port) continue;
      if (!port && reqParts.port) continue;
      if (reqParts.hostname === baseDomain || reqParts.hostname.endsWith(`.${baseDomain}`)) {
        return true;
      }
      continue;
    }

    const normalizedAllowed = normalizeOriginHeader(candidate);
    if (normalizedAllowed && normalizedAllowed === normalizedRequest) {
      return true;
    }
  }

  return false;
}

export function validateAllowedWidgetOrigin(
  rawOrigin: string,
  allowHttpLocalhost = true,
): string {
  const trimmed = rawOrigin.trim();
  if (!trimmed) {
    throw new Error('Origin cannot be empty.');
  }

  const wildcardMatch = /^(https?:)\/\/\*\.([a-z0-9.-]+)(?::(\d+))?$/i.exec(trimmed);
  if (wildcardMatch) {
    const proto = wildcardMatch[1]!.toLowerCase();
    const baseDomain = wildcardMatch[2]!.toLowerCase();
    const port = wildcardMatch[3] ? `:${wildcardMatch[3]}` : '';
    if (proto !== 'https:') {
      throw new Error(`Wildcard origin "${trimmed}" must use https://.`);
    }
    if (!baseDomain.includes('.') || baseDomain.startsWith('.')) {
      throw new Error(`Invalid wildcard domain "${baseDomain}".`);
    }
    return `https://*.${baseDomain}${port}`;
  }

  const parts = parseHttpOriginParts(trimmed);
  if (!parts) {
    throw new Error(`Invalid origin URL "${trimmed}". Expected e.g. https://shop.example.com`);
  }

  const isLocalHost = parts.hostname === 'localhost' || parts.hostname === '127.0.0.1';
  if (parts.protocol === 'http:') {
    if (!(allowHttpLocalhost && isLocalHost)) {
      throw new Error(`Origin "${trimmed}" must use HTTPS in production.`);
    }
  }

  if (parts.pathname !== '/' && parts.pathname !== '') {
    throw new Error(`Origin "${trimmed}" must not contain a URL path (${parts.pathname}).`);
  }

  return `${parts.protocol}//${parts.host}`;
}

export const PublicWidgetConfigQuerySchema = z.object({
  widgetKey: z.string().trim().min(6).max(64),
});
export type PublicWidgetConfigQueryDto = z.infer<typeof PublicWidgetConfigQuerySchema>;

export const WidgetSessionRequestSchema = z
  .object({
    widgetKey: z.string().trim().min(6).max(64),
    visitorTokenId: z.string().trim().min(8).max(128).optional(),
    displayName: z.string().trim().min(1).max(120).optional(),
    phone: z
      .string()
      .trim()
      .min(8)
      .max(24)
      .optional()
      .transform((val) => {
        if (!val) return undefined;
        return normalizeBdPhone(val);
      }),
    consentGiven: z.literal(true, {
      message: 'Explicit visitor consent is required before starting live chat.',
    }),
  })
  .strict();
export type WidgetSessionRequestDto = z.infer<typeof WidgetSessionRequestSchema>;

export const WidgetMessagesQuerySchema = CursorPaginationQuerySchema;
export type WidgetMessagesQueryDto = z.infer<typeof WidgetMessagesQuerySchema>;

export const SendWidgetMessageSchema = z
  .object({
    tempId: z.string().trim().min(1).max(128),
    text: z.string().trim().min(1).max(4000),
  })
  .strict();
export type SendWidgetMessageDto = z.infer<typeof SendWidgetMessageSchema>;

export const UpdateWidgetConfigSchema = z
  .object({
    allowedOrigins: z.array(z.string().trim().min(1).max(255)).max(25),
    brandColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/, 'Brand color must be #RRGGBB hex.'),
    welcomeMessageBn: z.string().trim().min(1).max(1000),
    welcomeMessageEn: z.string().trim().min(1).max(1000),
    isEnabled: z.boolean(),
  })
  .strict();
export type UpdateWidgetConfigDto = z.infer<typeof UpdateWidgetConfigSchema>;

export interface PublicWidgetConfigDto {
  widgetKey: string;
  isEnabled: boolean;
  brandColor: string;
  welcomeMessageBn: string;
  welcomeMessageEn: string;
}

export interface WidgetSessionResponseDto {
  visitorJwt: string;
  visitorTokenId: string;
  conversationId: string | null;
  expiresInSeconds: number;
}

export interface WidgetMessageDto {
  id: string;
  conversationId: string;
  direction: MessageDirection;
  senderType: MessageSenderType;
  body: string | null;
  deliveryStatus: DeliveryStatus;
  tempId?: string | null;
  createdAt: string;
}

export interface SendWidgetMessageResponseDto {
  message: WidgetMessageDto;
  conversationId: string;
  refreshedVisitorJwt: string | null;
}

export interface WidgetConfigDto {
  id: string;
  tenantId: string;
  channelConnectionId: string;
  widgetKey: string;
  allowedOrigins: string[];
  brandColor: string;
  welcomeMessageBn: string;
  welcomeMessageEn: string;
  isEnabled: boolean;
  embedScript: string;
  updatedAt: string;
}
