import { z } from 'zod';

const NonEmptySecret = z.string().min(16, 'Secret must be at least 16 characters');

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
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: NonEmptySecret.default('dev-only-jwt-access-secret-replace-me-01'),
  JWT_REFRESH_SECRET: NonEmptySecret.default('dev-only-jwt-refresh-secret-replace-me-02'),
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
});

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export const WorkerEnvSchema = ApiEnvSchema.pick({
  NODE_ENV: true,
  DATABASE_URL: true,
  REDIS_URL: true,
  LOG_LEVEL: true,
  SENTRY_DSN: true,
  S3_ENDPOINT: true,
  S3_REGION: true,
  S3_BUCKET: true,
  S3_ACCESS_KEY_ID: true,
  S3_SECRET_ACCESS_KEY: true,
  S3_FORCE_PATH_STYLE: true,
});

export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;

export const WebEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:4000/api/v1'),
  NEXT_PUBLIC_WS_URL: z.string().default('http://localhost:4000'),
  NEXT_PUBLIC_WIDGET_CDN_URL: z.string().default('http://localhost:5000/widget.js'),
});

export type WebEnv = z.infer<typeof WebEnvSchema>;

function formatEnvIssues(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || 'ENV'}: ${issue.message}`).join('; ');
}

export function parseApiEnv(raw: Record<string, string | undefined>): ApiEnv {
  const parsed = ApiEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid API environment configuration: ${formatEnvIssues(parsed.error.issues)}`);
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.DATABASE_URL) {
    throw new Error('Invalid API environment configuration: DATABASE_URL is required in production');
  }
  return parsed.data;
}

export function parseWorkerEnv(raw: Record<string, string | undefined>): WorkerEnv {
  const parsed = WorkerEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid Worker environment configuration: ${formatEnvIssues(parsed.error.issues)}`);
  }
  return parsed.data;
}

export function parseWebEnv(raw: Record<string, string | undefined>): WebEnv {
  const parsed = WebEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid Web environment configuration: ${formatEnvIssues(parsed.error.issues)}`);
  }
  return parsed.data;
}
