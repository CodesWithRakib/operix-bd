import { z } from 'zod';
import { OrderStatusSchema, type VerificationOutcome } from './enums.js';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  CallbackScheduleStatusSchema,
  VerificationTaskStatusSchema,
  type CallbackScheduleStatus,
  type VerificationTaskStatus,
} from './enums.js';

export interface AdvisoryRiskFlagDto {
  code: 'PRIOR_RTO_HISTORY' | 'RECENT_DUPLICATE_ORDER' | 'INCOMPLETE_ADDRESS' | string;
  severity: 'INFO' | 'ATTENTION';
  label: string;
  evidence: string;
}

export interface VerificationAttemptDto {
  id: string;
  verificationTaskId: string;
  orderId: string;
  actorUserId: string;
  actorUserName: string | null;
  outcome: VerificationOutcome;
  notes: string | null;
  durationSeconds: number | null;
  createdAt: string;
}

export interface CallbackScheduleDto {
  id: string;
  verificationTaskId: string;
  scheduledFor: string;
  status: CallbackScheduleStatus;
  createdBy: string;
  createdAt: string;
}

export interface OrderVerificationSummaryDto {
  taskId: string;
  status: VerificationTaskStatus;
  attemptCount: number;
  maxAttempts: number;
  advisoryRiskFlags: AdvisoryRiskFlagDto[];
  nextCallbackAt: string | null;
  completedAt: string | null;
  attempts: VerificationAttemptDto[];
}

export interface VerificationTaskLineItemDto {
  id: string;
  productNameSnapshot: string;
  variantNameSnapshot: string;
  skuSnapshot: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}

export interface VerificationTaskDto {
  id: string;
  tenantId: string;
  orderId: string;
  orderNumber: string;
  orderStatus: z.infer<typeof OrderStatusSchema>;
  customerId: string;
  customerDisplayName: string;
  phoneMasked: string;
  phone: string | null;
  district: string;
  area: string;
  addressLine: string | null;
  codCollectibleMinor: number;
  totalMinor: number;
  currency: 'BDT';
  brandName: string | null;
  deliveryPolicyText: string | null;
  refundPolicyText: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  status: VerificationTaskStatus;
  attemptCount: number;
  maxAttempts: number;
  advisoryRiskFlags: AdvisoryRiskFlagDto[];
  nextCallbackAt: string | null;
  isCallbackDue: boolean;
  completedAt: string | null;
  items: VerificationTaskLineItemDto[];
  attempts: VerificationAttemptDto[];
  callbacks: CallbackScheduleDto[];
  createdAt: string;
  updatedAt: string;
}

export const VerificationTasksQuerySchema = OffsetPaginationQuerySchema.extend({
  status: VerificationTaskStatusSchema.optional(),
  assignedUserId: z.string().uuid().optional(),
  dueOnly: z.coerce.boolean().optional(),
});
export type VerificationTasksQueryDto = z.infer<typeof VerificationTasksQuerySchema>;

export const AssignVerificationTaskSchema = z
  .object({
    assignedUserId: z.string().uuid().nullable(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type AssignVerificationTaskDto = z.infer<typeof AssignVerificationTaskSchema>;

export const LogVerificationAttemptSchema = z
  .object({
    outcome: z.enum([
      'CONFIRMED',
      'NO_ANSWER',
      'BUSY',
      'WRONG_NUMBER',
      'CANCEL_REQUESTED',
      'CALLBACK_REQUESTED',
    ]),
    notes: z.string().trim().max(1000).nullable().optional(),
    durationSeconds: z.number().int().min(0).max(86400).nullable().optional(),
    callbackAt: z.string().datetime().nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.outcome === 'CALLBACK_REQUESTED' && !data.callbackAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['callbackAt'],
        message: 'callbackAt is required when outcome is CALLBACK_REQUESTED',
      });
    }
  });
export type LogVerificationAttemptDto = z.infer<typeof LogVerificationAttemptSchema>;

export const ScheduleCallbackSchema = z
  .object({
    scheduledFor: z.string().datetime(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type ScheduleCallbackDto = z.infer<typeof ScheduleCallbackSchema>;

export interface LogVerificationAttemptResponseDto {
  task: VerificationTaskDto;
  orderStatus: z.infer<typeof OrderStatusSchema>;
  callbackSchedule: CallbackScheduleDto | null;
}

export function validateFutureCallbackTimestamp(
  isoTimestamp: string,
  nowMs = Date.now(),
  maxDays = 7,
): Date {
  const target = new Date(isoTimestamp);
  if (Number.isNaN(target.getTime())) {
    throw new Error('Invalid callback timestamp.');
  }
  if (target.getTime() <= nowMs) {
    throw new Error('Callback timestamp must be strictly in the future.');
  }
  const maxAllowedMs = nowMs + maxDays * 24 * 60 * 60 * 1000;
  if (target.getTime() > maxAllowedMs) {
    throw new Error(`Callback timestamp cannot be more than ${maxDays} days in the future.`);
  }
  return target;
}

export const ADVISORY_PROHIBITED_TERMS = ['fraud', 'scammer', 'fake buyer', 'blacklist'] as const;

export function containsProhibitedAdvisoryLabel(text: string): boolean {
  const lower = text.toLowerCase();
  return ADVISORY_PROHIBITED_TERMS.some((term) => lower.includes(term));
}

export { CallbackScheduleStatusSchema, VerificationTaskStatusSchema };
