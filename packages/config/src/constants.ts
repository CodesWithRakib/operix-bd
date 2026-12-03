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

export const COOKIE_ACCESS_TOKEN = 'operix_access' as const;
export const COOKIE_REFRESH_TOKEN = 'operix_refresh' as const;
export const COOKIE_CSRF_TOKEN = 'operix_csrf' as const;

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_DAYS = 14;
export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60; // 5 minutes
export const DEV_MFA_BYPASS_OTP = '000000' as const;
export const PASSWORD_RESET_TTL_MINUTES = 15;
export const INVITATION_TTL_HOURS = 72;
export const WS_TICKET_TTL_SECONDS = 30;
export const MIN_PASSWORD_LENGTH = 12;

export const PRIVILEGED_MFA_ROLES = [
  'PLATFORM_OWNER',
  'PLATFORM_ADMIN',
  'FINANCE_MANAGER',
  'OPERATIONS_MANAGER',
] as const;

export const REDIS_REVOKED_SESSION_PREFIX = 'operix:auth:revoked_sid:' as const;
export const REDIS_WS_TICKET_PREFIX = 'operix:auth:ws_ticket:' as const;
export const REDIS_CHANNEL_OAUTH_STATE_PREFIX = 'operix:channels:oauth_state:' as const;
export const CHANNEL_OAUTH_STATE_TTL_SECONDS = 600 as const;
export const REDIS_CHANNEL_OAUTH_SELECTION_PREFIX = 'operix:channels:oauth_selection:' as const;
export const META_GRAPH_API_DEFAULT_VERSION = 'v26.0' as const;
export const REDIS_WIDGET_RATE_LIMIT_PREFIX = 'operix:widget:rl:' as const;
export const WIDGET_RATE_LIMIT_WINDOW_SECONDS = 60 as const;
export const WIDGET_SESSION_RATE_LIMIT_MAX = 30 as const;
export const WIDGET_MESSAGE_RATE_LIMIT_MAX = 20 as const;
export const WIDGET_VISITOR_JWT_TTL_SECONDS = 86400 as const;
export const MAX_CSV_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MiB
export const ORDER_DUPLICATE_WINDOW_HOURS = 24 as const;
export const COD_VERIFICATION_QUEUE = 'cod-verification' as const;
export const COD_CALLBACK_MAX_DAYS = 7 as const;
export const COURIER_BOOKING_QUEUE = 'courier-booking' as const;
export const COURIER_TRACKING_QUEUE = 'courier-tracking' as const;
export const COURIER_BOOKING_LOCK_PREFIX = 'lock:shipment:order:' as const;
export const COURIER_BOOKING_LOCK_TTL_MS = 20_000 as const;
export const COURIER_POLL_INTERVAL_MINUTES = 45 as const;
export const AUTOMATION_EXECUTION_QUEUE = 'automation-execution' as const;
export const AI_ASSISTANCE_QUEUE = 'ai-assistance' as const;
export const NOTIFICATIONS_QUEUE = 'notifications' as const;
export const AUTOMATION_MAX_DEPTH = 5 as const;
export const AI_PROVIDER_TIMEOUT_MS = 15_000 as const;
export const ATTENDANCE_CORRECTION_REASON_MIN_LENGTH = 5 as const;
export const SHIFT_HANDOVER_NOTES_MIN_LENGTH = 5 as const;
export const SLA_MONITOR_QUEUE = 'sla-monitor' as const;
export const QA_SAMPLING_QUEUE = 'qa-sampling' as const;
export const SLA_WARNING_THRESHOLD_PERCENT = 80 as const;
export const SLA_OVERRIDE_REASON_MIN_LENGTH = 10 as const;
export const DEFAULT_QA_PASS_THRESHOLD = 80 as const;
export const REPORT_GENERATION_QUEUE = 'report-generation' as const;
export const REPORT_MAX_QUERY_DAYS = 366 as const;
export const REPORT_EXPORT_TTL_HOURS = 24 as const;
export const REPORT_EXPORT_SIGNED_URL_TTL_SECONDS = 900 as const;
export const REPORT_EXPORT_RATE_LIMIT_MAX = 10 as const;
export const REPORT_EXPORT_RATE_LIMIT_WINDOW_SECONDS = 600 as const;
export const REDIS_REPORT_EXPORT_RL_PREFIX = 'operix:reports:rl:' as const;
export const SUBSCRIPTION_BILLING_QUEUE = 'subscription-billing' as const;
export const INVOICE_NUMBER_PREFIX = 'OPX-INV' as const;
export const INVOICE_RENEWAL_LEAD_DAYS = 5 as const;
export const SUBSCRIPTION_GRACE_DAYS = 7 as const;
export const TICKET_NUMBER_PREFIX = 'TKT' as const;
export const TICKET_AUTO_CLOSE_DAYS = 7 as const;
export const CLIENT_APPROVAL_EXPIRY_HOURS = 72 as const;
export const REDIS_WORKER_HEARTBEAT_PREFIX = 'operix:worker:heartbeat:' as const;
export const WORKER_HEARTBEAT_INTERVAL_MS = 15_000 as const;
export const WORKER_HEARTBEAT_TTL_SECONDS = 45 as const;
export const REDIS_FEATURE_FLAG_PREFIX = 'operix:platform:ff:' as const;
export const FEATURE_FLAG_CACHE_TTL_SECONDS = 30 as const;
export const PLATFORM_ACTION_REASON_MIN_LENGTH = 10 as const;
export const DEFAULT_QUIET_HOURS_START = '23:00' as const;
export const DEFAULT_QUIET_HOURS_END = '08:00' as const;
export const NOTIFICATION_RETENTION_DAYS = 180 as const;
export const WS_PING_INTERVAL_MS = 25_000 as const;
export const WS_PING_TIMEOUT_MS = 20_000 as const;
export const DATA_PRIVACY_QUEUE = 'data-export' as const;
export const PRIVACY_RETENTION_QUEUE = 'privacy-retention' as const;
export const API_KEY_PREFIX = 'opx_live_' as const;
export const OUTBOX_RETENTION_DAYS = 30 as const;
export const WEBHOOK_RETENTION_DAYS = 90 as const;
export const PRIVACY_EXPORT_SIGNED_URL_TTL_SECONDS = 900 as const;
