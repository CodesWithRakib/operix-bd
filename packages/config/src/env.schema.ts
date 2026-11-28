import { z } from 'zod';

const NonEmptySecret = z.string().min(16, 'Secret must be at least 16 characters');

const DEV_DEFAULT_PII_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
const DEV_DEFAULT_PEPPER = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DEV_DEFAULT_CREDS_KEY = 'ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=';

export const ApiEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_URL: z.string().url().default('http://localhost:5000'),
  PORTAL_URL: z.string().url().default('http://localhost:5000'),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5000')
    .transform((val) =>
      val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_MIGRATOR_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: NonEmptySecret.default('dev-only-jwt-access-secret-replace-me-01'),
  JWT_REFRESH_SECRET: NonEmptySecret.default('dev-only-jwt-refresh-secret-replace-me-02'),
  PII_ENCRYPTION_KEY_V1: z.string().min(32).optional(),
  BLIND_INDEX_PEPPER: z.string().min(32).optional(),
  CREDENTIALS_MASTER_KEY_V1: z.string().min(32).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SENTRY_DSN: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().default('operix-bd-dev-private'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SMTP_HOST: z.string().default('smtp-relay.brevo.com'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('Md. Rakib Islam <codeswithrakib@gmail.com>'),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:ops@operixbd.com'),
  SMS_PROVIDER_URL: z.string().url().optional(),
  SMS_API_KEY: z.string().optional(),
  SMS_SENDER_ID: z.string().max(32).optional(),
  SMS_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  // Fail-safe: SMS goes only to SMS_DEV_TRAP_NUMBERS unless explicitly set to 'false'.
  SMS_DEV_SAFE_MODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SMS_DEV_TRAP_NUMBERS: z.string().optional(),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  META_GRAPH_API_VERSION: z.string().default('v26.0'),
  WHATSAPP_EMBEDDED_CONFIG_ID: z.string().optional(),
  WIDGET_VISITOR_JWT_SECRET: NonEmptySecret.default('dev-only-widget-visitor-secret-replace-01'),
  WIDGET_CDN_URL: z.string().url().default('http://localhost:5000/widget.js'),
  AI_PROVIDER_DEFAULT: z.enum(['GEMINI', 'OPENAI', 'LOCAL_MOCK']).default('GEMINI'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-4-hydrogen'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  SSLCOMMERZ_BASE_URL: z.string().url().default('https://sandbox.sslcommerz.com'),
  SSLCOMMERZ_STORE_ID: z.string().optional(),
  SSLCOMMERZ_STORE_PASSWD: z.string().optional(),
  PATHAO_BASE_URL: z.string().url().default('https://courier-api-sandbox.pathao.com'),
  PATHAO_CLIENT_ID: z.string().optional(),
  PATHAO_CLIENT_SECRET: z.string().optional(),
  PATHAO_USERNAME: z.string().optional(),
  PATHAO_PASSWORD: z.string().optional(),
  PATHAO_STORE_ID: z.string().optional(),
  STEADFAST_BASE_URL: z.string().url().default('https://portal.packzy.com/api/v1'),
  STEADFAST_API_KEY: z.string().optional(),
  STEADFAST_SECRET_KEY: z.string().optional(),
  STEADFAST_WEBHOOK_SECRET: z.string().optional(),
  BKASH_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  NAGAD_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type ApiEnv = Omit<
  z.infer<typeof ApiEnvSchema>,
  'PII_ENCRYPTION_KEY_V1' | 'BLIND_INDEX_PEPPER' | 'CREDENTIALS_MASTER_KEY_V1'
> & {
  PII_ENCRYPTION_KEY_V1: string;
  BLIND_INDEX_PEPPER: string;
  CREDENTIALS_MASTER_KEY_V1: string;
};

export const WorkerEnvSchema = ApiEnvSchema.pick({
  NODE_ENV: true,
  DATABASE_URL: true,
  REDIS_URL: true,
  PII_ENCRYPTION_KEY_V1: true,
  BLIND_INDEX_PEPPER: true,
  CREDENTIALS_MASTER_KEY_V1: true,
  LOG_LEVEL: true,
  SENTRY_DSN: true,
  S3_ENDPOINT: true,
  S3_REGION: true,
  S3_BUCKET: true,
  S3_ACCESS_KEY_ID: true,
  S3_SECRET_ACCESS_KEY: true,
  S3_FORCE_PATH_STYLE: true,
  SMTP_HOST: true,
  SMTP_PORT: true,
  SMTP_USER: true,
  SMTP_PASS: true,
  EMAIL_FROM: true,
  VAPID_PUBLIC_KEY: true,
  VAPID_PRIVATE_KEY: true,
  VAPID_SUBJECT: true,
  SMS_PROVIDER_URL: true,
  SMS_API_KEY: true,
  SMS_SENDER_ID: true,
  SMS_TIMEOUT_MS: true,
  SMS_DEV_SAFE_MODE: true,
  SMS_DEV_TRAP_NUMBERS: true,
  META_APP_ID: true,
  META_APP_SECRET: true,
  META_WEBHOOK_VERIFY_TOKEN: true,
  META_GRAPH_API_VERSION: true,
  WHATSAPP_EMBEDDED_CONFIG_ID: true,
  AI_PROVIDER_DEFAULT: true,
  GEMINI_API_KEY: true,
  GEMINI_MODEL: true,
  OPENAI_API_KEY: true,
  OPENAI_MODEL: true,
  SSLCOMMERZ_BASE_URL: true,
  SSLCOMMERZ_STORE_ID: true,
  SSLCOMMERZ_STORE_PASSWD: true,
  PATHAO_BASE_URL: true,
  PATHAO_CLIENT_ID: true,
  PATHAO_CLIENT_SECRET: true,
  PATHAO_USERNAME: true,
  PATHAO_PASSWORD: true,
  PATHAO_STORE_ID: true,
  STEADFAST_BASE_URL: true,
  STEADFAST_API_KEY: true,
  STEADFAST_SECRET_KEY: true,
  STEADFAST_WEBHOOK_SECRET: true,
  BKASH_ENABLED: true,
  NAGAD_ENABLED: true,
});

export type WorkerEnv = Omit<
  z.infer<typeof WorkerEnvSchema>,
  'PII_ENCRYPTION_KEY_V1' | 'BLIND_INDEX_PEPPER' | 'CREDENTIALS_MASTER_KEY_V1'
> & {
  PII_ENCRYPTION_KEY_V1: string;
  BLIND_INDEX_PEPPER: string;
  CREDENTIALS_MASTER_KEY_V1: string;
};

export const WebEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:4000/api/v1'),
  NEXT_PUBLIC_WS_URL: z.string().default('http://localhost:4000'),
  NEXT_PUBLIC_WIDGET_CDN_URL: z.string().default('http://localhost:5000/widget.js'),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().optional(),
});

export type WebEnv = z.infer<typeof WebEnvSchema>;

function formatEnvIssues(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || 'ENV'}: ${issue.message}`).join('; ');
}

function resolveCryptoSecrets<
  T extends {
    NODE_ENV: string;
    PII_ENCRYPTION_KEY_V1?: string;
    BLIND_INDEX_PEPPER?: string;
    CREDENTIALS_MASTER_KEY_V1?: string;
  },
>(data: T) {
  const isProd = data.NODE_ENV === 'production' || data.NODE_ENV === 'staging';
  if (isProd) {
    if (!data.PII_ENCRYPTION_KEY_V1 || !data.BLIND_INDEX_PEPPER || !data.CREDENTIALS_MASTER_KEY_V1) {
      throw new Error(
        'Invalid environment configuration: PII_ENCRYPTION_KEY_V1, BLIND_INDEX_PEPPER, and CREDENTIALS_MASTER_KEY_V1 are required in staging/production',
      );
    }
  }
  return {
    ...data,
    PII_ENCRYPTION_KEY_V1: data.PII_ENCRYPTION_KEY_V1 ?? DEV_DEFAULT_PII_KEY,
    BLIND_INDEX_PEPPER: data.BLIND_INDEX_PEPPER ?? DEV_DEFAULT_PEPPER,
    CREDENTIALS_MASTER_KEY_V1: data.CREDENTIALS_MASTER_KEY_V1 ?? DEV_DEFAULT_CREDS_KEY,
  };
}

export function parseApiEnv(raw: Record<string, string | undefined>): ApiEnv {
  const parsed = ApiEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid API environment configuration: ${formatEnvIssues(parsed.error.issues)}`);
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.DATABASE_URL) {
    throw new Error('Invalid API environment configuration: DATABASE_URL is required in production');
  }
  return resolveCryptoSecrets(parsed.data);
}

export function parseWorkerEnv(raw: Record<string, string | undefined>): WorkerEnv {
  const parsed = WorkerEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid Worker environment configuration: ${formatEnvIssues(parsed.error.issues)}`);
  }
  return resolveCryptoSecrets(parsed.data);
}

export function parseWebEnv(raw: Record<string, string | undefined>): WebEnv {
  const parsed = WebEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid Web environment configuration: ${formatEnvIssues(parsed.error.issues)}`);
  }
  return parsed.data;
}
