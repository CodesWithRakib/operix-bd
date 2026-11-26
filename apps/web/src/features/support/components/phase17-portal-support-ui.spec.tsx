import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AuthMeDto, ClientApprovalDto, TicketDetailDto, TicketSummaryDto } from '@operix/contracts';
import enMessages from '../../../messages/en.json';
import bnMessages from '../../../messages/bn.json';
import { resolvePostLoginRoute } from '../../../lib/auth-routing';
import { WORKSPACE_NAV_GROUPS } from '../../workspace/config/navigation';
import { PortalApprovalsView } from '../../clients/components/PortalApprovalsView';
import { PortalInboxView } from '../../clients/components/PortalInboxView';
import { PortalTicketsView } from './PortalTicketsView';
import { StaffTicketsView } from './StaffTicketsView';
import { CsatRatingWidget, TicketMessageList } from './TicketSharedWidgets';

vi.mock('next/navigation', () => ({
  usePathname: () => '/portal/approvals',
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
          id: 'u-client',
          email: 'client@local.operixbd.com',
          fullName: 'Arif Seller',
          phone: null,
          status: 'ACTIVE',
          isPlatformStaff: true,
          mfaEnabled: true,
          mfaVerified: true,
          lastLoginAt: null,
        },
        roles: [],
        tenants: [{ id: 't-a', name: 'Dhaka Style Hub', slug: 'dhaka-style-hub', status: 'ACTIVE' }],
        permissions: [
          { key: 'portal.approvals.decide' },
          { key: 'support.tickets.read' },
          { key: 'support.tickets.reply' },
          { key: 'support.tickets.manage' },
          { key: 'inbox.conversations.read' },
          { key: 'inbox.messages.send' },
        ],
        mfaEnrollmentRequired: false,
      },
    },
  }),
}));

const sampleApproval: ClientApprovalDto = {
  id: 'app-1',
  tenantId: 't-a',
  approvalType: 'HIGH_VALUE_CANCEL',
  entityType: 'order',
  entityId: 'ord-1',
  requestedBy: 'u-ops',
  requestedByName: 'Tariq Ops',
  status: 'PENDING',
  decisionBy: null,
  decisionByName: null,
  decisionAt: null,
  decisionReason: null,
  payloadSnapshot: { orderNumber: 'OPX-1009', amountBdt: 6500, reason: 'Customer requested cancel' },
  expiresAt: null,
  createdAt: '2026-11-26T09:00:00.000Z',
  updatedAt: '2026-11-26T09:00:00.000Z',
};

const sampleTicketSummary: TicketSummaryDto = {
  id: 'tkt-1',
  tenantId: 't-a',
  tenantName: 'Dhaka Style Hub',
  ticketNumber: 'TKT-2026-0001',
  category: 'ORDERS_DELIVERY',
  priority: 'HIGH',
  status: 'RESOLVED',
  subject: 'RedX tracking sync verification',
  createdBy: 'u-client',
  createdByName: 'Arif Seller',
  assignedUserId: 'u-support',
  assignedUserName: 'Rafiul Support',
  relatedEntityType: 'order',
  relatedEntityId: 'ord-1',
  relatedEntityLabel: 'Order OPX-1009',
  csatScore: null,
  csatComment: null,
  resolvedAt: '2026-11-26T10:00:00.000Z',
  slaState: 'MET',
  slaRemainingMinutes: 120,
  messageCount: 2,
  createdAt: '2026-11-26T08:00:00.000Z',
  updatedAt: '2026-11-26T10:00:00.000Z',
};

const sampleTicketDetail: TicketDetailDto = {
  ...sampleTicketSummary,
  sla: {
    policyId: 'pol-1',
    targetMinutes: 240,
    elapsedBusinessMinutes: 45,
    remainingMinutes: 195,
    percentUsed: 18.8,
    state: 'MET',
  },
  messages: [
    {
      id: 'm-1',
      tenantId: 't-a',
      ticketId: 'tkt-1',
      senderUserId: 'u-client',
      senderName: 'Arif Seller',
      senderIsStaff: false,
      isInternalNote: false,
      body: 'Please confirm hub pickup scan status.',
      attachments: [],
      createdAt: '2026-11-26T08:00:00.000Z',
    },
    {
      id: 'm-2',
      tenantId: 't-a',
      ticketId: 'tkt-1',
      senderUserId: 'u-support',
      senderName: 'Rafiul Support',
      senderIsStaff: true,
      isInternalNote: true,
      body: 'INTERNAL: Escalated with RedX account manager.',
      attachments: [],
      createdAt: '2026-11-26T09:00:00.000Z',
    },
  ],
  events: [
    {
      id: 'ev-1',
      ticketId: 'tkt-1',
      actorUserId: 'u-client',
      actorName: 'Arif Seller',
      eventType: 'CREATED',
      metadata: {},
      createdAt: '2026-11-26T08:00:00.000Z',
    },
  ],
};

vi.mock('../../clients/api/clients.api', () => ({
  useGetPortalApprovalsSummaryQuery: () => ({
    isLoading: false,
    data: { data: { pendingCount: 1, approvedCount: 2, rejectedCount: 0 } },
  }),
  useGetPortalApprovalsQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: [sampleApproval],
      meta: { pagination: { type: 'offset', page: 1, limit: 20, total: 1, totalPages: 1 } },
    },
  }),
  useDecidePortalApprovalMutation: () => [vi.fn(), { isLoading: false }],
}));

vi.mock('../api/support.api', () => ({
  useGetTicketsQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: [sampleTicketSummary],
      meta: { pagination: { type: 'offset', page: 1, limit: 25, total: 1, totalPages: 1 } },
    },
  }),
  useGetTicketDetailQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: { data: sampleTicketDetail },
  }),
  useGetTicketAssigneesQuery: () => ({
    data: {
      data: [
        {
          userId: 'u-support',
          fullName: 'Rafiul Support',
          email: 'support@local.operixbd.com',
          roleCodes: ['SUPPORT_AGENT'],
        },
      ],
    },
  }),
  usePresignTicketAttachmentMutation: () => [vi.fn(), { isLoading: false }],
  useCreateTicketMutation: () => [vi.fn(), { isLoading: false }],
  usePostTicketMessageMutation: () => [vi.fn(), { isLoading: false }],
  useAssignTicketMutation: () => [vi.fn(), { isLoading: false }],
  useUpdateTicketStatusMutation: () => [vi.fn(), { isLoading: false }],
  useSubmitTicketCsatMutation: () => [vi.fn(), { isLoading: false }],
}));

vi.mock('../../inbox/api/inbox.api', () => ({
  useGetConversationsQuery: () => ({
    isLoading: false,
    isError: true,
    error: {
      status: 403,
      data: { success: false, error: { code: 'PERMISSION_DENIED', message: 'Hidden' } },
    },
    refetch: vi.fn(),
    data: undefined,
  }),
  useGetConversationDetailQuery: () => ({ isLoading: false, data: undefined }),
  useGetConversationMessagesQuery: () => ({ isLoading: false, data: undefined }),
  useRetryMessageMutation: () => [vi.fn(), { isLoading: false }],
}));

vi.mock('../../inbox/hooks/useInboxSocket', () => ({
  useInboxSocket: () => ({ connected: false }),
}));

describe('Phase 17 Portal Self-Service & Support Tickets UI (TEST-065, TEST-113)', () => {
  it('registers all portal & support routes cleanly with matching en/bn navigation labels', () => {
    const portalGroup = WORKSPACE_NAV_GROUPS.find((g) => g.id === 'portal');
    const supportGroup = WORKSPACE_NAV_GROUPS.find((g) => g.id === 'support');
    expect(portalGroup).toBeDefined();
    expect(supportGroup).toBeDefined();

    const portalHrefs = portalGroup!.items.map((i) => i.href);
    expect(portalHrefs).toEqual(
      expect.arrayContaining([
        '/portal/dashboard',
        '/portal/approvals',
        '/portal/inbox',
        '/portal/tickets',
        '/portal/notifications',
        '/portal/settings/business',
        '/portal/settings/business-hours',
        '/portal/settings/notifications',
      ]),
    );
    expect(portalGroup!.items.every((i) => i.clientAllowed === true && !i.staffOnly)).toBe(true);

    expect(supportGroup!.items.map((i) => i.href)).toContain('/app/support/tickets');
    expect(supportGroup!.items.every((i) => i.staffOnly === true)).toBe(true);

    const enWs = enMessages.workspace as Record<string, string>;
    const bnWs = bnMessages.workspace as Record<string, string>;
    for (const group of [portalGroup!, supportGroup!]) {
      expect(enWs[group.labelKey]).toBeTruthy();
      expect(bnWs[group.labelKey]).toBeTruthy();
      for (const item of group.items) {
        expect(enWs[item.labelKey]).toBeTruthy();
        expect(bnWs[item.labelKey]).toBeTruthy();
      }
    }
  });

  it('routes SUPPORT_AGENT, CLIENT_FINANCE_VIEWER, and CLIENT_STAFF to their primary workspaces', () => {
    const baseUser: AuthMeDto['user'] = {
      id: 'u-1',
      email: 'user@operixbd.com',
      fullName: 'User',
      phone: null,
      status: 'ACTIVE',
      isPlatformStaff: true,
      mfaEnabled: true,
      mfaVerified: true,
      lastLoginAt: null,
    };

    const mkMe = (roleCode: AuthMeDto['roles'][number]['roleCode'], isPlatformStaff: boolean): AuthMeDto => ({
      user: { ...baseUser, isPlatformStaff },
      roles: [
        {
          roleId: 'r-1',
          roleCode,
          roleName: roleCode,
          roleCategory: isPlatformStaff ? 'PLATFORM' : 'CLIENT',
          tenantId: isPlatformStaff ? null : 't-a',
        },
      ],
      tenants: isPlatformStaff ? [] : [{ id: 't-a', name: 'Dhaka Style Hub', slug: 'dsh', status: 'ACTIVE' }],
      permissions: [],
      mfaEnrollmentRequired: false,
    });

    expect(resolvePostLoginRoute({ me: mkMe('SUPPORT_AGENT', true) })).toBe('/app/support/tickets');
    expect(resolvePostLoginRoute({ me: mkMe('CLIENT_FINANCE_VIEWER', false) })).toBe('/portal/invoices');
    expect(resolvePostLoginRoute({ me: mkMe('CLIENT_STAFF', false) })).toBe('/portal/orders');
    expect(resolvePostLoginRoute({ me: mkMe('CLIENT_OWNER', false) })).toBe('/portal/dashboard');
  });

  it('renders PortalApprovalsView, PortalInboxView disabled guard, PortalTicketsView, CSAT widget & StaffTicketsView internal notes', () => {
    const approvalsHtml = renderToStaticMarkup(<PortalApprovalsView />);
    expect(approvalsHtml).toContain('Seller Approvals Queue');
    expect(approvalsHtml).toContain('OPX-1009');
    expect(approvalsHtml).toContain('Decide');

    const inboxHtml = renderToStaticMarkup(<PortalInboxView />);
    expect(inboxHtml).toContain('Customer Inbox View Disabled');
    expect(inboxHtml).toContain('portalShowConversations = false');

    const portalQueueHtml = renderToStaticMarkup(<PortalTicketsView />);
    expect(portalQueueHtml).toContain('TKT-2026-0001');
    expect(portalQueueHtml).toContain('RedX tracking sync verification');

    const staffDetailHtml = renderToStaticMarkup(<StaffTicketsView ticketId="tkt-1" />);
    expect(staffDetailHtml).toContain('Internal Note (Hidden from Client)');
    expect(staffDetailHtml).toContain('INTERNAL: Escalated with RedX account manager.');
    expect(staffDetailHtml).toContain('Internal Staff Note (Hidden from Client Portal)');

    const publicOnlyHtml = renderToStaticMarkup(
      <TicketMessageList messages={sampleTicketDetail.messages.filter((m) => !m.isInternalNote)} />,
    );
    expect(publicOnlyHtml).not.toContain('INTERNAL: Escalated with RedX account manager.');

    const openCsatHtml = renderToStaticMarkup(
      <CsatRatingWidget
        ticket={sampleTicketDetail}
        canSubmit={true}
        isSubmitting={false}
        onSubmit={async () => undefined}
      />,
    );
    expect(openCsatHtml).toContain('Rate This Support Resolution');
    expect(openCsatHtml).toContain('Submit CSAT Rating');

    const submittedCsatHtml = renderToStaticMarkup(
      <CsatRatingWidget
        ticket={{ ...sampleTicketDetail, status: 'CLOSED', csatScore: 5, csatComment: 'Fast resolution!' }}
        canSubmit={true}
        isSubmitting={false}
        onSubmit={async () => undefined}
      />,
    );
    expect(submittedCsatHtml).toContain('Customer Satisfaction Submitted');
    expect(submittedCsatHtml).toContain('5/5');
    expect(submittedCsatHtml).toContain('Fast resolution!');
  });
});
