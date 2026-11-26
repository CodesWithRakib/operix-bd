import { z } from 'zod';
import { AUTOMATION_MAX_DEPTH } from '@operix/config';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  AiTaskTypeSchema,
  AutomationRunStatusSchema,
  type AiProviderCode,
  type AiTaskType,
  type AutomationRunStatus,
  type WorkflowVersionStatus,
} from './enums.js';

export const ALLOWED_AUTOMATION_ACTIONS = [
  'ASSIGN_TASK',
  'ADD_TAG',
  'NOTIFY_USER',
  'CREATE_FOLLOWUP',
  'REQUEST_APPROVAL',
  'GENERATE_REPORT',
] as const;

export const DISALLOWED_AUTOMATION_ACTIONS = [
  'AUTO_REFUND',
  'AUTO_CANCEL_ORDER',
  'AUTO_MODIFY_INVOICE',
  'AUTO_SEND_OUTSIDE_24H',
] as const;

export const AUTOMATION_TRIGGER_EVENTS = [
  'conversation.inbound_received',
  'conversation.unassigned_timeout',
  'order.created',
  'order.updated',
  'verification.escalated',
  'shipment.rto_initiated',
  'knowledge.review_due',
] as const;

export const WorkflowConditionOperatorSchema = z.enum([
  'equals',
  'not_equals',
  'contains',
  'in',
  'exists',
]);
export type WorkflowConditionOperator = z.infer<typeof WorkflowConditionOperatorSchema>;

export const WorkflowConditionNodeSchema = z
  .object({
    field: z.string().trim().min(1).max(120),
    operator: WorkflowConditionOperatorSchema,
    value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
  })
  .strict();
export type WorkflowConditionNode = z.infer<typeof WorkflowConditionNodeSchema>;

export const WorkflowActionNodeSchema = z
  .object({
    type: z
      .string()
      .trim()
      .min(1)
      .refine(
        (val): val is (typeof ALLOWED_AUTOMATION_ACTIONS)[number] =>
          (ALLOWED_AUTOMATION_ACTIONS as readonly string[]).includes(val),
        {
          message:
            'Action is forbidden by ADR-009 or unsupported. Allowed: ASSIGN_TASK, ADD_TAG, NOTIFY_USER, CREATE_FOLLOWUP, REQUEST_APPROVAL, GENERATE_REPORT.',
        },
      ),
    config: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type WorkflowActionNode = z.infer<typeof WorkflowActionNodeSchema>;

export const WorkflowDefinitionSchema = z
  .object({
    matchMode: z.enum(['AND', 'OR']).default('AND'),
    conditions: z.array(WorkflowConditionNodeSchema).max(20).default([]),
    actions: z.array(WorkflowActionNodeSchema).min(1).max(15),
  })
  .strict();
export type WorkflowDefinitionDto = z.infer<typeof WorkflowDefinitionSchema>;

export const CreateWorkflowSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    triggerEvent: z.string().trim().min(2).max(80),
    definitionJson: WorkflowDefinitionSchema,
  })
  .strict();
export type CreateWorkflowDto = z.infer<typeof CreateWorkflowSchema>;

export const UpdateWorkflowSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    triggerEvent: z.string().trim().min(2).max(80).optional(),
    definitionJson: WorkflowDefinitionSchema.optional(),
  })
  .strict();
export type UpdateWorkflowDto = z.infer<typeof UpdateWorkflowSchema>;

export const ToggleWorkflowSchema = z
  .object({
    isEnabled: z.boolean(),
  })
  .strict();
export type ToggleWorkflowDto = z.infer<typeof ToggleWorkflowSchema>;

export const TriggerWorkflowManualSchema = z
  .object({
    payload: z.record(z.string(), z.unknown()).default({}),
    depth: z.number().int().min(1).max(20).default(1),
    simulateStepFailure: z.boolean().optional(),
  })
  .strict();
export type TriggerWorkflowManualDto = z.infer<typeof TriggerWorkflowManualSchema>;

export const WorkflowRunsQuerySchema = OffsetPaginationQuerySchema.extend({
  workflowId: z.string().uuid().optional(),
  status: AutomationRunStatusSchema.optional(),
}).strict();
export type WorkflowRunsQueryDto = z.infer<typeof WorkflowRunsQuerySchema>;

export const RetryWorkflowRunSchema = z
  .object({
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();
export type RetryWorkflowRunDto = z.infer<typeof RetryWorkflowRunSchema>;

export const AiSuggestRequestSchema = z
  .object({
    taskType: AiTaskTypeSchema.default('SUGGEST_REPLY'),
    locale: z.enum(['bn', 'en']).default('bn'),
    additionalContext: z.string().trim().max(500).optional(),
  })
  .strict();
export type AiSuggestRequestDto = z.infer<typeof AiSuggestRequestSchema>;

function readPathValue(source: Record<string, unknown>, path: string): unknown {
  const segments = path.split('.');
  let current: unknown = source;
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Pure deterministic condition AST evaluator used by WorkflowRunnerService & CI unit tests.
 */
export function evaluateWorkflowConditions(
  definition: WorkflowDefinitionDto,
  payload: Record<string, unknown>,
): boolean {
  if (definition.conditions.length === 0) return true;

  const evaluateNode = (cond: WorkflowConditionNode): boolean => {
    const rawVal = readPathValue(payload, cond.field);
    switch (cond.operator) {
      case 'exists':
        return rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '';
      case 'equals':
        return String(rawVal ?? '').toLowerCase() === String(cond.value ?? '').toLowerCase();
      case 'not_equals':
        return String(rawVal ?? '').toLowerCase() !== String(cond.value ?? '').toLowerCase();
      case 'contains': {
        const needle = String(cond.value ?? '').toLowerCase();
        if (!needle) return false;
        if (Array.isArray(rawVal)) {
          return rawVal.some((item) => String(item).toLowerCase().includes(needle));
        }
        return String(rawVal ?? '').toLowerCase().includes(needle);
      }
      case 'in': {
        const list = Array.isArray(cond.value) ? cond.value : [String(cond.value ?? '')];
        const lowerVal = String(rawVal ?? '').toLowerCase();
        return list.some((item) => item.toLowerCase() === lowerVal);
      }
      default:
        return false;
    }
  };

  if (definition.matchMode === 'OR') {
    return definition.conditions.some(evaluateNode);
  }
  return definition.conditions.every(evaluateNode);
}

/**
 * Validates depth <= AUTOMATION_MAX_DEPTH (5) to guarantee deterministic loop termination (TEST-091).
 */
export function checkAutomationLoopDepth(depth: number): { allowed: boolean; maxDepth: number } {
  return {
    allowed: Number.isInteger(depth) && depth >= 1 && depth <= AUTOMATION_MAX_DEPTH,
    maxDepth: AUTOMATION_MAX_DEPTH,
  };
}

/**
 * Strips Bangladesh mobile phone numbers, email addresses, and street/house address strings
 * before transmitting conversation context to any external AI provider (TEST-092).
 */
export function redactBangladeshPii(text: string): {
  redactedText: string;
  redactionCount: number;
} {
  if (!text) return { redactedText: '', redactionCount: 0 };
  let count = 0;

  // BD mobile numbers: +8801712-345678, 8801712345678, 01812-345678, 017 1234 5678
  let out = text.replace(
    /(?:\+?880[-\s]?|0)1[3-9]\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g,
    () => {
      count += 1;
      return '[PHONE_REDACTED]';
    },
  );

  // Email addresses
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, () => {
    count += 1;
    return '[EMAIL_REDACTED]';
  });

  // Street / House / Road / Block / Sector addresses (EN + Banglish patterns)
  out = out.replace(
    /(?:\b(?:house|h|plot|holding|flat|road|rd|street|st|sector|sec|block|blk|lane|avenue|ave|bari|thana)\s*[#:.=-]?\s*[a-z0-9/-]+(?:[\s,]+(?:house|h|plot|road|rd|sector|sec|block|blk|flat|floor|lane|avenue|dhaka|chattogram|chittagong|sylhet|rajshahi|khulna|barishal|rangpur|mymensingh|banani|gulshan|dhanmondi|uttara|mirpur|bashundhara|mohammadpur)[a-z0-9\s,#-]*)*)/gi,
    () => {
      count += 1;
      return '[ADDRESS_REDACTED]';
    },
  );

  return { redactedText: out, redactionCount: count };
}

export interface WorkflowVersionDto {
  id: string;
  workflowId: string;
  version: number;
  definitionJson: WorkflowDefinitionDto;
  status: WorkflowVersionStatus;
  activatedBy: string | null;
  activatedAt: string | null;
  createdAt: string;
}

export interface WorkflowDto {
  id: string;
  tenantId: string;
  name: string;
  triggerEvent: string;
  activeVersionId: string | null;
  activeVersion: number | null;
  latestVersion: number;
  latestStatus: WorkflowVersionStatus;
  isEnabled: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDetailDto extends WorkflowDto {
  versions: WorkflowVersionDto[];
}

export interface WorkflowRunStepDto {
  id: string;
  runId: string;
  stepIndex: number;
  actionType: string;
  status: string;
  outputSnapshot: Record<string, unknown> | null;
  errorMessage: string | null;
  executedAt: string;
}

export interface WorkflowRunDto {
  id: string;
  tenantId: string;
  workflowId: string | null;
  workflowName: string | null;
  workflowVersionId: string;
  versionNumber: number;
  triggerEventId: string;
  depth: number;
  status: AutomationRunStatus;
  inputSnapshot: Record<string, unknown>;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface WorkflowRunDetailDto {
  run: WorkflowRunDto;
  steps: WorkflowRunStepDto[];
}

export interface AiSourceSnippetDto {
  articleId: string;
  title: string;
  snippet: string;
}

export interface AiSuggestionDto {
  suggestionId: string;
  taskType: AiTaskType;
  provider: AiProviderCode;
  model: string;
  text: string;
  disclaimer: 'AI_GENERATED_REVIEW_REQUIRED';
  piiRedacted: boolean;
  redactionCount: number;
  fallbackUsed: boolean;
  sources: AiSourceSnippetDto[];
  latencyMs: number;
}
