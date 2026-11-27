import { z } from 'zod';
import { PermissionKeySchema, type PermissionKey } from './auth.js';
import { OffsetPaginationQuerySchema } from './envelopes.js';

// --- DB-113 / API-152: Consent Ledger ---

export const ConsentSubjectTypeSchema = z.enum(['CLIENT', 'CUSTOMER', 'VISITOR']);
export type ConsentSubjectType = z.infer<typeof ConsentSubjectTypeSchema>;

export const ConsentTypeSchema = z.enum([
  'TESTIMONIAL',
  'WHATSAPP_OPT_IN',
  'SMS_OPT_IN',
  'WIDGET_COOKIES',
]);
export type ConsentType = z.infer<typeof ConsentTypeSchema>;

export const CreateConsentSchema = z
  .object({
    subjectType: ConsentSubjectTypeSchema,
    subjectId: z.string().uuid(),
    consentType: ConsentTypeSchema,
    granted: z.boolean(),
    evidenceRef: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type CreateConsentDto = z.infer<typeof CreateConsentSchema>;

export const ConsentsQuerySchema = OffsetPaginationQuerySchema.extend({
  subjectType: ConsentSubjectTypeSchema.optional(),
  subjectId: z.string().uuid().optional(),
  consentType: ConsentTypeSchema.optional(),
});
export type ConsentsQueryDto = z.infer<typeof ConsentsQuerySchema>;

export interface ConsentRecordDto {
  id: string;
  tenantId: string | null;
  subjectType: ConsentSubjectType | string;
  subjectId: string;
  consentType: ConsentType | string;
  granted: boolean;
  evidenceRef: string | null;
  recordedAt: string;
  revokedAt: string | null;
}

// --- DB-114 / API-143: Privacy Data Requests (Export / Deletion Maker-Checker) ---

export const DataRequestTypeSchema = z.enum(['EXPORT', 'DELETION']);
export type DataRequestType = z.infer<typeof DataRequestTypeSchema>;

export const DataRequestStatusSchema = z.enum([
  'REQUESTED',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
  'REJECTED',
  'FAILED',
]);
export type DataRequestStatus = z.infer<typeof DataRequestStatusSchema>;

export const CreateDataRequestSchema = z
  .object({
    requestType: DataRequestTypeSchema,
    subjectCustomerId: z.string().uuid().nullable().optional(),
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  })
  .strict()
  .refine(
    (val) => val.requestType !== 'DELETION' || Boolean(val.subjectCustomerId),
    {
      message: 'Customer deletion requests must specify a target subjectCustomerId',
      path: ['subjectCustomerId'],
    },
  );
export type CreateDataRequestDto = z.infer<typeof CreateDataRequestSchema>;

export const DecideDataRequestSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']).default('APPROVED'),
    reason: z.string().trim().min(5, 'Decision reason must be at least 5 characters').max(500),
  })
  .strict();
export type DecideDataRequestDto = z.infer<typeof DecideDataRequestSchema>;

export const DataRequestsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: DataRequestStatusSchema.optional(),
  requestType: DataRequestTypeSchema.optional(),
});
export type DataRequestsQueryDto = z.infer<typeof DataRequestsQuerySchema>;

export interface DataRequestDto {
  id: string;
  tenantId: string | null;
  requestType: DataRequestType | string;
  subjectCustomerId: string | null;
  subjectCustomerName?: string | null;
  status: DataRequestStatus | string;
  requestedBy: string;
  requestedByName?: string | null;
  approvedBy: string | null;
  approvedByName?: string | null;
  exportObjectKey: string | null;
  downloadUrl: string | null;
  reason: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// --- DB-115 / API-151: Scoped API Keys ---

export const CreateApiKeySchema = z
  .object({
    tenantId: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2).max(120),
    permissions: z.array(PermissionKeySchema).min(1).max(30),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .strict();
export type CreateApiKeyDto = z.infer<typeof CreateApiKeySchema>;

export const ApiKeysQuerySchema = OffsetPaginationQuerySchema.extend({
  includeRevoked: z.coerce.boolean().optional(),
});
export type ApiKeysQueryDto = z.infer<typeof ApiKeysQuerySchema>;

export interface ApiKeyDto {
  id: string;
  tenantId: string | null;
  name: string;
  keyPrefix: string;
  permissions: PermissionKey[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ApiKeyCreatedDto extends ApiKeyDto {
  plaintextKey: string;
}

// --- Phase 20 Security Log & Sentry Scrubber ---

const SENSITIVE_KEY_PATTERN =
  /password|passphrase|token|secret|authorization|cookie|csrf|encrypted|privatekey|apikey|keyhash|backupcodes/i;
const SENSITIVE_BD_PHONE_RE = /(?:\+?88)?01[3-9]\d{8}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g;
const OPX_KEY_RE = /\bopx_live_[A-Za-z0-9_-]{12,}\b/g;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._-]{8,}/gi;

export function scrubLogText(input: string): string {
  return input
    .replace(OPX_KEY_RE, '[API_KEY_REDACTED]')
    .replace(JWT_RE, '[JWT_REDACTED]')
    .replace(BEARER_RE, 'Bearer [REDACTED]')
    .replace(SENSITIVE_BD_PHONE_RE, '[PHONE_REDACTED]');
}

export function scrubSensitivePiiAndSecrets<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return scrubLogText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitivePiiAndSecrets(item, depth + 1)) as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubSensitivePiiAndSecrets(v, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}
