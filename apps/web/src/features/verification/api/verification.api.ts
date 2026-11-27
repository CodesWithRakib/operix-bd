import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  AssignVerificationTaskDto,
  CallbackScheduleDto,
  LogVerificationAttemptDto,
  LogVerificationAttemptResponseDto,
  PaginatedEnvelope,
  ScheduleCallbackDto,
  SuccessEnvelope,
  VerificationTaskDto,
  VerificationTasksQueryDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';
import { buildOffsetQueryString } from '../../../lib/query-params';

export const verificationApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getVerificationTasks: builder.query<
      PaginatedEnvelope<VerificationTaskDto>,
      Partial<VerificationTasksQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => ({
        url: `/verification-tasks${buildOffsetQueryString(params)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Verification'],
    }),

    assignVerificationTask: builder.mutation<
      SuccessEnvelope<VerificationTaskDto>,
      { tenantId?: string; taskId: string; body: AssignVerificationTaskDto }
    >({
      query: ({ tenantId, taskId, body }) => ({
        url: `/verification-tasks/${encodeURIComponent(taskId)}/assign`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Verification', 'Orders', 'AuditLogs'],
    }),

    logVerificationAttempt: builder.mutation<
      SuccessEnvelope<LogVerificationAttemptResponseDto>,
      { tenantId?: string; taskId: string; body: LogVerificationAttemptDto }
    >({
      query: ({ tenantId, taskId, body }) => ({
        url: `/verification-tasks/${encodeURIComponent(taskId)}/attempts`,
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: (_res, _err, arg) => [
        'Verification',
        'Orders',
        ...(arg ? ['Catalog' as const, 'Inventory' as const] : []),
        'Subscriptions',
        'AuditLogs',
      ],
    }),

    scheduleVerificationCallback: builder.mutation<
      SuccessEnvelope<CallbackScheduleDto>,
      { tenantId?: string; taskId: string; body: ScheduleCallbackDto }
    >({
      query: ({ tenantId, taskId, body }) => ({
        url: `/verification-tasks/${encodeURIComponent(taskId)}/callback`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Verification', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetVerificationTasksQuery,
  useAssignVerificationTaskMutation,
  useLogVerificationAttemptMutation,
  useScheduleVerificationCallbackMutation,
} = verificationApi;
