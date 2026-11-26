import { z } from 'zod';
import { ClientApprovalStatusSchema, ClientApprovalTypeSchema, type ClientApprovalStatus, type ClientApprovalType } from './enums.js';
import { OffsetPaginationQuerySchema } from './envelopes.js';

export const PortalApprovalsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: ClientApprovalStatusSchema.optional(),
  approvalType: ClientApprovalTypeSchema.optional(),
});
export type PortalApprovalsQueryDto = z.infer<typeof PortalApprovalsQuerySchema>;

export const DecideApprovalSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reason: z.string().trim().min(3).max(500),
});
export type DecideApprovalDto = z.infer<typeof DecideApprovalSchema>;

export interface ClientApprovalDto {
  id: string;
  tenantId: string;
  approvalType: ClientApprovalType | string;
  entityType: string;
  entityId: string;
  requestedBy: string;
  requestedByName: string | null;
  status: ClientApprovalStatus;
  decisionBy: string | null;
  decisionByName: string | null;
  decisionAt: string | null;
  decisionReason: string | null;
  payloadSnapshot: Record<string, unknown>;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DecideApprovalResponseDto {
  approval: ClientApprovalDto;
  downstreamEntityType: string;
  downstreamEntityStatus: string | null;
}

export interface PortalApprovalsSummaryDto {
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
}
