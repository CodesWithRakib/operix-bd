import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AddOrderNoteDto,
  ApproveCancelOrderDto,
  CancelOrderRequestDto,
  CancelOrderResponseDto,
  CreateOrderDto,
  CsvImportPayloadDto,
  OrderCsvImportResultDto,
  OrderDetailDto,
  OrderNoteDto,
  OrdersQueryDto,
  OrderSummaryDto,
  PaginatedEnvelope,
  SuccessEnvelope,
  TransitionOrderStatusDto,
  UpdateOrderDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const ordersApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getOrders: builder.query<
      PaginatedEnvelope<OrderSummaryDto>,
      Partial<OrdersQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.paymentMethod) qs.set('paymentMethod', params.paymentMethod);
        if (params.customerId) qs.set('customerId', params.customerId);
        if (params.sourceConversationId) qs.set('sourceConversationId', params.sourceConversationId);
        if (params.search) qs.set('search', params.search);
        const queryString = qs.toString();
        return {
          url: `/orders${queryString ? `?${queryString}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: (res) =>
        res
          ? ['Orders', ...res.data.map((o) => ({ type: 'Orders' as const, id: o.id }))]
          : ['Orders'],
    }),

    getOrderDetail: builder.query<
      SuccessEnvelope<OrderDetailDto>,
      { tenantId?: string; orderId: string }
    >({
      query: ({ tenantId, orderId }) => ({
        url: `/orders/${encodeURIComponent(orderId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, { orderId }) => [{ type: 'Orders', id: orderId }],
    }),

    createOrder: builder.mutation<
      SuccessEnvelope<OrderDetailDto>,
      { tenantId?: string; body: CreateOrderDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/orders',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: (_res, _err, { body }) => [
        'Orders',
        'Catalog',
        'Inventory',
        'Inbox',
        ...(body.sourceConversationId
          ? [
              { type: 'Inbox' as const, id: body.sourceConversationId },
              { type: 'Inbox' as const, id: `msgs-${body.sourceConversationId}` },
            ]
          : []),
        'Customers',
        'AuditLogs',
      ],
    }),

    updateOrder: builder.mutation<
      SuccessEnvelope<OrderDetailDto>,
      { tenantId?: string; orderId: string; body: UpdateOrderDto }
    >({
      query: ({ tenantId, orderId, body }) => ({
        url: `/orders/${encodeURIComponent(orderId)}`,
        method: 'PATCH',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: (_res, _err, { orderId }) => [
        { type: 'Orders', id: orderId },
        'Orders',
        'AuditLogs',
      ],
    }),

    transitionOrderStatus: builder.mutation<
      SuccessEnvelope<OrderDetailDto>,
      { tenantId?: string; orderId: string; body: TransitionOrderStatusDto }
    >({
      query: ({ tenantId, orderId, body }) => ({
        url: `/orders/${encodeURIComponent(orderId)}/status`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: (_res, _err, { orderId }) => [
        { type: 'Orders', id: orderId },
        'Orders',
        'Catalog',
        'Inventory',
        'Inbox',
        'AuditLogs',
      ],
    }),

    requestCancelOrder: builder.mutation<
      SuccessEnvelope<CancelOrderResponseDto>,
      { tenantId?: string; orderId: string; body: CancelOrderRequestDto }
    >({
      query: ({ tenantId, orderId, body }) => ({
        url: `/orders/${encodeURIComponent(orderId)}/cancel-request`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: (_res, _err, { orderId }) => [
        { type: 'Orders', id: orderId },
        'Orders',
        'Catalog',
        'Inventory',
        'Inbox',
        'AuditLogs',
      ],
    }),

    approveCancelOrder: builder.mutation<
      SuccessEnvelope<OrderDetailDto>,
      { tenantId?: string; orderId: string; body: ApproveCancelOrderDto }
    >({
      query: ({ tenantId, orderId, body }) => ({
        url: `/orders/${encodeURIComponent(orderId)}/cancel-approve`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: (_res, _err, { orderId }) => [
        { type: 'Orders', id: orderId },
        'Orders',
        'Catalog',
        'Inventory',
        'Inbox',
        'AuditLogs',
      ],
    }),

    addOrderNote: builder.mutation<
      SuccessEnvelope<OrderNoteDto>,
      { tenantId?: string; orderId: string; body: AddOrderNoteDto }
    >({
      query: ({ tenantId, orderId, body }) => ({
        url: `/orders/${encodeURIComponent(orderId)}/notes`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: (_res, _err, { orderId }) => [{ type: 'Orders', id: orderId }, 'AuditLogs'],
    }),

    importOrdersCsv: builder.mutation<
      SuccessEnvelope<OrderCsvImportResultDto>,
      { tenantId?: string; body: CsvImportPayloadDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/orders/import',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Orders', 'Catalog', 'Inventory', 'Customers', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetOrdersQuery,
  useGetOrderDetailQuery,
  useCreateOrderMutation,
  useUpdateOrderMutation,
  useTransitionOrderStatusMutation,
  useRequestCancelOrderMutation,
  useApproveCancelOrderMutation,
  useAddOrderNoteMutation,
  useImportOrdersCsvMutation,
} = ordersApi;
