import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  CreateCustomerDto,
  CustomerDetailDto,
  CustomerQueryDto,
  CustomerSummaryDto,
  LinkCustomerIdentityDto,
  MergeCustomerDto,
  PaginatedEnvelope,
  SuccessEnvelope,
  UpdateCustomerDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const customersApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCustomers: builder.query<
      PaginatedEnvelope<CustomerSummaryDto>,
      Partial<CustomerQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.search) qs.set('search', params.search);
        if (params.phone) qs.set('phone', params.phone);
        if (params.channel) qs.set('channel', params.channel);
        if (params.includeMerged !== undefined) {
          qs.set('includeMerged', String(params.includeMerged));
        }
        const queryString = qs.toString();
        return {
          url: `/customers${queryString ? `?${queryString}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: (result) =>
        result
          ? [
              'Customers',
              ...result.data.map((c) => ({ type: 'Customers' as const, id: c.id })),
            ]
          : ['Customers'],
    }),
    getCustomerDetail: builder.query<
      SuccessEnvelope<CustomerDetailDto>,
      { tenantId?: string; customerId: string; revealPii?: boolean }
    >({
      query: ({ tenantId, customerId, revealPii }) => ({
        url: `/customers/${encodeURIComponent(customerId)}${revealPii ? '?revealPii=true' : ''}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, { customerId }) => [{ type: 'Customers', id: customerId }],
    }),
    createCustomer: builder.mutation<
      SuccessEnvelope<CustomerDetailDto>,
      { tenantId?: string; body: CreateCustomerDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, body, idempotencyKey }) => ({
        url: '/customers',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Customers', 'AuditLogs'],
    }),
    updateCustomer: builder.mutation<
      SuccessEnvelope<CustomerDetailDto>,
      { tenantId?: string; customerId: string; body: UpdateCustomerDto }
    >({
      query: ({ tenantId, customerId, body }) => ({
        url: `/customers/${encodeURIComponent(customerId)}`,
        method: 'PATCH',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: (_res, _err, { customerId }) => [
        'Customers',
        { type: 'Customers', id: customerId },
        'AuditLogs',
      ],
    }),
    mergeCustomer: builder.mutation<
      SuccessEnvelope<CustomerDetailDto>,
      { tenantId?: string; targetCustomerId: string; body: MergeCustomerDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, targetCustomerId, body, idempotencyKey }) => ({
        url: `/customers/${encodeURIComponent(targetCustomerId)}/merge`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: (_res, _err, { targetCustomerId, body }) => [
        'Customers',
        { type: 'Customers', id: targetCustomerId },
        { type: 'Customers', id: body.sourceCustomerId },
        'AuditLogs',
      ],
    }),
    linkCustomerIdentity: builder.mutation<
      SuccessEnvelope<CustomerDetailDto>,
      { tenantId?: string; customerId: string; body: LinkCustomerIdentityDto }
    >({
      query: ({ tenantId, customerId, body }) => ({
        url: `/customers/${encodeURIComponent(customerId)}/identities`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: (_res, _err, { customerId }) => [
        'Customers',
        { type: 'Customers', id: customerId },
        'AuditLogs',
      ],
    }),
  }),
});

export const {
  useGetCustomersQuery,
  useGetCustomerDetailQuery,
  useLazyGetCustomerDetailQuery,
  useCreateCustomerMutation,
  useUpdateCustomerMutation,
  useMergeCustomerMutation,
  useLinkCustomerIdentityMutation,
} = customersApi;
