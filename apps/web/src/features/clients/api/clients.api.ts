import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AcceptServiceAgreementDto,
  BusinessHourDto,
  ClientApprovalDto,
  ClientDetailDto,
  ClientProfileDto,
  ClientsQueryDto,
  ClientSummaryDto,
  CompleteOnboardingDto,
  CompleteOnboardingItemDto,
  CreateDirectClientDto,
  DecideApprovalDto,
  DecideApprovalResponseDto,
  HolidayDto,
  InvitePortalMemberDto,
  OnboardingChecklistDto,
  PaginatedEnvelope,
  PortalApprovalsQueryDto,
  PortalApprovalsSummaryDto,
  PortalMembersQueryDto,
  PutBusinessHoursDto,
  PutClientStaffAssignmentsDto,
  ServiceAgreementDto,
  StaffAssignmentDto,
  SuccessEnvelope,
  SuspendClientDto,
  TenantMemberDto,
  TenantSettingsDto,
  UpdateClientProfileDto,
  UpdateTenantSettingsDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export interface PlatformStaffOptionDto {
  userId: string;
  fullName: string;
  email: string;
  roleCodes: string[];
}

export const clientsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getClients: builder.query<PaginatedEnvelope<ClientSummaryDto>, Partial<ClientsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.planId) qs.set('planId', params.planId);
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return `/clients${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Clients'],
    }),
    getPlatformStaffOptions: builder.query<SuccessEnvelope<PlatformStaffOptionDto[]>, void>({
      query: () => '/clients/platform-staff-options',
      providesTags: ['StaffOptions'],
    }),
    createDirectClient: builder.mutation<
      SuccessEnvelope<{
        tenantId: string;
        slug: string;
        subscriptionId: string;
        invitationId: string;
      }>,
      { body: CreateDirectClientDto; idempotencyKey?: string }
    >({
      query: ({ body, idempotencyKey }) => ({
        url: '/clients',
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: ['Clients', 'Subscriptions', 'Me', 'AuditLogs'],
    }),
    getClientDetail: builder.query<SuccessEnvelope<ClientDetailDto>, string>({
      query: (tenantId) => `/clients/${encodeURIComponent(tenantId)}`,
      providesTags: (_res, _err, tenantId) => [{ type: 'Clients', id: tenantId }],
    }),
    updateClientProfile: builder.mutation<
      SuccessEnvelope<ClientProfileDto>,
      { tenantId: string; body: UpdateClientProfileDto }
    >({
      query: ({ tenantId, body }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/profile`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [
        'Clients',
        { type: 'Clients', id: tenantId },
        'AuditLogs',
      ],
    }),
    updateTenantSettings: builder.mutation<
      SuccessEnvelope<TenantSettingsDto>,
      { tenantId: string; body: UpdateTenantSettingsDto }
    >({
      query: ({ tenantId, body }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/settings`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [{ type: 'Clients', id: tenantId }, 'AuditLogs'],
    }),
    putBusinessHours: builder.mutation<
      SuccessEnvelope<{ hours: BusinessHourDto[]; holidays: HolidayDto[] }>,
      { tenantId: string; body: PutBusinessHoursDto }
    >({
      query: ({ tenantId, body }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/business-hours`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [{ type: 'Clients', id: tenantId }, 'AuditLogs'],
    }),
    updateOnboardingItem: builder.mutation<
      SuccessEnvelope<OnboardingChecklistDto>,
      { tenantId: string; itemKey: string; body: CompleteOnboardingItemDto }
    >({
      query: ({ tenantId, itemKey, body }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/onboarding/items/${encodeURIComponent(itemKey)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [
        'Clients',
        { type: 'Clients', id: tenantId },
        'AuditLogs',
      ],
    }),
    completeOnboarding: builder.mutation<
      SuccessEnvelope<{ tenantStatus: 'ACTIVE'; checklist: OnboardingChecklistDto }>,
      { tenantId: string; body?: CompleteOnboardingDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, body, idempotencyKey }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/onboarding/complete`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body: body ?? {},
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [
        'Clients',
        { type: 'Clients', id: tenantId },
        'Me',
        'AuditLogs',
      ],
    }),
    acceptServiceAgreement: builder.mutation<
      SuccessEnvelope<ServiceAgreementDto>,
      { tenantId: string; body: AcceptServiceAgreementDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, body, idempotencyKey }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/service-agreements/accept`,
        method: 'POST',
        headers: { [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID() },
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [
        'Clients',
        { type: 'Clients', id: tenantId },
        'AuditLogs',
      ],
    }),
    suspendClient: builder.mutation<
      SuccessEnvelope<{ status: 'SUSPENDED' }>,
      { tenantId: string; body: SuspendClientDto }
    >({
      query: ({ tenantId, body }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/suspend`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [
        'Clients',
        { type: 'Clients', id: tenantId },
        'Me',
        'AuditLogs',
      ],
    }),
    putStaffAssignments: builder.mutation<
      SuccessEnvelope<StaffAssignmentDto[]>,
      { tenantId: string; body: PutClientStaffAssignmentsDto }
    >({
      query: ({ tenantId, body }) => ({
        url: `/clients/${encodeURIComponent(tenantId)}/staff-assignments`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (_res, _err, { tenantId }) => [
        { type: 'Clients', id: tenantId },
        'Me',
        'AuditLogs',
      ],
    }),
    getPortalMembers: builder.query<
      PaginatedEnvelope<TenantMemberDto>,
      Partial<PortalMembersQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        const queryString = qs.toString();
        return {
          url: `/portal/members${queryString ? `?${queryString}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['PortalMembers'],
    }),
    invitePortalMember: builder.mutation<
      SuccessEnvelope<{ invitationId: string; email: string; roleCode: string; expiresAt: string }>,
      { tenantId?: string; body: InvitePortalMemberDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, body, idempotencyKey }) => ({
        url: '/portal/members/invite',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['PortalMembers', 'AuditLogs'],
    }),
    removePortalMember: builder.mutation<
      SuccessEnvelope<{ removed: boolean }>,
      { tenantId?: string; memberId: string }
    >({
      query: ({ tenantId, memberId }) => ({
        url: `/portal/members/${encodeURIComponent(memberId)}`,
        method: 'DELETE',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['PortalMembers', 'AuditLogs'],
    }),
    getPortalApprovalsSummary: builder.query<
      SuccessEnvelope<PortalApprovalsSummaryDto>,
      { tenantId?: string } | void
    >({
      query: (arg) => ({
        url: '/portal/approvals/summary',
        ...(arg && arg.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Approvals'],
    }),
    getPortalApprovals: builder.query<
      PaginatedEnvelope<ClientApprovalDto>,
      Partial<PortalApprovalsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.approvalType) qs.set('approvalType', params.approvalType);
        const q = qs.toString();
        return {
          url: `/portal/approvals${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Approvals'],
    }),
    decidePortalApproval: builder.mutation<
      SuccessEnvelope<DecideApprovalResponseDto>,
      { tenantId?: string; approvalId: string; body: DecideApprovalDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, approvalId, body, idempotencyKey }) => ({
        url: `/portal/approvals/${encodeURIComponent(approvalId)}/decide`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Approvals', 'Orders', 'Returns', 'Refunds', 'Clients', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetClientsQuery,
  useGetPlatformStaffOptionsQuery,
  useCreateDirectClientMutation,
  useGetClientDetailQuery,
  useUpdateClientProfileMutation,
  useUpdateTenantSettingsMutation,
  usePutBusinessHoursMutation,
  useUpdateOnboardingItemMutation,
  useCompleteOnboardingMutation,
  useAcceptServiceAgreementMutation,
  useSuspendClientMutation,
  usePutStaffAssignmentsMutation,
  useGetPortalMembersQuery,
  useInvitePortalMemberMutation,
  useRemovePortalMemberMutation,
  useGetPortalApprovalsSummaryQuery,
  useGetPortalApprovalsQuery,
  useDecidePortalApprovalMutation,
} = clientsApi;
