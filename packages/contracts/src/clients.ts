import { z } from 'zod';
import { TenantSlugSchema } from './crm.js';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ClientRoleCodeSchema,
  type MembershipStatus,
  type OnboardingChecklistStatus,
  type RoleCode,
  type SubscriptionStatus,
  type TenantStatus,
  TenantStatusSchema,
  MembershipStatusSchema,
} from './enums.js';
import { MinorUnitSchema } from './money.js';
import { BdPhoneSchema } from './phone.js';

export const ClientsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: TenantStatusSchema.optional(),
  planId: z.string().uuid().optional(),
});
export type ClientsQueryDto = z.infer<typeof ClientsQuerySchema>;

export const CreateDirectClientSchema = z
  .object({
    name: z.string().trim().min(2).max(180),
    slug: TenantSlugSchema,
    ownerEmail: z.string().trim().email().max(255),
    ownerFullName: z.string().trim().min(2).max(180),
    planId: z.string().uuid(),
    niche: z.string().trim().min(2).max(100),
    escalationPhone: BdPhoneSchema.optional(),
    timezone: z.string().trim().min(2).max(64).default('Asia/Dhaka'),
    locale: z.enum(['bn', 'en']).default('bn'),
  })
  .strict();
export type CreateDirectClientDto = z.infer<typeof CreateDirectClientSchema>;

export const UpdateClientProfileSchema = z
  .object({
    legalBusinessName: z.string().trim().min(2).max(200).optional(),
    brandName: z.string().trim().min(2).max(180).optional(),
    niche: z.string().trim().min(2).max(100).optional(),
    facebookPageUrl: z.string().trim().url().max(500).nullable().optional().or(z.literal('')),
    instagramHandle: z.string().trim().max(120).nullable().optional(),
    websiteUrl: z.string().trim().url().max(500).nullable().optional().or(z.literal('')),
    escalationContactName: z.string().trim().min(2).max(180).optional(),
    escalationPhone: BdPhoneSchema.optional(),
    returnAddress: z.string().trim().max(1000).nullable().optional(),
    refundPolicyText: z.string().trim().max(3000).nullable().optional(),
    deliveryPolicyText: z.string().trim().max(3000).nullable().optional(),
  })
  .strict();
export type UpdateClientProfileDto = z.infer<typeof UpdateClientProfileSchema>;

export const UpdateTenantSettingsSchema = z
  .object({
    codVerificationRequired: z.boolean().optional(),
    codMaxAttempts: z.coerce.number().int().min(1).max(10).optional(),
    portalShowConversations: z.boolean().optional(),
    aiEnabled: z.boolean().optional(),
    aiPiiRedaction: z.boolean().optional(),
    refundClientApprovalThresholdMinor: MinorUnitSchema.optional(),
    cancelClientApprovalThresholdMinor: MinorUnitSchema.optional(),
    requireMfaForMembers: z.boolean().optional(),
    retentionDaysMessages: z.coerce.number().int().min(30).max(3650).optional(),
  })
  .strict();
export type UpdateTenantSettingsDto = z.infer<typeof UpdateTenantSettingsSchema>;

export const DayBusinessHourSchema = z
  .object({
    dayOfWeek: z.coerce.number().int().min(0).max(6),
    isOpen: z.boolean(),
    openTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM time format'),
    closeTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM time format'),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.isOpen && v.openTime >= v.closeTime) {
      ctx.addIssue({
        code: 'custom',
        path: ['closeTime'],
        message: 'closeTime must be later than openTime when open',
      });
    }
  });

export const HolidayInputSchema = z
  .object({
    holidayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
    name: z.string().trim().min(2).max(150),
  })
  .strict();

export const PutBusinessHoursSchema = z
  .object({
    hours: z.array(DayBusinessHourSchema).min(1).max(7),
    holidays: z.array(HolidayInputSchema).default([]),
  })
  .strict();
export type PutBusinessHoursDto = z.infer<typeof PutBusinessHoursSchema>;

export const CompleteOnboardingItemSchema = z
  .object({
    isCompleted: z.boolean(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();
export type CompleteOnboardingItemDto = z.infer<typeof CompleteOnboardingItemSchema>;

export const CompleteOnboardingSchema = z
  .object({
    serviceAgreementVersion: z.string().trim().max(32).optional(),
  })
  .strict();
export type CompleteOnboardingDto = z.infer<typeof CompleteOnboardingSchema>;

export const AcceptServiceAgreementSchema = z
  .object({
    version: z.string().trim().min(1).max(32),
    termsHash: z.string().trim().min(16).max(64),
  })
  .strict();
export type AcceptServiceAgreementDto = z.infer<typeof AcceptServiceAgreementSchema>;

export const SuspendClientSchema = z
  .object({
    reason: z.string().trim().min(10, 'Suspension reason must be at least 10 characters').max(1000),
  })
  .strict();
export type SuspendClientDto = z.infer<typeof SuspendClientSchema>;

export const PortalMembersQuerySchema = OffsetPaginationQuerySchema.extend({
  status: MembershipStatusSchema.optional(),
});
export type PortalMembersQueryDto = z.infer<typeof PortalMembersQuerySchema>;

export const InvitePortalMemberSchema = z
  .object({
    email: z.string().trim().email('Valid email address required').max(255),
    roleCode: ClientRoleCodeSchema,
  })
  .strict();
export type InvitePortalMemberDto = z.infer<typeof InvitePortalMemberSchema>;

export const UpdatePortalMemberSchema = z
  .object({
    roleCode: ClientRoleCodeSchema,
  })
  .strict();
export type UpdatePortalMemberDto = z.infer<typeof UpdatePortalMemberSchema>;

export const StaffAssignmentItemSchema = z
  .object({
    userId: z.string().uuid(),
    assignmentRole: z.string().trim().min(2).max(40).default('OPERATIONS_EXECUTIVE'),
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().nullable().optional(),
  })
  .strict();

export const PutClientStaffAssignmentsSchema = z
  .object({
    assignments: z.array(StaffAssignmentItemSchema).max(100),
  })
  .strict();
export type PutClientStaffAssignmentsDto = z.infer<typeof PutClientStaffAssignmentsSchema>;

export interface ClientSummaryDto {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  locale: string;
  timezone: string;
  brandName: string | null;
  niche: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  planName: string | null;
  onboardingStatus: OnboardingChecklistStatus | null;
  createdAt: string;
}

export interface ClientProfileDto {
  id: string;
  tenantId: string;
  legalBusinessName: string;
  brandName: string;
  niche: string;
  facebookPageUrl: string | null;
  instagramHandle: string | null;
  websiteUrl: string | null;
  escalationContactName: string;
  escalationPhone: string;
  returnAddress: string | null;
  refundPolicyText: string | null;
  deliveryPolicyText: string | null;
  updatedAt: string;
}

export interface TenantSettingsDto {
  id: string;
  tenantId: string;
  codVerificationRequired: boolean;
  codMaxAttempts: number;
  portalShowConversations: boolean;
  aiEnabled: boolean;
  aiPiiRedaction: boolean;
  refundClientApprovalThresholdMinor: number;
  cancelClientApprovalThresholdMinor: number;
  requireMfaForMembers: boolean;
  retentionDaysMessages: number;
}

export interface BusinessHourDto {
  dayOfWeek: number;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
}

export interface HolidayDto {
  id: string;
  holidayDate: string;
  name: string;
}

export interface OnboardingItemDto {
  id: string;
  itemKey: string;
  title: string;
  isRequired: boolean;
  isCompleted: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  notes: string | null;
  sortOrder: number;
}

export interface OnboardingChecklistDto {
  id: string;
  tenantId: string;
  status: OnboardingChecklistStatus;
  completedCount: number;
  requiredRemainingCount: number;
  agreementAccepted: boolean;
  canActivate: boolean;
  completedAt: string | null;
  items: OnboardingItemDto[];
}

export interface ServiceAgreementDto {
  id: string;
  tenantId: string;
  version: string;
  termsHash: string;
  acceptedByUserId: string;
  acceptedAt: string;
  ipAddress: string | null;
}

export interface StaffAssignmentDto {
  id: string;
  userId: string;
  userEmail: string;
  userFullName: string;
  tenantId: string;
  assignmentRole: string;
  isActive: boolean;
  startsAt: string;
  endsAt: string | null;
}

export interface TenantMemberDto {
  id: string;
  tenantId: string;
  userId: string;
  email: string;
  fullName: string;
  status: MembershipStatus;
  isPrimaryOwner: boolean;
  roleCode: RoleCode | null;
  roleName: string | null;
  joinedAt: string;
}

export interface ClientDetailDto {
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: TenantStatus;
    timezone: string;
    currency: string;
    locale: string;
    createdAt: string;
  };
  profile: ClientProfileDto | null;
  settings: TenantSettingsDto | null;
  businessHours: BusinessHourDto[];
  holidays: HolidayDto[];
  onboarding: OnboardingChecklistDto | null;
  latestAgreement: ServiceAgreementDto | null;
  staffAssignments: StaffAssignmentDto[];
}
