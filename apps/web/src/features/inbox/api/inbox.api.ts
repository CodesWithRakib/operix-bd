import type {
  AssignableAgentDto,
  AssignConversationDto,
  ConversationDetailDto,
  ConversationListDto,
  ConversationsQueryDto,
  CreateInternalNoteDto,
  CreateSavedReplyDto,
  InternalNoteDto,
  MessageDto,
  MessagesCursorQueryDto,
  PaginatedEnvelope,
  PresignAttachmentDto,
  PresignAttachmentResponseDto,
  ReopenConversationDto,
  ResolveConversationDto,
  SavedRepliesQueryDto,
  SavedReplyDto,
  SendMessageDto,
  SuccessEnvelope,
  UpdateConversationTagsDto,
  UpdateSavedReplyDto,
} from '@operix/contracts';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import { apiSlice } from '../../../store/api-slice';

export const inboxApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getConversations: builder.query<
      PaginatedEnvelope<ConversationListDto>,
      Partial<ConversationsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.queue) qs.set('queue', params.queue);
        if (params.channel) qs.set('channel', params.channel);
        if (params.status) qs.set('status', params.status);
        if (params.priority) qs.set('priority', params.priority);
        if (params.assignedUserId) qs.set('assignedUserId', params.assignedUserId);
        if (params.unreadOnly) qs.set('unreadOnly', 'true');
        if (params.updatedAfter) qs.set('updatedAfter', params.updatedAfter);
        if (params.search?.trim()) qs.set('search', params.search.trim());
        const q = qs.toString();
        return {
          url: `/conversations${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Inbox'],
    }),

    getConversationDetail: builder.query<SuccessEnvelope<ConversationDetailDto>, string>({
      query: (conversationId) => `/conversations/${encodeURIComponent(conversationId)}`,
      providesTags: (_res, _err, conversationId) => [{ type: 'Inbox', id: conversationId }],
    }),

    getConversationMessages: builder.query<
      PaginatedEnvelope<MessageDto>,
      { conversationId: string } & Partial<MessagesCursorQueryDto>
    >({
      query: ({ conversationId, cursor, limit, direction, afterMessageId }) => {
        const qs = new URLSearchParams();
        if (cursor) qs.set('cursor', cursor);
        if (limit) qs.set('limit', String(limit));
        if (direction) qs.set('direction', direction);
        if (afterMessageId) qs.set('afterMessageId', afterMessageId);
        const q = qs.toString();
        return `/conversations/${encodeURIComponent(conversationId)}/messages${q ? `?${q}` : ''}`;
      },
      providesTags: (_res, _err, { conversationId }) => [
        { type: 'Inbox', id: `msgs-${conversationId}` },
      ],
    }),

    getConversationNotes: builder.query<
      PaginatedEnvelope<InternalNoteDto>,
      { conversationId: string; page?: number; limit?: number }
    >({
      query: ({ conversationId, page = 1, limit = 50 }) =>
        `/conversations/${encodeURIComponent(conversationId)}/notes?page=${page}&limit=${limit}`,
      providesTags: (_res, _err, { conversationId }) => [
        { type: 'Inbox', id: `notes-${conversationId}` },
      ],
    }),

    getAssignableAgents: builder.query<
      SuccessEnvelope<AssignableAgentDto[]>,
      { tenantId?: string } | void
    >({
      query: (arg) => ({
        url: '/conversations/assignable-agents',
        ...(arg && arg.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['StaffOptions'],
    }),

    presignAttachment: builder.mutation<
      SuccessEnvelope<PresignAttachmentResponseDto>,
      { conversationId: string; body: PresignAttachmentDto }
    >({
      query: ({ conversationId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/attachments/presign`,
        method: 'POST',
        body,
      }),
    }),

    sendMessage: builder.mutation<
      SuccessEnvelope<MessageDto>,
      { conversationId: string; body: SendMessageDto; idempotencyKey: string }
    >({
      query: ({ conversationId, body, idempotencyKey }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/messages`,
        method: 'POST',
        body,
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey,
        },
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        'Inbox',
        { type: 'Inbox', id: conversationId },
        { type: 'Inbox', id: `msgs-${conversationId}` },
      ],
    }),

    retryMessage: builder.mutation<
      SuccessEnvelope<MessageDto>,
      { conversationId: string; messageId: string }
    >({
      query: ({ conversationId, messageId }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/retry`,
        method: 'POST',
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        { type: 'Inbox', id: `msgs-${conversationId}` },
      ],
    }),

    createInternalNote: builder.mutation<
      SuccessEnvelope<InternalNoteDto>,
      { conversationId: string; body: CreateInternalNoteDto }
    >({
      query: ({ conversationId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/notes`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        { type: 'Inbox', id: `notes-${conversationId}` },
      ],
    }),

    assignConversation: builder.mutation<
      SuccessEnvelope<ConversationListDto>,
      { conversationId: string; body: AssignConversationDto }
    >({
      query: ({ conversationId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/assign`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        'Inbox',
        { type: 'Inbox', id: conversationId },
      ],
    }),

    resolveConversation: builder.mutation<
      SuccessEnvelope<ConversationListDto>,
      { conversationId: string; body: ResolveConversationDto }
    >({
      query: ({ conversationId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/resolve`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        'Inbox',
        { type: 'Inbox', id: conversationId },
      ],
    }),

    reopenConversation: builder.mutation<
      SuccessEnvelope<ConversationListDto>,
      { conversationId: string; body: ReopenConversationDto }
    >({
      query: ({ conversationId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/reopen`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        'Inbox',
        { type: 'Inbox', id: conversationId },
      ],
    }),

    updateConversationTags: builder.mutation<
      SuccessEnvelope<{ tags: string[] }>,
      { conversationId: string; body: UpdateConversationTagsDto }
    >({
      query: ({ conversationId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/tags`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_res, _err, { conversationId }) => [
        'Inbox',
        { type: 'Inbox', id: conversationId },
      ],
    }),

    getSavedReplies: builder.query<
      PaginatedEnvelope<SavedReplyDto>,
      Partial<SavedRepliesQueryDto>
    >({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.channelScope) qs.set('channelScope', params.channelScope);
        if (params.search?.trim()) qs.set('search', params.search.trim());
        const q = qs.toString();
        return `/saved-replies${q ? `?${q}` : ''}`;
      },
      providesTags: ['SavedReplies'],
    }),

    createSavedReply: builder.mutation<SuccessEnvelope<SavedReplyDto>, CreateSavedReplyDto>({
      query: (body) => ({ url: '/saved-replies', method: 'POST', body }),
      invalidatesTags: ['SavedReplies'],
    }),

    updateSavedReply: builder.mutation<
      SuccessEnvelope<SavedReplyDto>,
      { id: string; body: UpdateSavedReplyDto }
    >({
      query: ({ id, body }) => ({
        url: `/saved-replies/${encodeURIComponent(id)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['SavedReplies'],
    }),

    deleteSavedReply: builder.mutation<SuccessEnvelope<{ deleted: boolean }>, string>({
      query: (id) => ({
        url: `/saved-replies/${encodeURIComponent(id)}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['SavedReplies'],
    }),

    issueWsTicket: builder.mutation<SuccessEnvelope<{ ticket: string }>, { tenantId?: string } | void>({
      query: (arg) => ({
        url: '/auth/ws-ticket',
        method: 'POST',
        ...(arg && arg.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
    }),
  }),
});

export const {
  useGetConversationsQuery,
  useGetConversationDetailQuery,
  useGetConversationMessagesQuery,
  useGetConversationNotesQuery,
  useGetAssignableAgentsQuery,
  usePresignAttachmentMutation,
  useSendMessageMutation,
  useRetryMessageMutation,
  useCreateInternalNoteMutation,
  useAssignConversationMutation,
  useResolveConversationMutation,
  useReopenConversationMutation,
  useUpdateConversationTagsMutation,
  useGetSavedRepliesQuery,
  useCreateSavedReplyMutation,
  useUpdateSavedReplyMutation,
  useDeleteSavedReplyMutation,
  useIssueWsTicketMutation,
} = inboxApi;
