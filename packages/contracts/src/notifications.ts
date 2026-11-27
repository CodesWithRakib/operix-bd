import { z } from 'zod';
import { CursorPaginationQuerySchema, OffsetPaginationQuerySchema } from './envelopes.js';
import type { DeliveryStatus } from './enums.js';

export const NotificationChannelSchema = z.enum([
  'IN_APP',
  'EMAIL',
  'SMS',
  'WHATSAPP',
  'WEB_PUSH',
]);
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

export const NotificationSeveritySchema = z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']);
export type NotificationSeverity = z.infer<typeof NotificationSeveritySchema>;

export const NotificationCategorySchema = z.enum([
  'GENERAL',
  'INBOX',
  'ORDERS',
  'COD',
  'COURIER',
  'RETURNS',
  'SLA',
  'BILLING',
  'SUPPORT',
  'SECURITY',
  'TASKS',
]);
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>;

export const NotificationsQuerySchema = CursorPaginationQuerySchema.extend({
  unreadOnly: z.coerce.boolean().optional(),
  category: z.string().trim().max(60).optional(),
  updatedAfter: z.string().datetime().optional(),
});
export type NotificationsQueryDto = z.infer<typeof NotificationsQuerySchema>;

export interface NotificationDto {
  id: string;
  tenantId: string | null;
  recipientUserId: string;
  category: string;
  severity: NotificationSeverity;
  eventKey: string;
  title: string;
  body: string;
  actionUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationRealtimePayload {
  notification: NotificationDto;
  unreadCount?: number;
}

export interface NotificationDeliveryDto {
  id: string;
  notificationId: string;
  channel: NotificationChannel;
  provider: string;
  providerMessageId: string | null;
  status: DeliveryStatus;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
}

export const NotificationDeliveriesQuerySchema = OffsetPaginationQuerySchema.extend({
  notificationId: z.string().uuid().optional(),
  channel: NotificationChannelSchema.optional(),
  status: z.string().trim().max(24).optional(),
});
export type NotificationDeliveriesQueryDto = z.infer<typeof NotificationDeliveriesQuerySchema>;

const HH_MM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const WebPushSubscriptionSchema = z
  .object({
    endpoint: z.string().url().max(1500),
    keys: z
      .object({
        p256dh: z.string().trim().min(16).max(512),
        auth: z.string().trim().min(8).max(256),
      })
      .strict(),
  })
  .strict();
export type WebPushSubscriptionDto = z.infer<typeof WebPushSubscriptionSchema>;

export const NotificationPrefItemSchema = z
  .object({
    category: NotificationCategorySchema,
    inAppEnabled: z.boolean(),
    emailEnabled: z.boolean(),
    pushEnabled: z.boolean(),
    quietHoursStart: z
      .string()
      .trim()
      .regex(HH_MM_REGEX, 'Quiet hours start must be HH:MM (24h)')
      .nullable()
      .optional(),
    quietHoursEnd: z
      .string()
      .trim()
      .regex(HH_MM_REGEX, 'Quiet hours end must be HH:MM (24h)')
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (val) =>
      (Boolean(val.quietHoursStart) && Boolean(val.quietHoursEnd)) ||
      (!val.quietHoursStart && !val.quietHoursEnd),
    { message: 'Both quietHoursStart and quietHoursEnd must be set together' },
  );
export type NotificationPrefItemDto = z.infer<typeof NotificationPrefItemSchema>;

export const UpdateNotificationPrefsSchema = z
  .object({
    preferences: z.array(NotificationPrefItemSchema).min(1).max(20),
    pushSubscription: WebPushSubscriptionSchema.nullable().optional(),
  })
  .strict();
export type UpdateNotificationPrefsDto = z.infer<typeof UpdateNotificationPrefsSchema>;

export interface NotificationPrefDto {
  id: string;
  userId: string;
  category: NotificationCategory | string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  pushEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  hasPushSubscription: boolean;
  updatedAt: string;
}

export const NotificationTemplatesQuerySchema = OffsetPaginationQuerySchema.extend({
  channel: NotificationChannelSchema.optional(),
  locale: z.enum(['en', 'bn']).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type NotificationTemplatesQueryDto = z.infer<typeof NotificationTemplatesQuerySchema>;

export const UpsertNotificationTemplateSchema = z
  .object({
    tenantId: z.string().uuid().nullable().optional(),
    eventKey: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9_.]+$/, 'eventKey must match ^[a-z0-9_.]+$'),
    channel: NotificationChannelSchema,
    locale: z.enum(['en', 'bn']),
    subject: z.string().trim().max(240).nullable().optional(),
    bodyTemplate: z.string().trim().min(1).max(4000),
    isActive: z.boolean().default(true),
  })
  .strict();
export type UpsertNotificationTemplateDto = z.infer<typeof UpsertNotificationTemplateSchema>;

export interface NotificationTemplateDto {
  id: string;
  tenantId: string | null;
  eventKey: string;
  channel: NotificationChannel;
  locale: 'en' | 'bn' | string;
  subject: string | null;
  bodyTemplate: string;
  isActive: boolean;
  updatedAt: string;
}

const MUSTACHE_PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '/': '&#x2F;',
};

export function escapeNotificationHtml(value: string): string {
  return value.replace(/[&<>"'/]/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

const FORBIDDEN_PREVIEW_PII_KEY_RE =
  /(?:phone|mobile|msisdn|contact_number|address|street|house|flat|amount|total|price|cod|bkash|nagad|rocket|card)/i;

const RAW_BD_PHONE_RE = /(?:\+?88)?01[3-9]\d{8}/;

export function assertPiiSafePreview(input: {
  channel: NotificationChannel | 'EMAIL' | 'WEB_PUSH' | string;
  subject?: string | null;
  bodyTemplate?: string | null;
}): void {
  const isSubjectSensitiveChannel =
    input.channel === 'EMAIL' || input.channel === 'WEB_PUSH';
  if (!isSubjectSensitiveChannel) {
    return;
  }

  const fieldsToCheck: Array<{ label: string; text: string | null | undefined }> = [
    { label: 'subject', text: input.subject },
  ];
  if (input.channel === 'WEB_PUSH') {
    fieldsToCheck.push({ label: 'bodyTemplate', text: input.bodyTemplate });
  }

  for (const field of fieldsToCheck) {
    if (!field.text) continue;
    if (RAW_BD_PHONE_RE.test(field.text)) {
      throw new Error(
        `Notification ${input.channel} ${field.label} must not embed phone number PII.`,
      );
    }
    const matches = field.text.matchAll(MUSTACHE_PLACEHOLDER_RE);
    for (const m of matches) {
      const varName = m[1] ?? '';
      if (FORBIDDEN_PREVIEW_PII_KEY_RE.test(varName)) {
        throw new Error(
          `Notification ${input.channel} ${field.label} forbids PII placeholder "{{${varName}}}".`,
        );
      }
    }
  }
}

export function extractTemplateVariables(template: string): string[] {
  const vars = new Set<string>();
  for (const m of template.matchAll(MUSTACHE_PLACEHOLDER_RE)) {
    if (m[1]) vars.add(m[1]);
  }
  return Array.from(vars);
}

export function renderNotificationTemplate(input: {
  template: string;
  vars: Record<string, string | number | boolean | null | undefined>;
  escapeHtmlValues?: boolean;
}): string {
  return input.template.replace(MUSTACHE_PLACEHOLDER_RE, (_full, key: string) => {
    const raw = input.vars[key];
    if (raw === undefined || raw === null) {
      throw new Error(`Missing required template variable: ${key}`);
    }
    const text = String(raw);
    return input.escapeHtmlValues ? escapeNotificationHtml(text) : text;
  });
}

function parseHhMmToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function getLocalMinutesInTimezone(date: Date, timezone: string): number {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const minuteStr = parts.find((p) => p.type === 'minute')?.value ?? '0';
  const hour = Number(hourStr) % 24;
  const minute = Number(minuteStr);
  return hour * 60 + minute;
}

export function isWithinQuietHours(input: {
  now?: Date;
  timezone?: string;
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
  severity?: NotificationSeverity;
}): boolean {
  if (input.severity === 'CRITICAL') {
    return false;
  }
  if (!input.quietHoursStart || !input.quietHoursEnd) {
    return false;
  }

  const startMins = parseHhMmToMinutes(input.quietHoursStart);
  const endMins = parseHhMmToMinutes(input.quietHoursEnd);
  if (startMins === null || endMins === null || startMins === endMins) {
    return false;
  }

  const nowMins = getLocalMinutesInTimezone(
    input.now ?? new Date(),
    input.timezone ?? 'Asia/Dhaka',
  );

  if (startMins < endMins) {
    return nowMins >= startMins && nowMins < endMins;
  }
  // Overnight wrap (e.g. 23:00 -> 08:00)
  return nowMins >= startMins || nowMins < endMins;
}
