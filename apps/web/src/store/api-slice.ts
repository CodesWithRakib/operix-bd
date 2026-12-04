import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { COOKIE_CSRF_TOKEN, HEADER_CSRF_TOKEN, HEADER_REQUEST_ID, HEADER_TENANT_ID } from '@operix/config';
import type {
  AcceptInvitationDto,
  AdminUserDto,
  AdminUsersQueryDto,
  AuditLogDto,
  AuditLogQueryDto,
  AuthMeDto,
  ForgotPasswordDto,
  HealthLiveResponse,
  HealthReadyResponse,
  InvitationPreviewDto,
  LoginDto,
  LoginResponseDto,
  MfaEnableDto,
  MfaSetupResponseDto,
  MfaVerifyDto,
  PaginatedEnvelope,
  PermissionCatalogDto,
  PermissionsCatalogQueryDto,
  ResetPasswordDto,
  RoleMatrixDto,
  SessionDto,
  SuccessEnvelope,
  UpdateAdminUserDto,
  UpdateRolePermissionsDto,
} from '@operix/contracts';
import { buildOffsetQueryString } from '../lib/query-params';
import { clearSessionCleared, markSessionCleared } from './auth-slice';
import type { RootState } from './index';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

function readBrowserCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const encodedName = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(encodedName)) {
      return decodeURIComponent(trimmed.slice(encodedName.length));
    }
  }
  return null;
}

const TENANT_FREE_AUTH_ENDPOINTS = new Set([
  'login',
  'verifyMfa',
  'logout',
  'forgotPassword',
  'resetPassword',
  'validateInvitation',
  'acceptInvitation',
]);

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE_URL,
  credentials: 'include',
  prepareHeaders: (headers, { getState, endpoint }) => {
    headers.set(HEADER_REQUEST_ID, crypto.randomUUID());
    const csrf = readBrowserCookie(COOKIE_CSRF_TOKEN);
    if (csrf) {
      headers.set(HEADER_CSRF_TOKEN, csrf);
    }
    if (!TENANT_FREE_AUTH_ENDPOINTS.has(endpoint)) {
      const state = getState() as RootState;
      if (state.ui?.activeTenantId && !headers.has(HEADER_TENANT_ID)) {
        headers.set(HEADER_TENANT_ID, state.ui.activeTenantId);
      }
    }
    return headers;
  },
});

const NO_REFRESH_PATHS = ['/auth/login', '/auth/mfa/verify', '/auth/refresh', '/auth/logout'];
const PUBLIC_AUTH_PREFIXES = [
  '/auth/login',
  '/auth/mfa/verify',
  '/auth/logout',
  '/auth/password/',
  '/auth/invitations/',
];
const SESSION_STARTING_PREFIXES = ['/auth/login', '/auth/mfa/verify', '/auth/invitations/accept'];
let refreshInFlight: Promise<boolean> | null = null;

async function performSingleFlightRefresh(
  api: Parameters<BaseQueryFn>[1],
  extraOptions: Parameters<BaseQueryFn>[2],
): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    const refreshResult = await rawBaseQuery(
      { url: '/auth/refresh', method: 'POST' },
      api,
      extraOptions,
    );
    if (refreshResult.error) {
      api.dispatch(markSessionCleared());
      return false;
    }
    return true;
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

const baseQueryWithReauth: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  const reqUrl = typeof args === 'string' ? args : args.url;
  if (SESSION_STARTING_PREFIXES.some((p) => reqUrl.startsWith(p))) {
    api.dispatch(clearSessionCleared());
  } else if (
    (api.getState() as RootState).auth?.sessionCleared &&
    !PUBLIC_AUTH_PREFIXES.some((p) => reqUrl.startsWith(p))
  ) {
    return {
      error: {
        status: 401,
        data: { message: 'Session signed out' },
      },
    };
  }

  let result = await rawBaseQuery(args, api, extraOptions);

  if (result.error?.status === 401 && !NO_REFRESH_PATHS.some((p) => reqUrl.startsWith(p))) {
    const refreshed = await performSingleFlightRefresh(api, extraOptions);
    if (refreshed) {
      result = await rawBaseQuery(args, api, extraOptions);
    }
  }

  return result;
};

export const apiSlice = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: [
    'Health',
    'Me',
    'Sessions',
    'AdminUsers',
    'AuditLogs',
    'Rbac',
    'LeadSources',
    'Leads',
    'Proposals',
    'Contracts',
    'Clients',
    'StaffOptions',
    'Plans',
    'Subscriptions',
    'PortalMembers',
    'Approvals',
    'Tickets',
    'Customers',
    'Inbox',
    'SavedReplies',
    'Channels',
    'Catalog',
    'Inventory',
    'Orders',
    'Verification',
    'Courier',
    'Shipments',
    'Returns',
    'Refunds',
    'Knowledge',
    'Workflows',
    'WorkflowRuns',
    'Employees',
    'Teams',
    'Shifts',
    'Attendance',
    'Leaves',
    'Tasks',
    'QaTemplates',
    'QaReviews',
    'QaSamples',
    'SlaPolicies',
    'SlaEvents',
    'QualityReports',
    'Webhooks',
    'Campaigns',
    'Referrals',
    'Reports',
    'ReportExports',
    'Invoices',
    'Payments',
    'Expenses',
    'Payroll',
    'FinanceOverview',
    'FinanceProfitability',
    'PlatformHealth',
    'PlatformSettings',
    'FeatureFlags',
    'Integrations',
    'JobFailures',
    'Backups',
    'SecurityEvents',
    'DataRequests',
    'ApiKeys',
    'Consents',
    'Notifications',
    'NotificationPrefs',
    'NotificationTemplates',
  ],
  endpoints: (builder) => ({
    getApiLive: builder.query<SuccessEnvelope<HealthLiveResponse>, void>({
      query: () => '/health/live',
      providesTags: ['Health'],
    }),
    getApiReady: builder.query<SuccessEnvelope<HealthReadyResponse>, void>({
      query: () => '/health/ready',
      providesTags: ['Health'],
    }),
    getMe: builder.query<SuccessEnvelope<AuthMeDto>, void>({
      query: () => '/auth/me',
      providesTags: ['Me'],
    }),
    login: builder.mutation<SuccessEnvelope<LoginResponseDto>, LoginDto>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      invalidatesTags: ['Me', 'Sessions'],
    }),
    verifyMfa: builder.mutation<SuccessEnvelope<{ user: AuthMeDto['user'] }>, MfaVerifyDto>({
      query: (body) => ({ url: '/auth/mfa/verify', method: 'POST', body }),
      invalidatesTags: ['Me', 'Sessions'],
    }),
    logout: builder.mutation<SuccessEnvelope<{ loggedOut: boolean }>, void>({
      query: () => ({ url: '/auth/logout', method: 'POST' }),
    }),
    forgotPassword: builder.mutation<SuccessEnvelope<{ accepted: boolean }>, ForgotPasswordDto>({
      query: (body) => ({ url: '/auth/password/forgot', method: 'POST', body }),
    }),
    resetPassword: builder.mutation<SuccessEnvelope<{ reset: boolean }>, ResetPasswordDto>({
      query: (body) => ({ url: '/auth/password/reset', method: 'POST', body }),
    }),
    validateInvitation: builder.query<SuccessEnvelope<InvitationPreviewDto>, string>({
      query: (token) => `/auth/invitations/validate?token=${encodeURIComponent(token)}`,
    }),
    acceptInvitation: builder.mutation<SuccessEnvelope<{ user: AuthMeDto['user'] }>, AcceptInvitationDto>({
      query: (body) => ({ url: '/auth/invitations/accept', method: 'POST', body }),
    }),
    setupMfa: builder.mutation<SuccessEnvelope<MfaSetupResponseDto>, void>({
      query: () => ({ url: '/auth/mfa/setup', method: 'POST' }),
    }),
    enableMfa: builder.mutation<SuccessEnvelope<{ mfaEnabled: boolean }>, MfaEnableDto>({
      query: (body) => ({ url: '/auth/mfa/enable', method: 'POST', body }),
      invalidatesTags: ['Me', 'Sessions'],
    }),
    getSessions: builder.query<SuccessEnvelope<SessionDto[]>, void>({
      query: () => '/auth/sessions',
      providesTags: ['Sessions'],
    }),
    revokeSession: builder.mutation<SuccessEnvelope<{ revoked: boolean }>, string>({
      query: (sessionId) => ({ url: `/auth/sessions/${encodeURIComponent(sessionId)}`, method: 'DELETE' }),
      invalidatesTags: ['Sessions', 'Me'],
    }),
    getPermissionsCatalog: builder.query<
      PaginatedEnvelope<PermissionCatalogDto>,
      Partial<PermissionsCatalogQueryDto> | void
    >({
      query: (params) => `/access-control/permissions${buildOffsetQueryString(params ?? {})}`,
      providesTags: ['Rbac'],
    }),
    getRoleMatrix: builder.query<SuccessEnvelope<RoleMatrixDto[]>, void>({
      query: () => '/access-control/roles',
      providesTags: ['Rbac'],
    }),
    updateRolePermissions: builder.mutation<
      SuccessEnvelope<RoleMatrixDto>,
      { roleId: string; body: UpdateRolePermissionsDto }
    >({
      query: ({ roleId, body }) => ({
        url: `/access-control/roles/${encodeURIComponent(roleId)}/permissions`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Rbac', 'Me', 'AuditLogs'],
    }),
    getAuditLogs: builder.query<PaginatedEnvelope<AuditLogDto>, Partial<AuditLogQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.cursor) qs.set('cursor', params.cursor);
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.action) qs.set('action', params.action);
        if (params.entityType) qs.set('entityType', params.entityType);
        if (params.tenantId) qs.set('tenantId', params.tenantId);
        const queryString = qs.toString();
        return `/audit-logs${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['AuditLogs'],
    }),
    getAdminUsers: builder.query<PaginatedEnvelope<AdminUserDto>, Partial<AdminUsersQueryDto>>({
      query: (params) => `/admin/users${buildOffsetQueryString(params)}`,
      providesTags: ['AdminUsers'],
    }),
    updateAdminUser: builder.mutation<
      SuccessEnvelope<AdminUserDto>,
      { userId: string; body: UpdateAdminUserDto }
    >({
      query: ({ userId, body }) => ({
        url: `/admin/users/${encodeURIComponent(userId)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['AdminUsers', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetApiLiveQuery,
  useGetApiReadyQuery,
  useGetMeQuery,
  useLoginMutation,
  useVerifyMfaMutation,
  useLogoutMutation,
  useForgotPasswordMutation,
  useResetPasswordMutation,
  useValidateInvitationQuery,
  useAcceptInvitationMutation,
  useSetupMfaMutation,
  useEnableMfaMutation,
  useGetSessionsQuery,
  useRevokeSessionMutation,
  useGetPermissionsCatalogQuery,
  useGetRoleMatrixQuery,
  useUpdateRolePermissionsMutation,
  useGetAuditLogsQuery,
  useGetAdminUsersQuery,
  useUpdateAdminUserMutation,
} = apiSlice;
