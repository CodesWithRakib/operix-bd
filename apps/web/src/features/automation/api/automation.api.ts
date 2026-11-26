import { HEADER_TENANT_ID } from '@operix/config';
import type {
  AiSuggestRequestDto,
  AiSuggestionDto,
  CreateWorkflowDto,
  PaginatedEnvelope,
  RetryWorkflowRunDto,
  SuccessEnvelope,
  ToggleWorkflowDto,
  TriggerWorkflowManualDto,
  UpdateWorkflowDto,
  WorkflowDetailDto,
  WorkflowDto,
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkflowRunsQueryDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const automationApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getWorkflows: builder.query<SuccessEnvelope<WorkflowDto[]>, { tenantId?: string } | void>({
      query: (arg) => ({
        url: '/workflows',
        ...(arg?.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Workflows'],
    }),

    getWorkflowDetail: builder.query<
      SuccessEnvelope<WorkflowDetailDto>,
      { workflowId: string; tenantId?: string }
    >({
      query: ({ workflowId, tenantId }) => ({
        url: `/workflows/${encodeURIComponent(workflowId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, { workflowId }) => [{ type: 'Workflows', id: workflowId }],
    }),

    createWorkflow: builder.mutation<
      SuccessEnvelope<WorkflowDetailDto>,
      { tenantId?: string; body: CreateWorkflowDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/workflows',
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Workflows'],
    }),

    updateWorkflowCloneDraft: builder.mutation<
      SuccessEnvelope<WorkflowDetailDto>,
      { workflowId: string; tenantId?: string; body: UpdateWorkflowDto }
    >({
      query: ({ workflowId, tenantId, body }) => ({
        url: `/workflows/${encodeURIComponent(workflowId)}`,
        method: 'PATCH',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_res, _err, { workflowId }) => [
        'Workflows',
        { type: 'Workflows', id: workflowId },
      ],
    }),

    activateWorkflow: builder.mutation<
      SuccessEnvelope<WorkflowDetailDto>,
      { workflowId: string; versionId?: string; tenantId?: string }
    >({
      query: ({ workflowId, versionId, tenantId }) => ({
        url: `/workflows/${encodeURIComponent(workflowId)}/activate`,
        method: 'POST',
        body: versionId ? { versionId } : {},
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_res, _err, { workflowId }) => [
        'Workflows',
        { type: 'Workflows', id: workflowId },
      ],
    }),

    toggleWorkflow: builder.mutation<
      SuccessEnvelope<WorkflowDetailDto>,
      { workflowId: string; tenantId?: string; body: ToggleWorkflowDto }
    >({
      query: ({ workflowId, tenantId, body }) => ({
        url: `/workflows/${encodeURIComponent(workflowId)}/toggle`,
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_res, _err, { workflowId }) => [
        'Workflows',
        { type: 'Workflows', id: workflowId },
      ],
    }),

    evaluateWorkflowTrigger: builder.mutation<
      SuccessEnvelope<{
        abortedLoopGuard: boolean;
        maxDepth: number;
        executedRunIds: string[];
      }>,
      {
        tenantId?: string;
        triggerEvent: string;
      } & TriggerWorkflowManualDto
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/workflows/evaluate-trigger',
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['WorkflowRuns'],
    }),

    getWorkflowRuns: builder.query<
      PaginatedEnvelope<WorkflowRunDto>,
      Partial<WorkflowRunsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.workflowId) qs.set('workflowId', params.workflowId);
        if (params.status) qs.set('status', params.status);
        const q = qs.toString();
        return {
          url: `/workflows/runs${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['WorkflowRuns'],
    }),

    getWorkflowRunDetail: builder.query<
      SuccessEnvelope<WorkflowRunDetailDto>,
      { runId: string; tenantId?: string }
    >({
      query: ({ runId, tenantId }) => ({
        url: `/workflows/runs/${encodeURIComponent(runId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, { runId }) => [{ type: 'WorkflowRuns', id: runId }],
    }),

    retryWorkflowRun: builder.mutation<
      SuccessEnvelope<WorkflowRunDetailDto>,
      { runId: string; tenantId?: string; body?: RetryWorkflowRunDto }
    >({
      query: ({ runId, tenantId, body }) => ({
        url: `/workflows/runs/${encodeURIComponent(runId)}/retry`,
        method: 'POST',
        body: body ?? {},
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_res, _err, { runId }) => [
        'WorkflowRuns',
        { type: 'WorkflowRuns', id: runId },
      ],
    }),

    suggestAiReply: builder.mutation<
      SuccessEnvelope<AiSuggestionDto>,
      { conversationId: string; tenantId?: string; body: AiSuggestRequestDto }
    >({
      query: ({ conversationId, tenantId, body }) => ({
        url: `/conversations/${encodeURIComponent(conversationId)}/ai-suggest`,
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
    }),
  }),
});

export const {
  useGetWorkflowsQuery,
  useGetWorkflowDetailQuery,
  useCreateWorkflowMutation,
  useUpdateWorkflowCloneDraftMutation,
  useActivateWorkflowMutation,
  useToggleWorkflowMutation,
  useEvaluateWorkflowTriggerMutation,
  useGetWorkflowRunsQuery,
  useGetWorkflowRunDetailQuery,
  useRetryWorkflowRunMutation,
  useSuggestAiReplyMutation,
} = automationApi;
