import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  ChannelConnectionDto,
  ChannelProvider,
  ChannelsOverviewDto,
  CompleteMetaOAuthSelectionDto,
  ConnectChannelDto,
  ConnectChannelResponseDto,
  DisconnectChannelDto,
  MetaOAuthSelectionDto,
  PaginatedEnvelope,
  SuccessEnvelope,
  UpdateWidgetConfigDto,
  WebhookEventDto,
  WebhookEventsQueryDto,
  WidgetConfigDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';
import { buildOffsetQueryString } from '../../../lib/query-params';

export const channelsApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getChannels: builder.query<SuccessEnvelope<ChannelsOverviewDto>, { tenantId?: string } | void>({
      query: (arg) => ({
        url: '/channels',
        ...(arg && arg.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Channels'],
    }),

    connectChannel: builder.mutation<
      SuccessEnvelope<ConnectChannelResponseDto>,
      {
        provider: ChannelProvider;
        body: ConnectChannelDto;
        idempotencyKey: string;
        tenantId?: string;
      }
    >({
      query: ({ provider, body, idempotencyKey, tenantId }) => ({
        url: `/channels/${encodeURIComponent(provider)}/connect`,
        method: 'POST',
        body,
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey,
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
      }),
      invalidatesTags: ['Channels', 'Inbox'],
    }),

    getOAuthSelection: builder.query<
      SuccessEnvelope<MetaOAuthSelectionDto>,
      { selectionId: string; tenantId: string }
    >({
      query: ({ selectionId, tenantId }) => ({
        url: `/channels/oauth/selections/${encodeURIComponent(selectionId)}`,
        headers: { [HEADER_TENANT_ID]: tenantId },
      }),
      keepUnusedDataFor: 0,
    }),

    completeOAuthSelection: builder.mutation<
      SuccessEnvelope<ChannelConnectionDto>,
      {
        selectionId: string;
        tenantId: string;
        body: CompleteMetaOAuthSelectionDto;
        idempotencyKey: string;
      }
    >({
      query: ({ selectionId, tenantId, body, idempotencyKey }) => ({
        url: `/channels/oauth/selections/${encodeURIComponent(selectionId)}/complete`,
        method: 'POST',
        body,
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: idempotencyKey,
          [HEADER_TENANT_ID]: tenantId,
        },
      }),
      invalidatesTags: ['Channels', 'Inbox'],
    }),

    disconnectChannel: builder.mutation<
      SuccessEnvelope<{ disconnected: boolean }>,
      {
        connectionId: string;
        body: DisconnectChannelDto;
        tenantId?: string;
      }
    >({
      query: ({ connectionId, body, tenantId }) => ({
        url: `/channels/${encodeURIComponent(connectionId)}/disconnect`,
        method: 'POST',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Channels', 'Inbox'],
    }),

    getPlatformWebhooks: builder.query<
      PaginatedEnvelope<WebhookEventDto>,
      Partial<WebhookEventsQueryDto>
    >({
      query: (params) => `/platform/webhooks${buildOffsetQueryString(params)}`,
      providesTags: ['Webhooks'],
    }),

    getWidgetConfig: builder.query<SuccessEnvelope<WidgetConfigDto>, { tenantId?: string } | void>({
      query: (arg) => ({
        url: '/portal/widget-config',
        ...(arg && arg.tenantId ? { headers: { [HEADER_TENANT_ID]: arg.tenantId } } : {}),
      }),
      providesTags: ['Channels'],
    }),

    updateWidgetConfig: builder.mutation<
      SuccessEnvelope<WidgetConfigDto>,
      { body: UpdateWidgetConfigDto; tenantId?: string }
    >({
      query: ({ body, tenantId }) => ({
        url: '/portal/widget-config',
        method: 'PUT',
        body,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Channels'],
    }),
  }),
});

export const {
  useGetChannelsQuery,
  useConnectChannelMutation,
  useGetOAuthSelectionQuery,
  useCompleteOAuthSelectionMutation,
  useDisconnectChannelMutation,
  useGetPlatformWebhooksQuery,
  useGetWidgetConfigQuery,
  useUpdateWidgetConfigMutation,
} = channelsApi;
