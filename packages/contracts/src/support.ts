import { z } from 'zod';
import {
  PriorityLevelSchema,
  TicketCategorySchema,
  TicketRelatedEntityTypeSchema,
  TicketStatusSchema,
  type PriorityLevel,
  type TicketCategory,
  type TicketEventType,
  type TicketRelatedEntityType,
  type TicketStatus,
} from './enums.js';
import { OffsetPaginationQuerySchema } from './envelopes.js';

export const TicketAttachmentInputSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().min(1).max(20 * 1024 * 1024),
  storageObjectKey: z.string().trim().min(5).max(500),
});
export type TicketAttachmentInputDto = z.infer<typeof TicketAttachmentInputSchema>;

export interface TicketAttachmentDto {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageObjectKey: string;
  signedUrl: string;
}

export const CreateTicketSchema = z.object({
  category: TicketCategorySchema.default('GENERAL'),
  priority: PriorityLevelSchema.default('NORMAL'),
  subject: z.string().trim().min(4).max(255),
  body: z.string().trim().min(4).max(5000),
  attachments: z.array(TicketAttachmentInputSchema).max(5).optional(),
  relatedEntityType: TicketRelatedEntityTypeSchema.optional(),
  relatedEntityId: z.string().uuid().optional(),
});
export type CreateTicketDto = z.infer<typeof CreateTicketSchema>;

export const TicketsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: TicketStatusSchema.optional(),
  priority: PriorityLevelSchema.optional(),
  category: TicketCategorySchema.optional(),
  assignedUserId: z.string().uuid().optional(),
  unassignedOnly: z.coerce.boolean().optional(),
  search: z.string().trim().max(120).optional(),
});
export type TicketsQueryDto = z.infer<typeof TicketsQuerySchema>;

export const PostTicketMessageSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  isInternalNote: z.boolean().default(false),
  attachments: z.array(TicketAttachmentInputSchema).max(5).optional(),
});
export type PostTicketMessageDto = z.infer<typeof PostTicketMessageSchema>;

export const AssignTicketSchema = z.object({
  assignedUserId: z.string().uuid().nullable(),
});
export type AssignTicketDto = z.infer<typeof AssignTicketSchema>;

export const UpdateTicketStatusSchema = z.object({
  status: TicketStatusSchema,
  priority: PriorityLevelSchema.optional(),
  reason: z.string().trim().max(500).optional(),
});
export type UpdateTicketStatusDto = z.infer<typeof UpdateTicketStatusSchema>;

export const SubmitCsatSchema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});
export type SubmitCsatDto = z.infer<typeof SubmitCsatSchema>;

export interface TicketSlaSnapshotDto {
  policyId: string | null;
  targetMinutes: number | null;
  elapsedBusinessMinutes: number;
  remainingMinutes: number | null;
  percentUsed: number;
  state: 'RUNNING' | 'PAUSED' | 'WARNING' | 'BREACHED' | 'MET' | 'NONE';
}

export interface TicketSummaryDto {
  id: string;
  tenantId: string;
  tenantName: string | null;
  ticketNumber: string;
  category: TicketCategory | string;
  priority: PriorityLevel;
  status: TicketStatus;
  subject: string;
  createdBy: string;
  createdByName: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  relatedEntityType: TicketRelatedEntityType | null;
  relatedEntityId: string | null;
  relatedEntityLabel: string | null;
  csatScore: number | null;
  csatComment: string | null;
  resolvedAt: string | null;
  slaState: TicketSlaSnapshotDto['state'];
  slaRemainingMinutes: number | null;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TicketMessageDto {
  id: string;
  tenantId: string;
  ticketId: string;
  senderUserId: string;
  senderName: string | null;
  senderIsStaff: boolean;
  isInternalNote: boolean;
  body: string;
  attachments: TicketAttachmentDto[];
  createdAt: string;
}

export interface TicketEventDto {
  id: string;
  ticketId: string;
  actorUserId: string;
  actorName: string | null;
  eventType: TicketEventType | string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface TicketDetailDto extends TicketSummaryDto {
  messages: TicketMessageDto[];
  events: TicketEventDto[];
  sla: TicketSlaSnapshotDto;
}

export interface TicketAssigneeOptionDto {
  userId: string;
  fullName: string;
  email: string;
  roleCodes: string[];
}
