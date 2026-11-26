import { HEADER_TENANT_ID } from '@operix/config';
import type {
  AssignTaskDto,
  CompleteTaskDto,
  CreateTaskCommentDto,
  CreateTaskDto,
  PaginatedEnvelope,
  SuccessEnvelope,
  TaskCommentDto,
  TaskDetailDto,
  TaskDto,
  TasksQueryDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export interface AssignableTaskStaffOption {
  userId: string;
  fullName: string;
  email: string;
}

export const tasksApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getTaskAssignableStaff: builder.query<
      SuccessEnvelope<AssignableTaskStaffOption[]>,
      { tenantId?: string } | void
    >({
      query: (arg) => ({
        url: '/tasks/assignable-staff',
        ...(arg?.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Tasks', 'Employees'],
    }),

    getTasks: builder.query<
      PaginatedEnvelope<TaskDto>,
      Partial<TasksQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.priority) qs.set('priority', params.priority);
        if (params.taskType) qs.set('taskType', params.taskType);
        if (params.assignedUserId) qs.set('assignedUserId', params.assignedUserId);
        if (params.overdueOnly) qs.set('overdueOnly', 'true');
        if (params.mineOnly) qs.set('mineOnly', 'true');
        const q = qs.toString();
        return {
          url: `/tasks${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Tasks'],
    }),

    getTaskDetail: builder.query<
      SuccessEnvelope<TaskDetailDto>,
      { taskId: string; tenantId?: string }
    >({
      query: ({ taskId, tenantId }) => ({
        url: `/tasks/${encodeURIComponent(taskId)}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_r, _e, { taskId }) => [{ type: 'Tasks', id: taskId }],
    }),

    createTask: builder.mutation<
      SuccessEnvelope<TaskDto>,
      { tenantId?: string; body: CreateTaskDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/tasks',
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Tasks'],
    }),

    assignTask: builder.mutation<
      SuccessEnvelope<TaskDto>,
      { taskId: string; tenantId?: string; body: AssignTaskDto }
    >({
      query: ({ taskId, tenantId, body }) => ({
        url: `/tasks/${encodeURIComponent(taskId)}/assign`,
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_r, _e, { taskId }) => ['Tasks', { type: 'Tasks', id: taskId }],
    }),

    completeTask: builder.mutation<
      SuccessEnvelope<TaskDto>,
      { taskId: string; tenantId?: string; body: CompleteTaskDto }
    >({
      query: ({ taskId, tenantId, body }) => ({
        url: `/tasks/${encodeURIComponent(taskId)}/complete`,
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_r, _e, { taskId }) => ['Tasks', { type: 'Tasks', id: taskId }],
    }),

    addTaskComment: builder.mutation<
      SuccessEnvelope<TaskCommentDto>,
      { taskId: string; tenantId?: string; body: CreateTaskCommentDto }
    >({
      query: ({ taskId, tenantId, body }) => ({
        url: `/tasks/${encodeURIComponent(taskId)}/comments`,
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: (_r, _e, { taskId }) => ['Tasks', { type: 'Tasks', id: taskId }],
    }),
  }),
});

export const {
  useGetTaskAssignableStaffQuery,
  useGetTasksQuery,
  useGetTaskDetailQuery,
  useCreateTaskMutation,
  useAssignTaskMutation,
  useCompleteTaskMutation,
  useAddTaskCommentMutation,
} = tasksApi;
