import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AcknowledgeQaReviewDto,
  CreateQaTemplateDto,
  OverrideSlaDto,
  PaginatedEnvelope,
  PublishChecklistVersionDto,
  QaChecklistDto,
  QaReviewDetailDto,
  QaReviewDto,
  QaReviewsQueryDto,
  QaSampleCandidateDto,
  QaSlaReportDto,
  QaTemplateDto,
  QaTemplatesQueryDto,
  RunQaSamplingDto,
  SlaEventDto,
  SlaEventsQueryDto,
  SlaMonitorItemDto,
  SlaPolicyDto,
  SubmitQaReviewDto,
  SuccessEnvelope,
  UpsertSlaPolicyDto,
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
 * Resolves the effective tenant ID before WorkspaceSidebarShell finishes its mount effect,
 * preventing race-condition 403 responses on direct reloads of /app/quality/* routes.
 */
export function useQualityTenantContext() {
  const { data: meRes, isLoading: meLoading } = useGetMeQuery();
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const me = meRes?.data;
  const tenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';
  return { me, meLoading, tenantId };
}

export const qualityApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getQaTemplates: builder.query<
      PaginatedEnvelope<QaTemplateDto>,
      Partial<QaTemplatesQueryDto> & TenantScopedArg
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.reviewTarget) qs.set('reviewTarget', params.reviewTarget);
        if (params.activeOnly !== undefined) qs.set('activeOnly', String(params.activeOnly));
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        const q = qs.toString();
        return {
          url: `/qa/templates${q ? `?${q}` : ''}`,
          headers: buildTenantHeaders(tenantId),
        };
      },
      providesTags: ['QaTemplates'],
    }),

    createQaTemplate: builder.mutation<
      SuccessEnvelope<QaTemplateDto>,
      CreateQaTemplateDto & TenantScopedArg
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/qa/templates',
        method: 'POST',
        headers: buildTenantHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['QaTemplates'],
    }),

    publishChecklistVersion: builder.mutation<
      SuccessEnvelope<QaChecklistDto>,
      { templateId: string; body: PublishChecklistVersionDto; tenantId?: string }
    >({
      query: ({ templateId, tenantId, body }) => ({
        url: `/qa/templates/${encodeURIComponent(templateId)}/versions`,
        method: 'POST',
        headers: buildTenantHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['QaTemplates'],
    }),

    getQaSampleCandidates: builder.query<
      SuccessEnvelope<QaSampleCandidateDto[]>,
      Partial<RunQaSamplingDto> & TenantScopedArg
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.targetType) qs.set('targetType', params.targetType);
        if (params.limit) qs.set('limit', String(params.limit));
        const q = qs.toString();
        return {
          url: `/qa/samples${q ? `?${q}` : ''}`,
          headers: buildTenantHeaders(tenantId),
        };
      },
      providesTags: ['QaSamples'],
    }),

    getQaReviews: builder.query<
      PaginatedEnvelope<QaReviewDto>,
      Partial<QaReviewsQueryDto> & TenantScopedArg
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.targetType) qs.set('targetType', params.targetType);
        if (params.passed !== undefined) qs.set('passed', String(params.passed));
        if (params.severity) qs.set('severity', params.severity);
        if (params.unacknowledgedOnly) qs.set('unacknowledgedOnly', 'true');
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        const q = qs.toString();
        return {
          url: `/qa/reviews${q ? `?${q}` : ''}`,
          headers: buildTenantHeaders(tenantId),
        };
      },
      providesTags: ['QaReviews'],
    }),

    getQaReviewDetail: builder.query<
      SuccessEnvelope<QaReviewDetailDto>,
      { reviewId: string; tenantId?: string }
    >({
      query: ({ reviewId, tenantId }) => ({
        url: `/qa/reviews/${encodeURIComponent(reviewId)}`,
        headers: buildTenantHeaders(tenantId),
      }),
      providesTags: (_result, _error, { reviewId }) => [{ type: 'QaReviews', id: reviewId }],
    }),

    submitQaReview: builder.mutation<
      SuccessEnvelope<QaReviewDetailDto>,
      SubmitQaReviewDto & TenantScopedArg
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/qa/reviews',
        method: 'POST',
        headers: buildTenantHeaders(tenantId, {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
        }),
        body,
      }),
      invalidatesTags: ['QaReviews', 'QaSamples', 'QualityReports', 'Tasks'],
    }),

    acknowledgeQaReview: builder.mutation<
      SuccessEnvelope<QaReviewDto>,
      { reviewId: string; body: AcknowledgeQaReviewDto; tenantId?: string }
    >({
      query: ({ reviewId, tenantId, body }) => ({
        url: `/qa/reviews/${encodeURIComponent(reviewId)}/acknowledge`,
        method: 'POST',
        headers: buildTenantHeaders(tenantId),
        body,
      }),
      invalidatesTags: (_result, _error, { reviewId }) => [
        'QaReviews',
        { type: 'QaReviews', id: reviewId },
        'QualityReports',
      ],
    }),

    getQaSlaReport: builder.query<SuccessEnvelope<QaSlaReportDto>, TenantScopedArg | void>({
      query: (arg) => ({
        url: '/qa/reports',
        headers: buildTenantHeaders(arg?.tenantId),
      }),
      providesTags: ['QualityReports', 'QaReviews', 'SlaEvents'],
    }),

    getSlaPolicies: builder.query<SuccessEnvelope<SlaPolicyDto[]>, TenantScopedArg | void>({
      query: (arg) => ({
        url: '/sla/policies',
        headers: buildTenantHeaders(arg?.tenantId),
      }),
      providesTags: ['SlaPolicies'],
    }),

    upsertSlaPolicy: builder.mutation<
      SuccessEnvelope<SlaPolicyDto>,
      UpsertSlaPolicyDto & TenantScopedArg
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/sla/policies',
        method: 'PUT',
        headers: buildTenantHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['SlaPolicies', 'SlaEvents'],
    }),

    getSlaMonitor: builder.query<SuccessEnvelope<SlaMonitorItemDto[]>, TenantScopedArg | void>({
      query: (arg) => ({
        url: '/sla/monitor',
        headers: buildTenantHeaders(arg?.tenantId),
      }),
      providesTags: ['SlaEvents', 'SlaPolicies'],
    }),

    getSlaEvents: builder.query<
      PaginatedEnvelope<SlaEventDto>,
      Partial<SlaEventsQueryDto> & TenantScopedArg
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.entityType) qs.set('entityType', params.entityType);
        if (params.entityId) qs.set('entityId', params.entityId);
        if (params.eventType) qs.set('eventType', params.eventType);
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        const q = qs.toString();
        return {
          url: `/sla/events${q ? `?${q}` : ''}`,
          headers: buildTenantHeaders(tenantId),
        };
      },
      providesTags: ['SlaEvents'],
    }),

    overrideSlaEvent: builder.mutation<
      SuccessEnvelope<SlaEventDto>,
      OverrideSlaDto & TenantScopedArg
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/sla/events/override',
        method: 'POST',
        headers: buildTenantHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['SlaEvents', 'QualityReports'],
    }),
  }),
});

export const {
  useAcknowledgeQaReviewMutation,
  useCreateQaTemplateMutation,
  useGetQaReviewDetailQuery,
  useGetQaReviewsQuery,
  useGetQaSampleCandidatesQuery,
  useGetQaSlaReportQuery,
  useGetQaTemplatesQuery,
  useGetSlaEventsQuery,
  useGetSlaMonitorQuery,
  useGetSlaPoliciesQuery,
  useOverrideSlaEventMutation,
  usePublishChecklistVersionMutation,
  useSubmitQaReviewMutation,
  useUpsertSlaPolicyMutation,
} = qualityApi;
