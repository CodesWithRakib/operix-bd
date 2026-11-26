import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  CreateReportExportDto,
  ReportExportDto,
  ReportExportsListQueryDto,
  ReportKey,
  ReportPayloadDto,
  ReportQueryDto,
  SuccessEnvelope,
} from '@operix/contracts';
import { apiSlice, useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';

interface TenantScopedArg {
  tenantId?: string;
}

function buildTenantHeaders(tenantId?: string, extra?: Record<string, string>) {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (tenantId) {
    headers[HEADER_TENANT_ID] = tenantId;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

/**
 * Resolves tenant scope synchronously on first mount after /auth/me completes, preventing
 * hard-reload 403 races while letting global platform admins query cross-tenant views cleanly.
 */
export function useReportsTenantContext() {
  const { data: meRes, isLoading: meLoading } = useGetMeQuery();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const me = meRes?.data;

  const isGlobalAdmin = Boolean(
    me?.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' ||
          r.roleCode === 'PLATFORM_ADMIN' ||
          r.roleCode === 'FINANCE_MANAGER'),
    ),
  );

  const tenantId = isGlobalAdmin
    ? (activeTenantId ?? '')
    : (activeTenantId ?? me?.tenants[0]?.id ?? '');

  const awaitingTenant = meLoading || (!isGlobalAdmin && !tenantId);

  return { me, meLoading, isGlobalAdmin, tenantId, awaitingTenant };
}

export const reportsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getReport: builder.query<
      SuccessEnvelope<ReportPayloadDto>,
      { reportKey: ReportKey } & Partial<ReportQueryDto> & TenantScopedArg
    >({
      query: ({ reportKey, tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
        if (params.dateTo) qs.set('dateTo', params.dateTo);
        if (params.groupBy) qs.set('groupBy', params.groupBy);
        if (params.timezone) qs.set('timezone', params.timezone);
        const q = qs.toString();
        return {
          url: `/reports/${encodeURIComponent(reportKey)}${q ? `?${q}` : ''}`,
          headers: buildTenantHeaders(tenantId),
        };
      },
      providesTags: (_result, _error, { reportKey }) => ['Reports', { type: 'Reports', id: reportKey }],
    }),

    getReportExports: builder.query<
      SuccessEnvelope<ReportExportDto[]>,
      Partial<ReportExportsListQueryDto> & TenantScopedArg
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.reportKey) qs.set('reportKey', params.reportKey);
        const q = qs.toString();
        return {
          url: `/reports/exports${q ? `?${q}` : ''}`,
          headers: buildTenantHeaders(tenantId),
        };
      },
      providesTags: ['ReportExports'],
    }),

    getReportExportDetail: builder.query<
      SuccessEnvelope<ReportExportDto>,
      { exportId: string; tenantId?: string }
    >({
      query: ({ exportId, tenantId }) => ({
        url: `/reports/exports/${encodeURIComponent(exportId)}`,
        headers: buildTenantHeaders(tenantId),
      }),
      providesTags: (_result, _error, { exportId }) => [{ type: 'ReportExports', id: exportId }],
    }),

    requestReportExport: builder.mutation<
      SuccessEnvelope<ReportExportDto>,
      CreateReportExportDto & TenantScopedArg
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/reports/exports',
        method: 'POST',
        headers: buildTenantHeaders(tenantId, {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
        }),
        body,
      }),
      invalidatesTags: ['ReportExports'],
    }),
  }),
});

export const {
  useGetReportExportDetailQuery,
  useGetReportExportsQuery,
  useGetReportQuery,
  useRequestReportExportMutation,
} = reportsApi;
