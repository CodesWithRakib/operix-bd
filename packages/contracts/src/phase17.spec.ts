import { describe, expect, it } from 'vitest';
import {
  CreateTicketSchema,
  DecideApprovalSchema,
  PostTicketMessageSchema,
  SubmitCsatSchema,
  UpdateTicketStatusSchema,
} from './index.js';

describe('Phase 17 Contracts — Portal Approvals & Support Tickets (MOD-011, MOD-019)', () => {
  it('validates DecideApprovalSchema requiring decision and non-trivial reason', () => {
    const valid = DecideApprovalSchema.safeParse({
      decision: 'APPROVED',
      reason: 'Verified customer chat and return photo evidence.',
    });
    expect(valid.success).toBe(true);

    const shortReason = DecideApprovalSchema.safeParse({
      decision: 'REJECTED',
      reason: 'ok',
    });
    expect(shortReason.success).toBe(false);
  });

  it('validates CreateTicketSchema, PostTicketMessageSchema, and SubmitCsatSchema (1..5)', () => {
    const ticket = CreateTicketSchema.safeParse({
      category: 'BILLING_INVOICE',
      priority: 'HIGH',
      subject: 'Question about latest SaaS invoice',
      body: 'Please confirm gateway settlement status for OPX-INV-202611-SEED02.',
    });
    expect(ticket.success).toBe(true);

    const msg = PostTicketMessageSchema.safeParse({
      body: 'Checking IPN logs internally before updating client.',
      isInternalNote: true,
    });
    expect(msg.success).toBe(true);
    expect(msg.data?.isInternalNote).toBe(true);

    expect(SubmitCsatSchema.safeParse({ score: 5, comment: 'Fast resolution!' }).success).toBe(true);
    expect(SubmitCsatSchema.safeParse({ score: 0 }).success).toBe(false);
    expect(SubmitCsatSchema.safeParse({ score: 6 }).success).toBe(false);
    expect(UpdateTicketStatusSchema.safeParse({ status: 'WAITING_ON_CLIENT' }).success).toBe(true);
  });
});
