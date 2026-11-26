import { describe, expect, it, vi } from 'vitest';
import { QuietHoursService } from './quiet-hours.service.js';
import { TemplateRendererService } from './template-renderer.service.js';

describe('Phase 19 Notification Unit Tests (TEST-085, TEST-086)', () => {
  it('[TEST-085] QuietHoursService handles midnight wrap, category fallback, and CRITICAL P0 bypass', async () => {
    const mockTenantDb = {
      withSystemBypass: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          select: () => ({
            from: () => ({
              where: () => ({
                limit: vi.fn().mockResolvedValue([{ timezone: 'Asia/Dhaka' }]),
                then: undefined,
              }),
            }),
          }),
        }),
      ),
    };

    // Custom mock returning GENERAL preference with 23:00-08:00 quiet hours
    mockTenantDb.withSystemBypass.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      let queryCall = 0;
      return fn({
        select: () => ({
          from: () => {
            queryCall += 1;
            if (queryCall === 1) {
              return {
                where: vi.fn().mockResolvedValue([
                  {
                    id: 'pref-1',
                    userId: 'u-1',
                    category: 'GENERAL',
                    inAppEnabled: true,
                    emailEnabled: true,
                    pushEnabled: true,
                    quietHoursStart: '23:00:00',
                    quietHoursEnd: '08:00:00',
                    pushSubscriptionJson: null,
                  },
                ]),
              };
            }
            return {
              where: () => ({
                limit: vi.fn().mockResolvedValue([{ timezone: 'Asia/Dhaka' }]),
              }),
            };
          },
        }),
      });
    });

    const service = new QuietHoursService(mockTenantDb as never);

    // 02:30 Asia/Dhaka = 20:30 UTC (previous day) -> inside overnight 23:00-08:00 window
    const at0230Bst = new Date('2026-11-26T20:30:00.000Z');
    const normalDecision = await service.evaluateUserPolicy({
      userId: 'u-1',
      tenantId: 't-1',
      category: 'ORDERS',
      severity: 'NORMAL',
      now: at0230Bst,
    });
    expect(normalDecision.withinQuietHours).toBe(true);
    expect(normalDecision.emailAllowed).toBe(false);
    expect(normalDecision.pushAllowed).toBe(false);
    expect(normalDecision.inAppAllowed).toBe(true);

    // CRITICAL severity bypasses quiet hours completely
    const criticalDecision = await service.evaluateUserPolicy({
      userId: 'u-1',
      tenantId: 't-1',
      category: 'SECURITY',
      severity: 'CRITICAL',
      now: at0230Bst,
    });
    expect(criticalDecision.withinQuietHours).toBe(false);
    expect(criticalDecision.emailAllowed).toBe(true);
    expect(criticalDecision.pushAllowed).toBe(true);
  });

  it('[TEST-086] TemplateRendererService resolves tenant+locale precedence, escapes HTML, and blocks PII previews', async () => {
    const mockWhere = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'tpl-global-en',
          tenantId: null,
          eventKey: 'order_created',
          channel: 'EMAIL',
          locale: 'en',
          subject: 'Global Order #{{orderNumber}}',
          bodyTemplate: '<p>Global: {{orderNumber}} for {{customerName}}</p>',
          isActive: true,
        },
        {
          id: 'tpl-tenant-bn',
          tenantId: 't-1',
          eventKey: 'order_created',
          channel: 'EMAIL',
          locale: 'bn',
          subject: 'নতুন অর্ডার #{{orderNumber}}',
          bodyTemplate: '<p>অর্ডার <b>#{{orderNumber}}</b>: {{customerName}}</p>',
          isActive: true,
        },
      ])
      .mockResolvedValueOnce([]);

    const mockTenantDb = {
      withSystemBypass: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          select: () => ({
            from: () => ({
              where: mockWhere,
            }),
          }),
        }),
      ),
    };

    const renderer = new TemplateRendererService(mockTenantDb as never);

    const rendered = await renderer.render({
      tenantId: 't-1',
      eventKey: 'order_created',
      channel: 'EMAIL',
      locale: 'bn',
      vars: {
        orderNumber: 'OPX-509',
        customerName: '<script>evil()</script>',
      },
      fallbackBody: 'Fallback',
    });

    expect(rendered.subject).toBe('নতুন অর্ডার #OPX-509');
    expect(rendered.htmlBody).toContain('&lt;script&gt;evil()&lt;&#x2F;script&gt;');
    expect(rendered.htmlBody).not.toContain('<script>');

    // Reject PII placeholder even if stored or passed as fallback
    await expect(
      renderer.render({
        tenantId: 't-unmatched',
        eventKey: 'missing_key',
        channel: 'WEB_PUSH',
        locale: 'en',
        vars: { customerPhone: '+8801711000111' },
        fallbackSubject: 'Alert',
        fallbackBody: 'Call {{customerPhone}}',
      }),
    ).rejects.toThrow(/forbids PII placeholder/);
  });
});
