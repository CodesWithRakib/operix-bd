import {
  DEFAULT_QA_PASS_THRESHOLD,
  SLA_OVERRIDE_REASON_MIN_LENGTH,
} from '@operix/config';
import { z } from 'zod';
import {
  PriorityLevelSchema,
  type PriorityLevel,
  QaReviewTargetSchema,
  type QaReviewTarget,
  QaSeveritySchema,
  type QaSeverity,
  SlaEventTypeSchema,
  type SlaEventType,
  SlaOverrideActionSchema,
  SlaTargetTypeSchema,
  type SlaTargetType,
} from './enums.js';

export const QaChecklistCriterionSchema = z.object({
  key: z.string().trim().min(2).max(64).regex(/^[a-z0-9_]+$/),
  label: z.string().trim().min(2).max(160),
  maxScore: z.coerce.number().int().min(1).max(100),
  criticalFail: z.boolean().default(false),
});
export type QaChecklistCriterionDto = z.infer<typeof QaChecklistCriterionSchema>;

export function validateChecklistWeightTotal(
  criteria: readonly { maxScore: number }[],
): boolean {
  const total = criteria.reduce((acc, item) => acc + item.maxScore, 0);
  return total === 100;
}

const CriteriaArraySchema = z
  .array(QaChecklistCriterionSchema)
  .min(1)
  .max(20)
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.key)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate criterion key "${item.key}"`,
        });
      }
      seen.add(item.key);
    }
    if (!validateChecklistWeightTotal(items)) {
      const sum = items.reduce((acc, item) => acc + item.maxScore, 0);
      ctx.addIssue({
        code: 'custom',
        message: `Checklist criteria maxScore sum must equal 100 (got ${sum})`,
      });
    }
  });

export const CreateQaTemplateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  reviewTarget: QaReviewTargetSchema,
  criteria: CriteriaArraySchema,
  passThreshold: z.coerce.number().int().min(1).max(100).default(DEFAULT_QA_PASS_THRESHOLD),
  publishImmediately: z.boolean().default(true),
  globalScope: z.boolean().default(false),
});
export type CreateQaTemplateDto = z.infer<typeof CreateQaTemplateSchema>;

export const PublishChecklistVersionSchema = z.object({
  criteria: CriteriaArraySchema,
  passThreshold: z.coerce.number().int().min(1).max(100).default(DEFAULT_QA_PASS_THRESHOLD),
  publish: z.boolean().default(true),
});
export type PublishChecklistVersionDto = z.infer<typeof PublishChecklistVersionSchema>;

export const QaTemplatesQuerySchema = z.object({
  reviewTarget: QaReviewTargetSchema.optional(),
  activeOnly: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type QaTemplatesQueryDto = z.infer<typeof QaTemplatesQuerySchema>;

export const SubmitQaReviewItemSchema = z.object({
  criterionKey: z.string().trim().min(2).max(64),
  score: z.coerce.number().int().min(0).max(100),
  evidenceNote: z.string().trim().max(2000).optional().nullable(),
});
export type SubmitQaReviewItemDto = z.infer<typeof SubmitQaReviewItemSchema>;

export const SubmitQaReviewSchema = z.object({
  checklistId: z.string().uuid(),
  targetType: QaReviewTargetSchema,
  targetId: z.string().uuid(),
  items: z.array(SubmitQaReviewItemSchema).min(1).max(20),
  severity: QaSeveritySchema.default('LOW'),
  feedback: z.string().trim().max(4000).optional().nullable(),
  createReworkTask: z.boolean().default(false),
});
export type SubmitQaReviewDto = z.infer<typeof SubmitQaReviewSchema>;

export const AcknowledgeQaReviewSchema = z.object({
  comment: z.string().trim().max(2000).optional().nullable(),
});
export type AcknowledgeQaReviewDto = z.infer<typeof AcknowledgeQaReviewSchema>;

export const QaReviewsQuerySchema = z.object({
  reviewedUserId: z.string().uuid().optional(),
  targetType: QaReviewTargetSchema.optional(),
  passed: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  severity: QaSeveritySchema.optional(),
  unacknowledgedOnly: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type QaReviewsQueryDto = z.infer<typeof QaReviewsQuerySchema>;

export const RunQaSamplingSchema = z.object({
  targetType: QaReviewTargetSchema.optional(),
  limit: z.coerce.number().int().min(1).max(25).default(10),
});
export type RunQaSamplingDto = z.infer<typeof RunQaSamplingSchema>;

export const UpsertSlaPolicySchema = z.object({
  targetType: SlaTargetTypeSchema,
  priority: PriorityLevelSchema.default('NORMAL'),
  firstResponseMinutes: z.coerce.number().int().min(1).max(43_200),
  resolutionMinutes: z.coerce.number().int().min(1).max(43_200),
  useBusinessHours: z.boolean().default(true),
  isActive: z.boolean().default(true),
});
export type UpsertSlaPolicyDto = z.infer<typeof UpsertSlaPolicySchema>;

export const OverrideSlaSchema = z.object({
  entityType: z.string().trim().min(2).max(40),
  entityId: z.string().uuid(),
  action: SlaOverrideActionSchema,
  reason: z.string().trim().min(SLA_OVERRIDE_REASON_MIN_LENGTH).max(2000),
});
export type OverrideSlaDto = z.infer<typeof OverrideSlaSchema>;

export const SlaEventsQuerySchema = z.object({
  entityType: z.string().trim().max(40).optional(),
  entityId: z.string().uuid().optional(),
  eventType: SlaEventTypeSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type SlaEventsQueryDto = z.infer<typeof SlaEventsQuerySchema>;

export interface QaChecklistDto {
  id: string;
  tenantId: string | null;
  templateId: string;
  version: number;
  criteria: QaChecklistCriterionDto[];
  passThreshold: number;
  isPublished: boolean;
  createdAt: string;
}

export interface QaTemplateDto {
  id: string;
  tenantId: string | null;
  name: string;
  reviewTarget: QaReviewTarget;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  latestChecklist: QaChecklistDto | null;
  versions: QaChecklistDto[];
}

export interface QaReviewItemDto {
  id: string;
  criterionKey: string;
  label?: string;
  score: number;
  maxScore: number;
  evidenceNote: string | null;
}

export interface QaReviewDto {
  id: string;
  tenantId: string;
  checklistId: string;
  checklistVersion: number;
  templateName: string;
  targetType: QaReviewTarget;
  targetId: string;
  reviewedUserId: string;
  reviewedUserName: string | null;
  reviewerUserId: string;
  reviewerUserName: string | null;
  totalScore: number;
  passThreshold: number;
  passed: boolean;
  severity: QaSeverity;
  feedback: string | null;
  reworkTaskId: string | null;
  reworkTaskStatus: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface QaSourceSnapshotDto {
  readOnly: true;
  targetType: QaReviewTarget;
  targetId: string;
  title: string;
  summary: string;
  status: string;
  createdAt: string;
  metadata: Record<string, string | number | boolean | null>;
  timeline: Array<{
    id: string;
    actor: string;
    role: string;
    body: string;
    createdAt: string;
  }>;
}

export interface QaReviewDetailDto {
  review: QaReviewDto;
  checklist: QaChecklistDto;
  items: QaReviewItemDto[];
  sourceSnapshot: QaSourceSnapshotDto;
}

export interface QaSampleCandidateDto {
  targetType: QaReviewTarget;
  targetId: string;
  reviewedUserId: string;
  reviewedUserName: string | null;
  title: string;
  status: string;
  occurredAt: string;
  priorityReason: string;
}

export interface SlaPolicyDto {
  id: string;
  tenantId: string;
  targetType: SlaTargetType;
  priority: PriorityLevel;
  firstResponseMinutes: number;
  resolutionMinutes: number;
  useBusinessHours: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SlaEventDto {
  id: string;
  tenantId: string;
  policyId: string;
  entityType: string;
  entityId: string;
  eventType: SlaEventType;
  elapsedBusinessMinutes: number;
  overrideReason: string | null;
  actorUserId: string | null;
  actorUserName: string | null;
  occurredAt: string;
}

export interface SlaMonitorItemDto {
  entityType: string;
  entityId: string;
  entityLabel: string;
  policyId: string;
  targetType: SlaTargetType;
  priority: PriorityLevel;
  targetMinutes: number;
  elapsedBusinessMinutes: number;
  remainingBusinessMinutes: number;
  percentUsed: number;
  currentState: SlaEventType;
  startedAt: string;
  lastEventAt: string;
  overrideReason: string | null;
}

export interface QaSlaReportDto {
  generatedAt: string;
  timezone: string;
  qaSummary: {
    totalReviews: number;
    passedReviews: number;
    failedReviews: number;
    passRatePercent: number;
    averageScore: number;
    pendingAcknowledgments: number;
  };
  topDeductions: Array<{
    criterionKey: string;
    totalDeductedPoints: number;
    occurrences: number;
  }>;
  agentTrends: Array<{
    userId: string;
    userName: string;
    reviewCount: number;
    averageScore: number;
    reworkCount: number;
    acknowledgedCount: number;
  }>;
  slaSummary: {
    totalTracked: number;
    metCount: number;
    warningCount: number;
    breachedCount: number;
    pausedCount: number;
    overriddenCount: number;
    complianceRatePercent: number;
  };
}
