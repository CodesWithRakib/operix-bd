import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChecklistBuilderForm } from './ChecklistBuilderDrawer';
import { QaSplitReviewPanel } from './QaSplitReviewView';

describe('Phase 14 Quality & SLA Frontend Components (TEST-059)', () => {
  it('renders split-screen QA review with read-only source snapshot, pinned checklist criteria, and acknowledge panel', () => {
    const html = renderToStaticMarkup(
      createElement(QaSplitReviewPanel, {
        currentUserId: 'agent-1',
        onAcknowledge: async () => undefined,
        detail: {
          review: {
            id: 'rev-1',
            tenantId: 't-1',
            checklistId: 'chk-1',
            checklistVersion: 2,
            templateName: 'Messenger Support Audit',
            targetType: 'CONVERSATION',
            targetId: 'convo-1',
            reviewedUserId: 'agent-1',
            reviewedUserName: 'Nusrat Jahan',
            reviewerUserId: 'qa-1',
            reviewerUserName: 'Farhan Ahmed',
            totalScore: 68,
            passThreshold: 80,
            passed: false,
            severity: 'HIGH',
            feedback: 'Missed outside-Dhaka delivery charge warning.',
            reworkTaskId: 'task-9',
            reworkTaskStatus: 'OPEN',
            acknowledgedAt: null,
            createdAt: '2026-11-26T10:00:00.000Z',
          },
          checklist: {
            id: 'chk-1',
            tenantId: 't-1',
            templateId: 'tpl-1',
            version: 2,
            criteria: [
              { key: 'greeting', label: 'Greeting Tone', maxScore: 30, criticalFail: false },
              { key: 'policy', label: 'Policy Accuracy', maxScore: 70, criticalFail: true },
            ],
            passThreshold: 80,
            isPublished: true,
            createdAt: '2026-11-25T10:00:00.000Z',
          },
          items: [
            {
              id: 'item-1',
              criterionKey: 'greeting',
              label: 'Greeting Tone',
              score: 28,
              maxScore: 30,
              evidenceNote: 'Warm opening',
            },
            {
              id: 'item-2',
              criterionKey: 'policy',
              label: 'Policy Accuracy',
              score: 40,
              maxScore: 70,
              evidenceNote: 'Omitted 130 BDT outside-Dhaka charge',
            },
          ],
          sourceSnapshot: {
            readOnly: true,
            targetType: 'CONVERSATION',
            targetId: 'convo-1',
            title: 'Conversation with Rahim Uddin',
            summary: 'Buyer asked about Sylhet COD delivery fee',
            status: 'RESOLVED',
            createdAt: '2026-11-26T09:00:00.000Z',
            metadata: { priority: 'HIGH' },
            timeline: [
              {
                id: 'msg-1',
                actor: 'Rahim Uddin',
                role: 'CUSTOMER',
                body: 'Sylhet delivery charge koto?',
                createdAt: '2026-11-26T09:05:00.000Z',
              },
            ],
          },
        },
      }),
    );

    expect(html).toContain('Read-Only Source (CONVERSATION)');
    expect(html).toContain('Checklist v2');
    expect(html).toContain('Sylhet delivery charge koto?');
    expect(html).toContain('68/100');
    expect(html).toContain('Acknowledge Review');
  });

  it('renders ChecklistBuilderForm displaying exact 100-point criteria total', () => {
    const html = renderToStaticMarkup(
      createElement(ChecklistBuilderForm, {
        isSubmitting: false,
        errorMessage: null,
        onSubmitNewTemplate: async () => undefined,
        onSubmitNewVersion: async () => undefined,
        onCancel: () => undefined,
      }),
    );

    expect(html).toContain('Total: 100 / 100 pts');
    expect(html).toContain('Create &amp; Publish v1');
  });
});
