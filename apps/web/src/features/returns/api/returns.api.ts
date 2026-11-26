import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  ApproveRefundDto,
  CreateExchangeOrderDto,
  CreateRefundDto,
  CreateReturnDto,
  DecideReturnDto,
  ExchangeOrderDto,
  ExecuteRefundDto,
  PaginatedEnvelope,
  PresignAttachmentResponseDto,
  PresignReturnEvidenceDto,
  ReceiveReturnDto,
  RefundDto,
  ReturnDetailDto,
  ReturnsQueryDto,
  ReturnSummaryDto,
  SuccessEnvelope,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const returnsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    presignReturnEvidence: builder.mutation<
      SuccessEnvelope<PresignAttachmentResponseDto>,
      { tenantId?: string; body: PresignReturnEvidenceDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/returns/evidences/presign',
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
    }),

    getReturns: builder.query<
      PaginatedEnvelope<ReturnSummaryDto>,
      Partial<ReturnsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.requestType) qs.set('requestType', params.requestType);
        if (params.orderId) qs.set('orderId', params.orderId);
        const q = qs.toString();
        return {
          url: `/returns${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Returns'],
    }),

    getReturnDetail: builder.query<
      SuccessEnvelope<ReturnDetailDto>,
      { tenantId?: string; returnId: string }
    >({
      query: ({ tenantId, returnId }) => ({
        url: `/returns/${encodeURIComponent(returnId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, arg) => [{ type: 'Returns', id: arg.returnId }, 'Returns'],
    }),

    createReturn: builder.mutation<
      SuccessEnvelope<ReturnDetailDto>,
      { tenantId?: string; body: CreateReturnDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/returns',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Returns', 'Orders', 'AuditLogs'],
    }),

    approveReturn: builder.mutation<
      SuccessEnvelope<ReturnDetailDto>,
      { tenantId?: string; returnId: string; body: DecideReturnDto }
    >({
      query: ({ tenantId, returnId, body }) => ({
        url: `/returns/${encodeURIComponent(returnId)}/approve`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Returns', 'Orders', 'AuditLogs'],
    }),

    rejectReturn: builder.mutation<
      SuccessEnvelope<ReturnDetailDto>,
      { tenantId?: string; returnId: string; body: DecideReturnDto }
    >({
      query: ({ tenantId, returnId, body }) => ({
        url: `/returns/${encodeURIComponent(returnId)}/reject`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Returns', 'Orders', 'AuditLogs'],
    }),

    receiveReturn: builder.mutation<
      SuccessEnvelope<ReturnDetailDto>,
      { tenantId?: string; returnId: string; body: ReceiveReturnDto }
    >({
      query: ({ tenantId, returnId, body }) => ({
        url: `/returns/${encodeURIComponent(returnId)}/receive`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Returns', 'Orders', 'Catalog', 'Inventory', 'AuditLogs'],
    }),

    createExchangeOrder: builder.mutation<
      SuccessEnvelope<{ returnRequest: ReturnDetailDto; exchangeOrder: ExchangeOrderDto }>,
      { tenantId?: string; returnId: string; body: CreateExchangeOrderDto }
    >({
      query: ({ tenantId, returnId, body }) => ({
        url: `/returns/${encodeURIComponent(returnId)}/exchange`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Returns', 'Orders', 'Catalog', 'Inventory', 'AuditLogs'],
    }),

    requestRefund: builder.mutation<
      SuccessEnvelope<RefundDto>,
      { tenantId?: string; returnId: string; body: CreateRefundDto }
    >({
      query: ({ tenantId, returnId, body }) => ({
        url: `/returns/${encodeURIComponent(returnId)}/refunds`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Returns', 'Refunds', 'Orders', 'AuditLogs'],
    }),

    approveRefund: builder.mutation<
      SuccessEnvelope<RefundDto>,
      { tenantId?: string; refundId: string; body: ApproveRefundDto }
    >({
      query: ({ tenantId, refundId, body }) => ({
        url: `/refunds/${encodeURIComponent(refundId)}/approve`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Returns', 'Refunds', 'AuditLogs'],
    }),

    executeRefund: builder.mutation<
      SuccessEnvelope<RefundDto>,
      { tenantId?: string; refundId: string; body: ExecuteRefundDto }
    >({
      query: ({ tenantId, refundId, body }) => ({
        url: `/refunds/${encodeURIComponent(refundId)}/execute`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Returns', 'Refunds', 'Orders', 'AuditLogs'],
    }),
  }),
});

export const {
  usePresignReturnEvidenceMutation,
  useGetReturnsQuery,
  useGetReturnDetailQuery,
  useCreateReturnMutation,
  useApproveReturnMutation,
  useRejectReturnMutation,
  useReceiveReturnMutation,
  useCreateExchangeOrderMutation,
  useRequestRefundMutation,
  useApproveRefundMutation,
  useExecuteRefundMutation,
} = returnsApi;
