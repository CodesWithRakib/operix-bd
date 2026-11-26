import type {
  BackupRecordDto,
  BackupRecordsQueryDto,
  FeatureFlagDto,
  JobFailureDto,
  JobFailuresQueryDto,
  LogRestoreDrillDto,
  PaginatedEnvelope,
  PlatformSettingsDto,
  ProviderHealthDto,
  QueueDepthDto,
  ReplayWebhookDto,
  RetryJobFailureDto,
  SecurityEventDto,
  SecurityEventsQueryDto,
  SuccessEnvelope,
  SystemHealthDto,
  ToggleFeatureFlagDto,
  UpdateIntegrationConfigDto,
  UpdatePlatformSettingsDto,
  WebhookEventDto,
  WebhookEventsQueryDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const platformApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getPlatformHealth: builder.query<SuccessEnvelope<SystemHealthDto>, void>({
      query: () => '/admin/health',
      providesTags: ['PlatformHealth'],
    }),

    getPlatformSettings: builder.query<SuccessEnvelope<PlatformSettingsDto>, void>({
      query: () => '/admin/settings',
      providesTags: ['PlatformSettings'],
    }),

    updatePlatformSettings: builder.mutation<
      SuccessEnvelope<PlatformSettingsDto>,
      UpdatePlatformSettingsDto
    >({
      query: (body) => ({
        url: '/admin/settings',
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['PlatformSettings', 'PlatformHealth', 'FeatureFlags', 'AuditLogs'],
    }),

    getPlatformIntegrations: builder.query<SuccessEnvelope<ProviderHealthDto[]>, void>({
      query: () => '/admin/integrations',
      providesTags: ['Integrations'],
    }),

    updatePlatformIntegration: builder.mutation<
      SuccessEnvelope<ProviderHealthDto>,
      { provider: string; body: UpdateIntegrationConfigDto }
    >({
      query: ({ provider, body }) => ({
        url: `/admin/integrations/${encodeURIComponent(provider)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Integrations', 'PlatformHealth', 'AuditLogs'],
    }),

    getAdminWebhooks: builder.query<
      PaginatedEnvelope<WebhookEventDto>,
      Partial<WebhookEventsQueryDto>
    >({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.provider) qs.set('provider', params.provider);
        if (params.status) qs.set('status', params.status);
        if (params.tenantId) qs.set('tenantId', params.tenantId);
        const queryStr = qs.toString();
        return `/admin/webhooks${queryStr ? `?${queryStr}` : ''}`;
      },
      providesTags: ['Webhooks'],
    }),

    replayAdminWebhook: builder.mutation<
      SuccessEnvelope<WebhookEventDto>,
      { eventId: string; body: ReplayWebhookDto }
    >({
      query: ({ eventId, body }) => ({
        url: `/admin/webhooks/${encodeURIComponent(eventId)}/replay`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Webhooks', 'PlatformHealth', 'AuditLogs'],
    }),

    getQueueDepths: builder.query<SuccessEnvelope<QueueDepthDto[]>, void>({
      query: () => '/admin/jobs/queues',
      providesTags: ['JobFailures'],
    }),

    getJobFailures: builder.query<PaginatedEnvelope<JobFailureDto>, Partial<JobFailuresQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.queueName) qs.set('queueName', params.queueName);
        if (params.status) qs.set('status', params.status);
        if (params.search) qs.set('search', params.search);
        const queryStr = qs.toString();
        return `/admin/jobs/failures${queryStr ? `?${queryStr}` : ''}`;
      },
      providesTags: ['JobFailures'],
    }),

    retryJobFailure: builder.mutation<
      SuccessEnvelope<JobFailureDto>,
      { failureId: string; body: RetryJobFailureDto }
    >({
      query: ({ failureId, body }) => ({
        url: `/admin/jobs/failures/${encodeURIComponent(failureId)}/retry`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['JobFailures', 'PlatformHealth', 'AuditLogs'],
    }),

    getFeatureFlags: builder.query<SuccessEnvelope<FeatureFlagDto[]>, void>({
      query: () => '/admin/feature-flags',
      providesTags: ['FeatureFlags'],
    }),

    updateFeatureFlag: builder.mutation<
      SuccessEnvelope<FeatureFlagDto>,
      { flagKey: string; body: ToggleFeatureFlagDto }
    >({
      query: ({ flagKey, body }) => ({
        url: `/admin/feature-flags/${encodeURIComponent(flagKey)}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['FeatureFlags', 'PlatformSettings', 'AuditLogs'],
    }),

    getBackups: builder.query<PaginatedEnvelope<BackupRecordDto>, Partial<BackupRecordsQueryDto>>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.backupType) qs.set('backupType', params.backupType);
        if (params.status) qs.set('status', params.status);
        const queryStr = qs.toString();
        return `/admin/backups${queryStr ? `?${queryStr}` : ''}`;
      },
      providesTags: ['Backups'],
    }),

    logRestoreDrill: builder.mutation<SuccessEnvelope<BackupRecordDto>, LogRestoreDrillDto>({
      query: (body) => ({
        url: '/admin/backups/drills',
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Backups', 'AuditLogs'],
    }),

    getSecurityEvents: builder.query<
      PaginatedEnvelope<SecurityEventDto>,
      Partial<SecurityEventsQueryDto>
    >({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.eventType) qs.set('eventType', params.eventType);
        if (params.severity) qs.set('severity', params.severity);
        const queryStr = qs.toString();
        return `/admin/security-events${queryStr ? `?${queryStr}` : ''}`;
      },
      providesTags: ['SecurityEvents'],
    }),
  }),
});

export const {
  useGetPlatformHealthQuery,
  useGetPlatformSettingsQuery,
  useUpdatePlatformSettingsMutation,
  useGetPlatformIntegrationsQuery,
  useUpdatePlatformIntegrationMutation,
  useGetAdminWebhooksQuery,
  useReplayAdminWebhookMutation,
  useGetQueueDepthsQuery,
  useGetJobFailuresQuery,
  useRetryJobFailureMutation,
  useGetFeatureFlagsQuery,
  useUpdateFeatureFlagMutation,
  useGetBackupsQuery,
  useLogRestoreDrillMutation,
  useGetSecurityEventsQuery,
} = platformApi;
