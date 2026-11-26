import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AssignTicketDto,
  CreateTicketDto,
  PaginatedEnvelope,
  PostTicketMessageDto,
  PresignAttachmentDto,
  PresignAttachmentResponseDto,
  SubmitCsatDto,
  SuccessEnvelope,
  TicketAssigneeOptionDto,
  TicketDetailDto,
  TicketMessageDto,
  TicketsQueryDto,
  TicketSummaryDto,
  UpdateTicketStatusDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

interface TenantScoped {
  tenantId?: string;
}

function buildTicketHeaders(tenantId?: string, extra?: Record<string, string>) {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (tenantId) {
    headers[HEADER_TENANT_ID] = tenantId;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export const supportApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getTickets: builder.query<
      PaginatedEnvelope<TicketSummaryDto>,
      Partial<TicketsQueryDto> & TenantScoped
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.priority) qs.set('priority', params.priority);
        if (params.category) qs.set('category', params.category);
        if (params.assignedUserId) qs.set('assignedUserId', params.assignedUserId);
        if (params.unassignedOnly !== undefined) {
          qs.set('unassignedOnly', String(params.unassignedOnly));
        }
        if (params.search?.trim()) qs.set('search', params.search.trim());
        const q = qs.toString();
        return {
          url: `/tickets${q ? `?${q}` : ''}`,
          headers: buildTicketHeaders(tenantId),
        };
      },
      providesTags: ['Tickets'],
    }),

    getTicketDetail: builder.query<
      SuccessEnvelope<TicketDetailDto>,
      { ticketId: string; tenantId?: string }
    >({
      query: ({ ticketId, tenantId }) => ({
        url: `/tickets/${encodeURIComponent(ticketId)}`,
        headers: buildTicketHeaders(tenantId),
      }),
      providesTags: (_res, _err, { ticketId }) => [{ type: 'Tickets', id: ticketId }],
    }),

    getTicketAssignees: builder.query<
      SuccessEnvelope<TicketAssigneeOptionDto[]>,
      TenantScoped | void
    >({
      query: (arg) => ({
        url: '/tickets/assignees',
        headers: buildTicketHeaders(arg?.tenantId),
      }),
      providesTags: ['StaffOptions'],
    }),

    presignTicketAttachment: builder.mutation<
      SuccessEnvelope<PresignAttachmentResponseDto>,
      { tenantId?: string; body: PresignAttachmentDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/tickets/attachments/presign',
        method: 'POST',
        headers: buildTicketHeaders(tenantId),
        body,
      }),
    }),

    createTicket: builder.mutation<
      SuccessEnvelope<TicketDetailDto>,
      { tenantId?: string; body: CreateTicketDto; idempotencyKey?: string }
    >({
      query: ({ tenantId, body, idempotencyKey }) => ({
        url: '/tickets',
        method: 'POST',
        headers: buildTicketHeaders(tenantId, {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
        }),
        body,
      }),
      invalidatesTags: ['Tickets', 'AuditLogs'],
    }),

    postTicketMessage: builder.mutation<
      SuccessEnvelope<TicketMessageDto>,
      {
        ticketId: string;
        tenantId?: string;
        body: PostTicketMessageDto;
        idempotencyKey?: string;
      }
    >({
      query: ({ ticketId, tenantId, body, idempotencyKey }) => ({
        url: `/tickets/${encodeURIComponent(ticketId)}/messages`,
        method: 'POST',
        headers: buildTicketHeaders(tenantId, {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
        }),
        body,
      }),
      invalidatesTags: (_res, _err, { ticketId }) => [
        'Tickets',
        { type: 'Tickets', id: ticketId },
      ],
    }),

    assignTicket: builder.mutation<
      SuccessEnvelope<TicketDetailDto>,
      { ticketId: string; tenantId?: string; body: AssignTicketDto }
    >({
      query: ({ ticketId, tenantId, body }) => ({
        url: `/tickets/${encodeURIComponent(ticketId)}/assign`,
        method: 'POST',
        headers: buildTicketHeaders(tenantId),
        body,
      }),
      invalidatesTags: (_res, _err, { ticketId }) => [
        'Tickets',
        { type: 'Tickets', id: ticketId },
        'AuditLogs',
      ],
    }),

    updateTicketStatus: builder.mutation<
      SuccessEnvelope<TicketDetailDto>,
      { ticketId: string; tenantId?: string; body: UpdateTicketStatusDto }
    >({
      query: ({ ticketId, tenantId, body }) => ({
        url: `/tickets/${encodeURIComponent(ticketId)}/status`,
        method: 'PATCH',
        headers: buildTicketHeaders(tenantId),
        body,
      }),
      invalidatesTags: (_res, _err, { ticketId }) => [
        'Tickets',
        { type: 'Tickets', id: ticketId },
        'AuditLogs',
      ],
    }),

    submitTicketCsat: builder.mutation<
      SuccessEnvelope<TicketDetailDto>,
      {
        ticketId: string;
        tenantId?: string;
        body: SubmitCsatDto;
        idempotencyKey?: string;
      }
    >({
      query: ({ ticketId, tenantId, body, idempotencyKey }) => ({
        url: `/tickets/${encodeURIComponent(ticketId)}/csat`,
        method: 'POST',
        headers: buildTicketHeaders(tenantId, {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey ?? crypto.randomUUID(),
        }),
        body,
      }),
      invalidatesTags: (_res, _err, { ticketId }) => [
        'Tickets',
        { type: 'Tickets', id: ticketId },
        'AuditLogs',
      ],
    }),
  }),
});

export const {
  useGetTicketsQuery,
  useGetTicketDetailQuery,
  useGetTicketAssigneesQuery,
  usePresignTicketAttachmentMutation,
  useCreateTicketMutation,
  usePostTicketMessageMutation,
  useAssignTicketMutation,
  useUpdateTicketStatusMutation,
  useSubmitTicketCsatMutation,
} = supportApi;
