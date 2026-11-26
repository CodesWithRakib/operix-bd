import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '../../../messages/en.json';
import bnMessages from '../../../messages/bn.json';
import { WORKSPACE_NAV_GROUPS } from '../../workspace/config/navigation';
import { computeReconnectSyncTimestamp } from '../hooks/use-realtime-sync';
import { NotificationBellPopover } from './NotificationBellPopover';
import { NotificationsCenterView } from './NotificationsCenterView';
import { NotificationPreferencesView } from './NotificationPreferencesView';
import { NotificationTemplatesView } from './NotificationTemplatesView';

const markAllMock = vi.fn().mockResolvedValue({ data: { markedCount: 2 } });

vi.mock('next/navigation', () => ({
  usePathname: () => '/app/notifications',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('../../../store/hooks', () => ({
  useAppDispatch: () => vi.fn(),
  useAppSelector: () => 't-a',
}));

vi.mock('../../../store/api-slice', () => ({
  apiSlice: { injectEndpoints: vi.fn(() => ({ endpoints: {} })) },
  useGetMeQuery: () => ({
    isLoading: false,
    data: {
      data: {
        user: {
          id: 'u-exec',
          email: 'exec@local.operixbd.com',
          fullName: 'Nusrat Jahan',
          phone: null,
          status: 'ACTIVE',
          isPlatformStaff: true,
          mfaEnabled: true,
          mfaVerified: true,
          lastLoginAt: null,
        },
        roles: [
          {
            roleId: 'r-1',
            roleCode: 'PLATFORM_OWNER',
            roleName: 'Platform Owner',
            roleCategory: 'PLATFORM',
            tenantId: null,
          },
        ],
        tenants: [
          { id: 't-a', name: 'Dhaka Style Hub', slug: 'dhaka-style-hub', status: 'ACTIVE' },
        ],
        permissions: [
          { key: 'notifications.read' },
          { key: 'notifications.templates.manage' },
        ],
        mfaEnrollmentRequired: false,
      },
    },
  }),
}));

vi.mock('../api/notifications.api', () => ({
  notificationsApi: {
    endpoints: { getNotifications: { initiate: vi.fn() } },
    util: { invalidateTags: vi.fn() },
  },
  useGetUnreadCountQuery: vi.fn(() => ({
    isLoading: false,
    data: { data: { unreadCount: 3 } },
  })),
  useGetNotificationsQuery: vi.fn(() => ({
    isLoading: false,
    data: {
      data: [
        {
          id: 'n-1',
          tenantId: 't-a',
          recipientUserId: 'u-exec',
          category: 'ORDERS',
          severity: 'HIGH',
          eventKey: 'order_created',
          title: 'Order #OPX-991 created',
          body: 'High-value COD order queued for verification.',
          actionUrl: '/app/operations/orders',
          readAt: null,
          createdAt: '2026-11-26T10:00:00.000Z',
        },
      ],
      meta: { pagination: { type: 'cursor', hasMore: false, nextCursor: null } },
    },
    refetch: vi.fn(),
  })),
  useGetNotificationDeliveriesQuery: vi.fn(() => ({
    isLoading: false,
    data: {
      data: [
        {
          id: 'del-1',
          notificationId: 'n-1',
          channel: 'EMAIL',
          provider: 'SMTP',
          providerMessageId: 'msg-1',
          status: 'FAILED',
          errorMessage: 'SMTP ECONNREFUSED 127.0.0.1:1025',
          sentAt: null,
          createdAt: '2026-11-26T10:00:01.000Z',
        },
      ],
    },
    refetch: vi.fn(),
  })),
  useMarkNotificationReadMutation: () => [vi.fn(), { isLoading: false }],
  useMarkAllNotificationsReadMutation: () => [markAllMock, { isLoading: false }],
  useGetNotificationPreferencesQuery: () => ({
    isLoading: false,
    data: {
      data: [
        {
          id: 'p-1',
          userId: 'u-exec',
          category: 'ORDERS',
          inAppEnabled: true,
          emailEnabled: true,
          pushEnabled: true,
          quietHoursStart: '23:00',
          quietHoursEnd: '08:00',
          hasPushSubscription: false,
          updatedAt: '2026-11-26T10:00:00.000Z',
        },
      ],
    },
  }),
  useUpdateNotificationPreferencesMutation: () => [vi.fn(), { isLoading: false }],
  useGetNotificationTemplatesQuery: () => ({
    isLoading: false,
    data: {
      data: [
        {
          id: 'tpl-1',
          tenantId: null,
          eventKey: 'order_created',
          channel: 'EMAIL',
          locale: 'bn',
          subject: 'নতুন অর্ডার #{{orderNumber}}',
          bodyTemplate: '<p>অর্ডার #{{orderNumber}}</p>',
          isActive: true,
          updatedAt: '2026-11-26T10:00:00.000Z',
        },
      ],
    },
  }),
  useUpsertNotificationTemplateMutation: () => [vi.fn(), { isLoading: false }],
}));

vi.mock('../../inbox/api/inbox.api', () => ({
  useIssueWsTicketMutation: () => [vi.fn().mockResolvedValue({ data: { ticket: 'tkt' } })],
}));

describe('Phase 19 Notifications UI & Reconnect Sync (TEST-089, TEST-090)', () => {
  it('renders Topbar Notification Bell unread badge, Notification Centre, Preferences & Templates views in EN and BN', () => {
    const bellHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <NotificationBellPopover />
      </NextIntlClientProvider>,
    );
    expect(bellHtml).toContain('notification-bell-trigger');
    expect(bellHtml).toContain('>3<');

    const centerHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <NotificationsCenterView />
      </NextIntlClientProvider>,
    );
    expect(centerHtml).toContain('Order #OPX-991 created');
    expect(centerHtml).toContain('SMTP ECONNREFUSED');
    expect(centerHtml).toContain('3 Unread');

    const prefsHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <NotificationPreferencesView />
      </NextIntlClientProvider>,
    );
    expect(prefsHtml).toContain('Asia/Dhaka Quiet Hours');
    expect(prefsHtml).toContain('23:00');
    expect(prefsHtml).toContain('08:00');

    const tplHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="bn" timeZone="Asia/Dhaka" messages={bnMessages}>
        <NotificationTemplatesView />
      </NextIntlClientProvider>,
    );
    expect(tplHtml).toContain('নোটিফিকেশন টেমপ্লেট');
    expect(tplHtml).toContain('নতুন অর্ডার');
  });

  it('registers EN/BN navigation labels and computes updatedAfter only on reconnect', () => {
    const govGroup = WORKSPACE_NAV_GROUPS.find((g) => g.id === 'governance');
    expect(govGroup).toBeDefined();
    expect(govGroup!.items.map((i) => i.href)).toEqual(
      expect.arrayContaining([
        '/app/notifications',
        '/app/settings/notifications',
        '/app/settings/templates',
      ]),
    );

    const enWs = enMessages.workspace as Record<string, string>;
    const bnWs = bnMessages.workspace as Record<string, string>;
    for (const key of ['navNotifications', 'navNotificationSettings', 'navNotificationTemplates']) {
      expect(enWs[key]).toBeTruthy();
      expect(bnWs[key]).toBeTruthy();
    }

    const t0 = new Date('2026-11-26T10:00:00.000Z');
    const first = computeReconnectSyncTimestamp({
      hasConnectedOnce: false,
      lastSyncedIso: null,
      now: t0,
    });
    expect(first.isReconnect).toBe(false);
    expect(first.updatedAfter).toBeNull();

    const t1 = new Date('2026-11-26T10:03:00.000Z');
    const reconnect = computeReconnectSyncTimestamp({
      hasConnectedOnce: true,
      lastSyncedIso: first.nextSyncedIso,
      now: t1,
    });
    expect(reconnect.isReconnect).toBe(true);
    expect(reconnect.updatedAfter).toBe('2026-11-26T10:00:00.000Z');
    expect(reconnect.nextSyncedIso).toBe('2026-11-26T10:03:00.000Z');
  });
});
