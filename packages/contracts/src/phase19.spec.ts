import { describe, expect, it } from 'vitest';
import {
  REALTIME_EVENTS,
  UpdateNotificationPrefsSchema,
  UpsertNotificationTemplateSchema,
  assertPiiSafePreview,
  escapeNotificationHtml,
  isWithinQuietHours,
  renderNotificationTemplate,
} from './index.js';

describe('Phase 19 Notification Contracts, Quiet Hours & Template Safety (TEST-085, TEST-086)', () => {
  it('[TEST-085] evaluates overnight wrap quiet hours in Asia/Dhaka and bypasses CRITICAL severity', () => {
    // 23:30 Asia/Dhaka = 17:30 UTC
    const dhaka2330 = new Date('2026-11-26T17:30:00.000Z');
    // 07:15 Asia/Dhaka = 01:15 UTC
    const dhaka0715 = new Date('2026-11-27T01:15:00.000Z');
    // 14:00 Asia/Dhaka = 08:00 UTC
    const dhaka1400 = new Date('2026-11-26T08:00:00.000Z');

    expect(
      isWithinQuietHours({
        now: dhaka2330,
        timezone: 'Asia/Dhaka',
        quietHoursStart: '23:00',
        quietHoursEnd: '08:00',
        severity: 'NORMAL',
      }),
    ).toBe(true);

    expect(
      isWithinQuietHours({
        now: dhaka0715,
        timezone: 'Asia/Dhaka',
        quietHoursStart: '23:00',
        quietHoursEnd: '08:00',
        severity: 'HIGH',
      }),
    ).toBe(true);

    expect(
      isWithinQuietHours({
        now: dhaka1400,
        timezone: 'Asia/Dhaka',
        quietHoursStart: '23:00',
        quietHoursEnd: '08:00',
        severity: 'NORMAL',
      }),
    ).toBe(false);

    // P0 CRITICAL alerts bypass quiet hours cleanly
    expect(
      isWithinQuietHours({
        now: dhaka2330,
        timezone: 'Asia/Dhaka',
        quietHoursStart: '23:00',
        quietHoursEnd: '08:00',
        severity: 'CRITICAL',
      }),
    ).toBe(false);
  });

  it('[TEST-086] escapes HTML entities and rejects PII fields in email subjects or push previews', () => {
    expect(escapeNotificationHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;',
    );

    const rendered = renderNotificationTemplate({
      template: '<p>Order {{orderNumber}} for {{customerName}}</p>',
      vars: { orderNumber: 'OPX-101', customerName: '<b>Nadia</b>' },
      escapeHtmlValues: true,
    });
    expect(rendered).toBe('<p>Order OPX-101 for &lt;b&gt;Nadia&lt;&#x2F;b&gt;</p>');

    expect(() =>
      renderNotificationTemplate({
        template: 'Missing {{missingKey}}',
        vars: {},
      }),
    ).toThrow(/Missing required template variable/);

    expect(() =>
      assertPiiSafePreview({
        channel: 'EMAIL',
        subject: 'Order #OPX-101 for {{customerPhone}}',
        bodyTemplate: 'Safe body',
      }),
    ).toThrow(/forbids PII placeholder/);

    expect(() =>
      assertPiiSafePreview({
        channel: 'WEB_PUSH',
        subject: 'Delivery update',
        bodyTemplate: 'COD {{codAmount}} at {{deliveryAddress}}',
      }),
    ).toThrow(/forbids PII placeholder/);

    expect(() =>
      assertPiiSafePreview({
        channel: 'EMAIL',
        subject: 'Order #{{orderNumber}} requires attention',
        bodyTemplate: 'Please review order {{orderNumber}}.',
      }),
    ).not.toThrow();
  });

  it('validates notification preferences, templates, and realtime event constants', () => {
    expect(REALTIME_EVENTS.NOTIFICATIONS_CREATED).toBe('notifications.created');
    expect(
      UpdateNotificationPrefsSchema.safeParse({
        preferences: [
          {
            category: 'ORDERS',
            inAppEnabled: true,
            emailEnabled: true,
            pushEnabled: false,
            quietHoursStart: '23:00',
            quietHoursEnd: '08:00',
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      UpsertNotificationTemplateSchema.safeParse({
        eventKey: 'order_created',
        channel: 'EMAIL',
        locale: 'bn',
        subject: 'নতুন অর্ডার #{{orderNumber}} তৈরি হয়েছে',
        bodyTemplate: 'অর্ডার #{{orderNumber}} যাচাই করার জন্য প্রস্তুত।',
        isActive: true,
      }).success,
    ).toBe(true);
  });
});
