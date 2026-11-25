import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ContractStatusSchema,
  LeadActivityTypeSchema,
  LeadStageSchema,
  ProposalStatusSchema,
  type ContractStatus,
  type LeadActivityType,
  type LeadStage,
  type ProposalStatus,
} from './enums.js';
import { MinorUnitSchema } from './money.js';
import { BdPhoneSchema } from './phone.js';

export const ALLOWED_LEAD_STAGE_TRANSITIONS: Record<LeadStage, readonly LeadStage[]> = {
  NEW: ['CONTACTED', 'QUALIFIED', 'LOST'],
  CONTACTED: ['QUALIFIED', 'DEMO', 'LOST'],
  QUALIFIED: ['DEMO', 'PROPOSAL', 'LOST'],
  DEMO: ['PROPOSAL', 'NEGOTIATION', 'LOST'],
  PROPOSAL: ['NEGOTIATION', 'WON', 'LOST'],
  NEGOTIATION: ['WON', 'LOST'],
  LOST: ['CONTACTED'],
  WON: [],
};

export function isValidLeadStageTransition(from: LeadStage, to: LeadStage): boolean {
  if (from === to) {
    return true;
  }
  return ALLOWED_LEAD_STAGE_TRANSITIONS[from].includes(to);
}

export const TenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/,
    'Slug must be 3-64 lowercase alphanumeric characters or hyphens',
  );

export const LeadQuerySchema = OffsetPaginationQuerySchema.extend({
  stage: LeadStageSchema.optional(),
  sourceId: z.string().uuid().optional(),
  assignedTo: z.string().uuid().optional(),
});
export type LeadQueryDto = z.infer<typeof LeadQuerySchema>;

export const CreateLeadSchema = z
  .object({
    businessName: z.string().trim().min(2, 'Business name required').max(200),
    ownerName: z.string().trim().min(2, 'Owner name required').max(180),
    phone: BdPhoneSchema,
    email: z.string().trim().email('Invalid email').max(255).optional().or(z.literal('')),
    niche: z.string().trim().min(2, 'Business niche required').max(100),
    socialPageUrl: z.string().trim().url('Invalid social page URL').max(500).optional().or(z.literal('')),
    socialHandle: z.string().trim().max(120).optional(),
    leadSourceId: z.string().uuid().optional(),
    estimatedMonthlyOrders: z.coerce.number().int().min(0).max(1_000_000).optional(),
    assignedSalesUserId: z.string().uuid().optional(),
    confirmDuplicate: z.boolean().default(false),
    notes: z.string().trim().max(3000).optional(),
  })
  .strict();
export type CreateLeadDto = z.infer<typeof CreateLeadSchema>;

export const UpdateLeadSchema = z
  .object({
    businessName: z.string().trim().min(2).max(200).optional(),
    ownerName: z.string().trim().min(2).max(180).optional(),
    phone: BdPhoneSchema.optional(),
    email: z.string().trim().email().max(255).nullable().optional().or(z.literal('')),
    niche: z.string().trim().min(2).max(100).optional(),
    socialPageUrl: z.string().trim().url().max(500).nullable().optional().or(z.literal('')),
    socialHandle: z.string().trim().max(120).nullable().optional(),
    leadSourceId: z.string().uuid().nullable().optional(),
    estimatedMonthlyOrders: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(),
    stage: LeadStageSchema.optional(),
    lostReason: z.string().trim().max(160).nullable().optional(),
    competitorName: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(3000).nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.stage === 'LOST' && (!val.lostReason || val.lostReason.trim().length < 3)) {
      ctx.addIssue({
        code: 'custom',
        path: ['lostReason'],
        message: 'Moving a lead to LOST requires a lostReason of at least 3 characters.',
      });
    }
  });
export type UpdateLeadDto = z.infer<typeof UpdateLeadSchema>;

export const AssignLeadSchema = z
  .object({
    assignedSalesUserId: z.string().uuid(),
  })
  .strict();
export type AssignLeadDto = z.infer<typeof AssignLeadSchema>;

export const CreateLeadActivitySchema = z
  .object({
    activityType: LeadActivityTypeSchema,
    summary: z.string().trim().min(3, 'Summary required').max(2000),
    outcome: z.string().trim().max(100).optional(),
    nextFollowUpAt: z.string().datetime().optional(),
    completedAt: z.string().datetime().optional(),
  })
  .strict();
export type CreateLeadActivityDto = z.infer<typeof CreateLeadActivitySchema>;

export const ConvertLeadSchema = z
  .object({
    tenantName: z.string().trim().min(2, 'Tenant name required').max(180),
    slug: TenantSlugSchema,
    planId: z.string().uuid('Valid planId required'),
    ownerEmail: z.string().trim().email('Valid owner email required').max(255),
    ownerFullName: z.string().trim().min(2, 'Owner full name required').max(180),
    timezone: z.string().trim().min(2).max(64).default('Asia/Dhaka'),
    locale: z.enum(['bn', 'en']).default('bn'),
  })
  .strict();
export type ConvertLeadDto = z.infer<typeof ConvertLeadSchema>;

export const ArchiveLeadSchema = z
  .object({
    reason: z.string().trim().min(3, 'Reason required').max(500),
  })
  .strict();
export type ArchiveLeadDto = z.infer<typeof ArchiveLeadSchema>;

export const ProposalsQuerySchema = OffsetPaginationQuerySchema.extend({
  leadId: z.string().uuid().optional(),
  status: ProposalStatusSchema.optional(),
});
export type ProposalsQueryDto = z.infer<typeof ProposalsQuerySchema>;

export const CreateProposalSchema = z
  .object({
    leadId: z.string().uuid(),
    planId: z.string().uuid().optional(),
    proposedMonthlyFeeMinor: MinorUnitSchema,
    scopeSummary: z.string().trim().min(5, 'Scope summary required').max(3000),
    status: ProposalStatusSchema.default('DRAFT'),
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format').optional(),
  })
  .strict();
export type CreateProposalDto = z.infer<typeof CreateProposalSchema>;

export const UpdateProposalSchema = z
  .object({
    status: ProposalStatusSchema,
  })
  .strict();
export type UpdateProposalDto = z.infer<typeof UpdateProposalSchema>;

export const ContractsQuerySchema = OffsetPaginationQuerySchema.extend({
  leadId: z.string().uuid().optional(),
  status: ContractStatusSchema.optional(),
});
export type ContractsQueryDto = z.infer<typeof ContractsQuerySchema>;

export const CreateContractSchema = z
  .object({
    leadId: z.string().uuid(),
    proposalId: z.string().uuid().optional(),
    contractNumber: z.string().trim().min(3).max(64),
    documentObjectKey: z.string().trim().max(500).optional(),
    signedAt: z.string().datetime().optional(),
    signerName: z.string().trim().min(2).max(180).optional(),
    status: ContractStatusSchema.default('SIGNED'),
  })
  .strict();
export type CreateContractDto = z.infer<typeof CreateContractSchema>;

export interface LeadSourceDto {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface DuplicateMatchDto {
  leadId: string;
  businessName: string;
  ownerName: string;
  stage: LeadStage;
  matchType: 'PHONE' | 'SOCIAL_HANDLE';
  assignedSalesUserId: string | null;
}

export interface LeadDto {
  id: string;
  businessName: string;
  ownerName: string;
  phoneNormalized: string;
  email: string | null;
  niche: string;
  socialPageUrl: string | null;
  socialHandle: string | null;
  leadSourceId: string | null;
  leadSourceName: string | null;
  stage: LeadStage;
  assignedSalesUserId: string | null;
  assignedSalesName: string | null;
  estimatedMonthlyOrders: number | null;
  lostReason: string | null;
  competitorName: string | null;
  convertedTenantId: string | null;
  convertedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  duplicateWarnings?: DuplicateMatchDto[];
}

export interface LeadActivityDto {
  id: string;
  leadId: string;
  actorUserId: string;
  actorName: string | null;
  activityType: LeadActivityType;
  summary: string;
  outcome: string | null;
  nextFollowUpAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ProposalDto {
  id: string;
  leadId: string;
  leadBusinessName?: string | null;
  version: number;
  planId: string | null;
  planName?: string | null;
  proposedMonthlyFeeMinor: number;
  currency: 'BDT';
  scopeSummary: string;
  status: ProposalStatus;
  validUntil: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContractDto {
  id: string;
  leadId: string;
  leadBusinessName?: string | null;
  proposalId: string | null;
  tenantId: string | null;
  contractNumber: string;
  documentObjectKey: string | null;
  signedAt: string | null;
  signerName: string | null;
  status: ContractStatus;
  createdAt: string;
  updatedAt: string;
}

export interface LeadDetailDto extends LeadDto {
  activities: LeadActivityDto[];
  proposals: ProposalDto[];
  contracts: ContractDto[];
}

export interface ConvertLeadResultDto {
  tenantId: string;
  slug: string;
  subscriptionId: string;
  invitationId: string;
  alreadyConverted: boolean;
}
