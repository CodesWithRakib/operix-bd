import { HEADER_TENANT_ID } from '@operix/config';
import type {
  NotificationDeliveryDto,
  NotificationDeliveriesQueryDto,
  NotificationDto,
  NotificationPrefDto,
  NotificationsQueryDto,
  NotificationTemplateDto,
  NotificationTemplatesQueryDto,
  PaginatedEnvelope,
  SuccessEnvelope,
  UpdateNotificationPrefsDto,
  UpsertNotificationTemplateDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';
import { buildOffsetQueryString } from '../../../lib/query-params';

interface TenantScoped {
  tenantId?: string;
}

function buildHeaders(tenantId?: string) {
  return tenantId ? { [HEADER_TENANT_ID]: tenantId } : undefined;
}

export const notificationsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getNotifications: builder.query<
      PaginatedEnvelope<NotificationDto>,
      Partial<NotificationsQueryDto> & TenantScoped
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.cursor) qs.set('cursor', params.cursor);
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.direction) qs.set('direction', params.direction);
        if (params.unreadOnly !== undefined) qs.set('unreadOnly', String(params.unreadOnly));
        if (params.category) qs.set('category', params.category);
        if (params.updatedAfter) qs.set('updatedAfter', params.updatedAfter);
        const q = qs.toString();
        return {
          url: `/notifications${q ? `?${q}` : ''}`,
          headers: buildHeaders(tenantId),
        };
      },
      providesTags: ['Notifications'],
    }),

    getUnreadCount: builder.query<
      SuccessEnvelope<{ unreadCount: number }>,
      TenantScoped | void
    >({
      query: (arg) => ({
        url: '/notifications/unread-count',
        headers: buildHeaders(arg?.tenantId),
      }),
      providesTags: ['Notifications'],
    }),

    markNotificationRead: builder.mutation<
      SuccessEnvelope<NotificationDto>,
      { id: string; tenantId?: string }
    >({
      query: ({ id, tenantId }) => ({
        url: `/notifications/${encodeURIComponent(id)}/read`,
        method: 'POST',
        headers: buildHeaders(tenantId),
      }),
      invalidatesTags: ['Notifications'],
    }),

    markAllNotificationsRead: builder.mutation<
      SuccessEnvelope<{ markedCount: number }>,
      TenantScoped | void
    >({
      query: (arg) => ({
        url: '/notifications/read-all',
        method: 'POST',
        headers: buildHeaders(arg?.tenantId),
      }),
      invalidatesTags: ['Notifications'],
    }),

    getNotificationDeliveries: builder.query<
      PaginatedEnvelope<NotificationDeliveryDto>,
      Partial<NotificationDeliveriesQueryDto> & TenantScoped
    >({
      query: ({ tenantId, ...params }) => ({
        url: `/notifications/deliveries${buildOffsetQueryString(params)}`,
        headers: buildHeaders(tenantId),
      }),
      providesTags: ['Notifications'],
    }),

    getNotificationPreferences: builder.query<
      SuccessEnvelope<NotificationPrefDto[]>,
      TenantScoped | void
    >({
      query: (arg) => ({
        url: '/notifications/preferences',
        headers: buildHeaders(arg?.tenantId),
      }),
      providesTags: ['NotificationPrefs'],
    }),

    updateNotificationPreferences: builder.mutation<
      SuccessEnvelope<NotificationPrefDto[]>,
      UpdateNotificationPrefsDto & TenantScoped
    >({
      query: ({ tenantId, ...body }) => ({
        url: '/notifications/preferences',
        method: 'PUT',
        headers: buildHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['NotificationPrefs'],
    }),

    getNotificationTemplates: builder.query<
      PaginatedEnvelope<NotificationTemplateDto>,
      (Partial<NotificationTemplatesQueryDto> & TenantScoped) | void
    >({
      query: (arg) => {
        const { tenantId, ...params } = arg ?? {};
        return {
          url: `/notifications/templates${buildOffsetQueryString(params)}`,
          headers: buildHeaders(tenantId),
        };
      },
      providesTags: ['NotificationTemplates'],
    }),

    upsertNotificationTemplate: builder.mutation<
      SuccessEnvelope<NotificationTemplateDto>,
      { body: UpsertNotificationTemplateDto; tenantId?: string }
    >({
      query: ({ tenantId, body }) => ({
        url: '/notifications/templates',
        method: 'PUT',
        headers: buildHeaders(tenantId),
        body,
      }),
      invalidatesTags: ['NotificationTemplates'],
    }),
  }),
});

export const {
  useGetNotificationsQuery,
  useLazyGetNotificationsQuery,
  useGetUnreadCountQuery,
  useMarkNotificationReadMutation,
  useMarkAllNotificationsReadMutation,
  useGetNotificationDeliveriesQuery,
  useGetNotificationPreferencesQuery,
  useUpdateNotificationPreferencesMutation,
  useGetNotificationTemplatesQuery,
  useUpsertNotificationTemplateMutation,
} = notificationsApi;
