import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  ApiKeyCreatedDto,
  ApiKeyDto,
  ApiKeysQueryDto,
  ConsentRecordDto,
  ConsentsQueryDto,
  CreateApiKeyDto,
  CreateConsentDto,
  CreateDataRequestDto,
  DataRequestDto,
  DataRequestsQueryDto,
  DecideDataRequestDto,
  PaginatedEnvelope,
  SuccessEnvelope,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

function buildHeaders(tenantId?: string, withIdempotency = false): Record<string, string> | undefined {
  const headers: Record<string, string> = {};
  if (tenantId) {
    headers[HEADER_TENANT_ID] = tenantId;
  }
  if (withIdempotency) {
    headers[HEADER_IDEMPOTENCY_KEY] =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export const securityApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getDataRequests: builder.query<
      PaginatedEnvelope<DataRequestDto>,
      Partial<DataRequestsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.requestType) qs.set('requestType', params.requestType);
        const query = qs.toString();
        return {
          url: `/data-requests${query ? `?${query}` : ''}`,
          headers: buildHeaders(tenantId),
        };
      },
      providesTags: ['DataRequests'],
    }),

    createDataRequest: builder.mutation<
      SuccessEnvelope<DataRequestDto>,
      { tenantId?: string; body: CreateDataRequestDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/data-requests',
        method: 'POST',
        body,
        headers: buildHeaders(tenantId, true),
      }),
      invalidatesTags: ['DataRequests'],
    }),

    decideDataRequest: builder.mutation<
      SuccessEnvelope<DataRequestDto>,
      { id: string; tenantId?: string; body: DecideDataRequestDto }
    >({
      query: ({ id, tenantId, body }) => ({
        url: `/data-requests/${id}/approve`,
        method: 'POST',
        body,
        headers: buildHeaders(tenantId, true),
      }),
      invalidatesTags: ['DataRequests'],
    }),

    getDataRequestDownload: builder.query<
      SuccessEnvelope<{ downloadUrl: string; expiresAt: string }>,
      { id: string; tenantId?: string }
    >({
      query: ({ id, tenantId }) => ({
        url: `/data-requests/${id}/download`,
        headers: buildHeaders(tenantId),
      }),
    }),

    getApiKeys: builder.query<
      PaginatedEnvelope<ApiKeyDto>,
      Partial<ApiKeysQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.includeRevoked !== undefined) {
          qs.set('includeRevoked', String(params.includeRevoked));
        }
        const query = qs.toString();
        return {
          url: `/security/api-keys${query ? `?${query}` : ''}`,
          headers: buildHeaders(tenantId),
        };
      },
      providesTags: ['ApiKeys'],
    }),

    createApiKey: builder.mutation<
      SuccessEnvelope<ApiKeyCreatedDto>,
      { tenantId?: string; body: CreateApiKeyDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/security/api-keys',
        method: 'POST',
        body,
        headers: buildHeaders(tenantId, true),
      }),
      invalidatesTags: ['ApiKeys'],
    }),

    revokeApiKey: builder.mutation<
      SuccessEnvelope<ApiKeyDto>,
      { id: string; tenantId?: string }
    >({
      query: ({ id, tenantId }) => ({
        url: `/security/api-keys/${id}`,
        method: 'DELETE',
        headers: buildHeaders(tenantId),
      }),
      invalidatesTags: ['ApiKeys'],
    }),

    getConsents: builder.query<
      PaginatedEnvelope<ConsentRecordDto>,
      Partial<ConsentsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.subjectType) qs.set('subjectType', params.subjectType);
        if (params.consentType) qs.set('consentType', params.consentType);
        if (params.subjectId) qs.set('subjectId', params.subjectId);
        const query = qs.toString();
        return {
          url: `/security/consents${query ? `?${query}` : ''}`,
          headers: buildHeaders(tenantId),
        };
      },
      providesTags: ['Consents'],
    }),

    createConsent: builder.mutation<
      SuccessEnvelope<ConsentRecordDto>,
      { tenantId?: string; body: CreateConsentDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/security/consents',
        method: 'POST',
        body,
        headers: buildHeaders(tenantId),
      }),
      invalidatesTags: ['Consents'],
    }),
  }),
});

export const {
  useGetDataRequestsQuery,
  useCreateDataRequestMutation,
  useDecideDataRequestMutation,
  useLazyGetDataRequestDownloadQuery,
  useGetApiKeysQuery,
  useCreateApiKeyMutation,
  useRevokeApiKeyMutation,
  useGetConsentsQuery,
  useCreateConsentMutation,
} = securityApi;
