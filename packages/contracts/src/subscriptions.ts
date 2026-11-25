import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  BillingCycleSchema,
  SubscriptionStatusSchema,
  type BillingCycle,
  type SubscriptionStatus,
  type UsageMetricKey,
} from './enums.js';
import { MinorUnitSchema } from './money.js';

export const ALLOWED_SUBSCRIPTION_TRANSITIONS: Record<
  SubscriptionStatus,
  readonly SubscriptionStatus[]
> = {
  DRAFT: ['PENDING_PAYMENT', 'TRIAL', 'ACTIVE', 'CANCELLED'],
  PENDING_PAYMENT: ['TRIAL', 'ACTIVE', 'CANCELLED', 'EXPIRED'],
  TRIAL: ['ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED', 'EXPIRED'],
  ACTIVE: ['PAST_DUE', 'GRACE', 'SUSPENDED', 'CANCELLED', 'EXPIRED'],
  PAST_DUE: ['ACTIVE', 'GRACE', 'SUSPENDED', 'CANCELLED'],
  GRACE: ['ACTIVE', 'SUSPENDED', 'CANCELLED', 'EXPIRED'],
  SUSPENDED: ['ACTIVE', 'CANCELLED', 'EXPIRED'],
  CANCELLED: [],
  EXPIRED: ['ACTIVE'],
};

export function isValidSubscriptionTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): boolean {
  if (from === to) {
    return true;
  }
  return ALLOWED_SUBSCRIPTION_TRANSITIONS[from].includes(to);
}

export interface QuotaUtilization {
  used: number;
  limit: number;
  percent: number;
  warningLevel: 'OK' | 'WARNING_80' | 'LIMIT_100';
}

export function computeQuotaUtilization(used: number, limit: number): QuotaUtilization {
  if (limit <= 0) {
    return {
      used,
      limit,
      percent: used > 0 ? 100 : 0,
      warningLevel: used > 0 ? 'LIMIT_100' : 'OK',
    };
  }
  const percent = Math.round((used / limit) * 100);
  const warningLevel = percent >= 100 ? 'LIMIT_100' : percent >= 80 ? 'WARNING_80' : 'OK';
  return { used, limit, percent, warningLevel };
}

export const PlanFeatureInputSchema = z
  .object({
    featureKey: z.string().trim().min(2).max(80),
    isEnabled: z.boolean().default(true),
    limitValue: z.coerce.number().int().min(0).nullable().optional(),
  })
  .strict();

export const PlansQuerySchema = OffsetPaginationQuerySchema.extend({
  activeOnly: z.coerce.boolean().optional(),
});
export type PlansQueryDto = z.infer<typeof PlansQuerySchema>;

export const CreatePlanSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_]{2,50}$/, 'Plan code must be uppercase letters, numbers, or underscores'),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional(),
    monthlyPriceMinor: MinorUnitSchema,
    includedOrdersQuota: z.coerce.number().int().min(0).max(10_000_000),
    includedConversationsQuota: z.coerce.number().int().min(0).max(10_000_000),
    includedCallsQuota: z.coerce.number().int().min(0).max(10_000_000),
    overagePerOrderMinor: MinorUnitSchema.default(0),
    isActive: z.boolean().default(true),
    features: z.array(PlanFeatureInputSchema).default([]),
  })
  .strict();
export type CreatePlanDto = z.infer<typeof CreatePlanSchema>;

export const UpdatePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    monthlyPriceMinor: MinorUnitSchema.optional(),
    includedOrdersQuota: z.coerce.number().int().min(0).max(10_000_000).optional(),
    includedConversationsQuota: z.coerce.number().int().min(0).max(10_000_000).optional(),
    includedCallsQuota: z.coerce.number().int().min(0).max(10_000_000).optional(),
    overagePerOrderMinor: MinorUnitSchema.optional(),
    isActive: z.boolean().optional(),
    features: z.array(PlanFeatureInputSchema).optional(),
  })
  .strict();
export type UpdatePlanDto = z.infer<typeof UpdatePlanSchema>;

export const SubscriptionsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: SubscriptionStatusSchema.optional(),
  tenantId: z.string().uuid().optional(),
});
export type SubscriptionsQueryDto = z.infer<typeof SubscriptionsQuerySchema>;

export const CreateSubscriptionSchema = z
  .object({
    planId: z.string().uuid(),
    billingCycle: BillingCycleSchema.default('MONTHLY'),
    autoRenew: z.boolean().default(true),
    status: SubscriptionStatusSchema.default('ACTIVE'),
  })
  .strict();
export type CreateSubscriptionDto = z.infer<typeof CreateSubscriptionSchema>;

export const SubscriptionActionSchema = z
  .object({
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
  })
  .strict();
export type SubscriptionActionDto = z.infer<typeof SubscriptionActionSchema>;

export interface PlanFeatureDto {
  id: string;
  featureKey: string;
  isEnabled: boolean;
  limitValue: number | null;
}

export interface PlanDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceMinor: number;
  currency: 'BDT';
  includedOrdersQuota: number;
  includedConversationsQuota: number;
  includedCallsQuota: number;
  overagePerOrderMinor: number;
  isActive: boolean;
  isIllustrativeSeed: boolean;
  features: PlanFeatureDto[];
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionDto {
  id: string;
  tenantId: string;
  tenantName?: string;
  tenantSlug?: string;
  planId: string;
  planCode: string;
  planName: string;
  monthlyPriceMinor: number;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  graceEndsAt: string | null;
  cancelledAt: string | null;
  autoRenew: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionUsageDto {
  subscription: SubscriptionDto;
  quotas: {
    orders: QuotaUtilization;
    conversations: QuotaUtilization;
    codCalls: QuotaUtilization;
  };
  features: PlanFeatureDto[];
  warningMetrics: UsageMetricKey[];
}
