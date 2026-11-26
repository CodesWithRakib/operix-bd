import { describe, expect, it } from 'vitest';
import {
  checkAutomationLoopDepth,
  CreateWorkflowSchema,
  evaluateWorkflowConditions,
  redactBangladeshPii,
} from './automation.js';
import {
  extractMarkdownSnippet,
  isKnowledgeArticleOverdue,
  sanitizeKnowledgeMarkdown,
} from './knowledge.js';

describe('Phase 12 Automation, Knowledge Base & AI Contracts', () => {
  it('enforces max loop depth <= 5 and evaluates condition AST deterministically (TEST-091)', () => {
    expect(checkAutomationLoopDepth(1).allowed).toBe(true);
    expect(checkAutomationLoopDepth(5).allowed).toBe(true);
    expect(checkAutomationLoopDepth(6).allowed).toBe(false);

    const def = {
      matchMode: 'AND' as const,
      conditions: [
        { field: 'messageText', operator: 'contains' as const, value: 'delivery charge' },
        { field: 'isUnassigned', operator: 'equals' as const, value: true },
      ],
      actions: [{ type: 'ADD_TAG' as const, config: { tag: 'delivery-inquiry' } }],
    };

    expect(
      evaluateWorkflowConditions(def, {
        messageText: 'Bhai Dhaka inside delivery charge koto?',
        isUnassigned: true,
      }),
    ).toBe(true);

    expect(
      evaluateWorkflowConditions(def, {
        messageText: 'Bhai Dhaka inside delivery charge koto?',
        isUnassigned: false,
      }),
    ).toBe(false);
  });

  it('rejects autonomous financial/outbound actions via ADR-009 schema allowlist', () => {
    const blocked = CreateWorkflowSchema.safeParse({
      name: 'Unsafe Auto Refund',
      triggerEvent: 'order.updated',
      definitionJson: {
        matchMode: 'AND',
        conditions: [],
        actions: [{ type: 'AUTO_REFUND', config: {} }],
      },
    });
    expect(blocked.success).toBe(false);
  });

  it('redacts BD phone numbers, emails, and street addresses before AI prompt dispatch (TEST-092)', () => {
    const raw =
      'Call +8801712345678 or 01812-345678, email buyer.rahim@gmail.com, ship to House 24, Road 11, Banani Dhaka.';
    const { redactedText, redactionCount } = redactBangladeshPii(raw);

    expect(redactedText).not.toContain('01712345678');
    expect(redactedText).not.toContain('01812-345678');
    expect(redactedText).not.toContain('buyer.rahim@gmail.com');
    expect(redactedText).not.toContain('Road 11');
    expect(redactedText).toContain('[PHONE_REDACTED]');
    expect(redactedText).toContain('[EMAIL_REDACTED]');
    expect(redactedText).toContain('[ADDRESS_REDACTED]');
    expect(redactionCount).toBeGreaterThanOrEqual(4);
  });

  it('strips <script>, event handlers, and javascript: URIs from Markdown while keeping plain snippets clean (TEST-098)', () => {
    const dirty =
      '# Delivery SOP\n<script>alert(1)</script>\n<img src="x" onerror="fetch(\'evil\')">\n[Click](javascript:alert(2))\nInside Dhaka **60 BDT** courier fee.';
    const clean = sanitizeKnowledgeMarkdown(dirty);

    expect(clean).not.toContain('<script>');
    expect(clean).not.toContain('onerror=');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('Inside Dhaka **60 BDT** courier fee.');

    const snippet = extractMarkdownSnippet(dirty, 80);
    expect(snippet).toContain('Delivery SOP');
    expect(snippet).toContain('Inside Dhaka 60 BDT courier fee.');

    expect(isKnowledgeArticleOverdue('2025-01-01', 'PUBLISHED', new Date('2026-11-26'))).toBe(true);
    expect(isKnowledgeArticleOverdue('2025-01-01', 'RETIRED', new Date('2026-11-26'))).toBe(false);
  });
});
