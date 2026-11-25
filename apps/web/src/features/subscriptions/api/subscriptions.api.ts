import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  CreatePlanDto,
  CreateSubscriptionDto,
  PaginatedEnvelope,
  PlanDto,
  PlansQueryDto,
  SubscriptionActionDto,
  SubscriptionDto,
  SubscriptionsQueryDto,
  SubscriptionUsageDto,
  SuccessEnvelope,
  UpdatePlanDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const subscriptionsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getPlans: builder.query<PaginatedEnvelope<PlanDto>, Partial<PlansQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.activeOnly !== undefined) qs.set('activeOnly', String(params.activeOnly));
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return `/plans${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Plans'],
    }),
    createPlan: builder.mutation<SuccessEnvelope<PlanDto>, CreatePlanDto>({
      query: (body) => ({ url: '/plans', method: 'POST', body }),
      invalidatesTags: ['Plans', 'AuditLogs'],
    }),
    updatePlan: builder.mutation<SuccessEnvelope<PlanDto>, { planId: string; body: UpdatePlanDto }>({
      query: ({ planId, body }) => ({
        url: `/plans/${encodeURIComponent(planId)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Plans', 'Subscriptions', 'AuditLogs'],
    }),
    getSubscriptions: builder.query<
      PaginatedEnvelope<SubscriptionDto>,
      Partial<SubscriptionsQueryDto>
    >({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.tenantId) qs.set('tenantId', params.tenantId);
        const queryString = qs.toString();
        return `/subscriptions${queryString ? `?${queryString}` : ''}`;
      },
      providesTags: ['Subscriptions'],
    }),
    getCurrentSubscription: builder.query<SuccessEnvelope<SubscriptionUsageDto>, { tenantId?: string }>({
      query: ({ tenantId }) => ({
        url: '/subscriptions/current',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Subscriptions'],
    }),
    createOrSwitchSubscription: builder.mutation<
      SuccessEnvelope<SubscriptionDto>,
      { tenantId: string; body: CreateSubscriptionDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, body, idempotencyKey }) => ({
        url: '/subscriptions',
        method: 'POST',
        headers: {
          [HEADER_TENANT_ID]: tenantId,
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
        },
        body,
      }),
      invalidatesTags: ['Subscriptions', 'Clients', 'AuditLogs'],
    }),
    renewSubscription: builder.mutation<
      SuccessEnvelope<SubscriptionDto>,
      { tenantId: string; subscriptionId: string; idempotencyKey?: string }
    >({
      query: ({ tenantId, subscriptionId, idempotencyKey }) => ({
        url: `/subscriptions/${encodeURIComponent(subscriptionId)}/renew`,
        method: 'POST',
        headers: {
          [HEADER_TENANT_ID]: tenantId,
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
        },
      }),
      invalidatesTags: ['Subscriptions', 'Clients', 'AuditLogs'],
    }),
    changeSubscriptionState: builder.mutation<
      SuccessEnvelope<SubscriptionDto>,
      {
        tenantId: string;
        subscriptionId: string;
        action: 'suspend' | 'activate' | 'cancel';
        body: SubscriptionActionDto;
      }
    >({
      query: ({ tenantId, subscriptionId, action, body }) => ({
        url: `/subscriptions/${encodeURIComponent(subscriptionId)}/${action}`,
        method: 'POST',
        headers: { [HEADER_TENANT_ID]: tenantId },
        body,
      }),
      invalidatesTags: ['Subscriptions', 'Clients', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetPlansQuery,
  useCreatePlanMutation,
  useUpdatePlanMutation,
  useGetSubscriptionsQuery,
  useGetCurrentSubscriptionQuery,
  useCreateOrSwitchSubscriptionMutation,
  useRenewSubscriptionMutation,
  useChangeSubscriptionStateMutation,
} = subscriptionsApi;
