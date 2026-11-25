export const DEFAULT_TIMEZONE = 'Asia/Dhaka' as const;
export const DEFAULT_CURRENCY = 'BDT' as const;
export const POYSHA_PER_BDT = 100 as const;

export const SUPPORTED_LOCALES = ['bn', 'en'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: SupportedLocale = 'bn';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MiB
export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'audio/mpeg',
  'video/mp4',
] as const;

export const API_PREFIX = 'api/v1' as const;
export const HEADER_REQUEST_ID = 'x-request-id' as const;
export const HEADER_TENANT_ID = 'x-tenant-id' as const;
export const HEADER_IDEMPOTENCY_KEY = 'idempotency-key' as const;
export const HEADER_CSRF_TOKEN = 'x-csrf-token' as const;
