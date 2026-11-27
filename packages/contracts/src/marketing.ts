import { z } from 'zod';
import { type OffsetPaginationMeta, OffsetPaginationQuerySchema } from './envelopes.js';
import {
  CampaignStatusSchema,
  ReferralRewardStatusSchema,
  type CampaignStatus,
  type ReferralRewardStatus,
} from './enums.js';
import { MinorUnitSchema } from './money.js';

/**
 * Computes Customer Acquisition Cost (CAC) in BDT minor units without division-by-zero / NaN.
 */
export function computeCacMinor(spendMinor: number, convertedCount: number): number | null {
  if (convertedCount <= 0) {
    return null;
  }
  return Math.round(spendMinor / convertedCount);
}

export const CampaignsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: CampaignStatusSchema.optional(),
});
export type CampaignsQueryDto = z.infer<typeof CampaignsQuerySchema>;

export const CreateCampaignSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    channel: z.string().trim().min(2).max(60),
    utmCampaign: z.string().trim().max(100).optional(),
    budgetMinor: MinorUnitSchema,
    spendMinor: MinorUnitSchema.default(0),
    startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
    endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format').optional(),
    status: CampaignStatusSchema.default('ACTIVE'),
    leadIds: z.array(z.string().uuid()).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.endsAt && v.endsAt < v.startsAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'endsAt cannot be earlier than startsAt',
      });
    }
  });
export type CreateCampaignDto = z.infer<typeof CreateCampaignSchema>;

export const ReferralsQuerySchema = OffsetPaginationQuerySchema.extend({
  rewardStatus: ReferralRewardStatusSchema.optional(),
});
export type ReferralsQueryDto = z.infer<typeof ReferralsQuerySchema>;

export const CreateReferralSchema = z
  .object({
    referrerTenantId: z.string().uuid().optional(),
    referrerName: z.string().trim().min(2).max(180),
    referredLeadId: z.string().uuid(),
    rewardAmountMinor: MinorUnitSchema,
    rewardStatus: ReferralRewardStatusSchema.default('PENDING'),
  })
  .strict();
export type CreateReferralDto = z.infer<typeof CreateReferralSchema>;

export interface CampaignMetricsDto {
  id: string;
  name: string;
  channel: string;
  utmCampaign: string | null;
  budgetMinor: number;
  spendMinor: number;
  currency: 'BDT';
  startsAt: string;
  endsAt: string | null;
  status: CampaignStatus;
  leadsCount: number;
  convertedCount: number;
  cacMinor: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignSummaryReportDto {
  campaigns: CampaignMetricsDto[];
  unattributedLeadsCount: number;
  pagination?: OffsetPaginationMeta;
}

export interface ReferralDto {
  id: string;
  referrerTenantId: string | null;
  referrerTenantName: string | null;
  referrerName: string;
  referredLeadId: string;
  referredBusinessName: string;
  referredLeadStage: string;
  rewardStatus: ReferralRewardStatus;
  rewardAmountMinor: number;
  createdAt: string;
  updatedAt: string;
}
