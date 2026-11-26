import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import type {
  BulkBookShipmentsDto,
  BulkPreflightResultDto,
  CancelShipmentDto,
  CourierAccountDto,
  CourierAreaDto,
  CourierPickupStoreDto,
  CourierProviderDto,
  CourierSettlementDto,
  CourierSettlementsQueryDto,
  CreateCourierAccountDto,
  CreatePickupStoreDto,
  CreateShipmentDto,
  PaginatedEnvelope,
  RecordSettlementDto,
  RecordShipmentManualEventDto,
  ShipmentDto,
  ShipmentsQueryDto,
  ShipmentTrackingDto,
  SuccessEnvelope,
  UpdateCourierAccountDto,
} from '@operix/contracts';
import { apiSlice } from '../../../store/api-slice';

export const courierApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getCourierProviders: builder.query<
      SuccessEnvelope<CourierProviderDto[]>,
      { tenantId?: string }
    >({
      query: ({ tenantId }) => ({
        url: '/couriers/providers',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Courier'],
    }),

    getCourierAccounts: builder.query<
      SuccessEnvelope<CourierAccountDto[]>,
      { tenantId?: string }
    >({
      query: ({ tenantId }) => ({
        url: '/couriers/accounts',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Courier'],
    }),

    saveCourierAccount: builder.mutation<
      SuccessEnvelope<CourierAccountDto>,
      { tenantId?: string; body: CreateCourierAccountDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/couriers/accounts',
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Courier', 'AuditLogs'],
    }),

    updateCourierAccount: builder.mutation<
      SuccessEnvelope<CourierAccountDto>,
      { tenantId?: string; accountId: string; body: UpdateCourierAccountDto }
    >({
      query: ({ tenantId, accountId, body }) => ({
        url: `/couriers/accounts/${encodeURIComponent(accountId)}`,
        method: 'PATCH',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Courier', 'AuditLogs'],
    }),

    addCourierPickupStore: builder.mutation<
      SuccessEnvelope<CourierPickupStoreDto>,
      { tenantId?: string; accountId: string; body: CreatePickupStoreDto }
    >({
      query: ({ tenantId, accountId, body }) => ({
        url: `/couriers/accounts/${encodeURIComponent(accountId)}/pickup-stores`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Courier'],
    }),

    getCourierAreas: builder.query<
      SuccessEnvelope<CourierAreaDto[]>,
      { tenantId?: string; accountId: string; search?: string }
    >({
      query: ({ tenantId, accountId, search }) => ({
        url: `/couriers/accounts/${encodeURIComponent(accountId)}/areas${search ? `?search=${encodeURIComponent(search)}` : ''}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: ['Courier'],
    }),

    getShipments: builder.query<
      PaginatedEnvelope<ShipmentDto>,
      Partial<ShipmentsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.status) qs.set('status', params.status);
        if (params.providerCode) qs.set('providerCode', params.providerCode);
        if (params.reconciliationRequired !== undefined) {
          qs.set('reconciliationRequired', String(params.reconciliationRequired));
        }
        if (params.orderId) qs.set('orderId', params.orderId);
        const q = qs.toString();
        return {
          url: `/shipments${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Shipments'],
    }),

    bookShipment: builder.mutation<
      SuccessEnvelope<ShipmentDto>,
      { tenantId?: string; body: CreateShipmentDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/shipments',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Shipments', 'Orders', 'AuditLogs'],
    }),

    bulkBookShipments: builder.mutation<
      SuccessEnvelope<BulkPreflightResultDto>,
      { tenantId?: string; body: BulkBookShipmentsDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/shipments/bulk-book',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Shipments', 'Orders', 'AuditLogs'],
    }),

    getShipmentTracking: builder.query<
      SuccessEnvelope<ShipmentTrackingDto>,
      { tenantId?: string; shipmentId: string; refresh?: boolean }
    >({
      query: ({ tenantId, shipmentId, refresh }) => ({
        url: `/shipments/${encodeURIComponent(shipmentId)}/tracking${refresh ? '?refresh=true' : ''}`,
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      providesTags: (_res, _err, arg) => [{ type: 'Shipments', id: arg.shipmentId }, 'Shipments'],
    }),

    recordShipmentManualEvent: builder.mutation<
      SuccessEnvelope<ShipmentTrackingDto>,
      { tenantId?: string; shipmentId: string; body: RecordShipmentManualEventDto }
    >({
      query: ({ tenantId, shipmentId, body }) => ({
        url: `/shipments/${encodeURIComponent(shipmentId)}/manual-event`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Shipments', 'Orders', 'AuditLogs'],
    }),

    reconcileShipment: builder.mutation<
      SuccessEnvelope<ShipmentDto>,
      { tenantId?: string; shipmentId: string }
    >({
      query: ({ tenantId, shipmentId }) => ({
        url: `/shipments/${encodeURIComponent(shipmentId)}/reconcile`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
      }),
      invalidatesTags: ['Shipments', 'Orders', 'AuditLogs'],
    }),

    cancelShipment: builder.mutation<
      SuccessEnvelope<ShipmentDto>,
      { tenantId?: string; shipmentId: string; body: CancelShipmentDto }
    >({
      query: ({ tenantId, shipmentId, body }) => ({
        url: `/shipments/${encodeURIComponent(shipmentId)}/cancel`,
        method: 'POST',
        ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        body,
      }),
      invalidatesTags: ['Shipments', 'Orders', 'AuditLogs'],
    }),

    getCourierSettlements: builder.query<
      PaginatedEnvelope<CourierSettlementDto>,
      Partial<CourierSettlementsQueryDto> & { tenantId?: string }
    >({
      query: ({ tenantId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.page) qs.set('page', String(params.page));
        if (params.limit) qs.set('limit', String(params.limit));
        if (params.providerId) qs.set('providerId', params.providerId);
        if (params.shipmentId) qs.set('shipmentId', params.shipmentId);
        const q = qs.toString();
        return {
          url: `/couriers/settlements${q ? `?${q}` : ''}`,
          ...(tenantId ? { headers: { [HEADER_TENANT_ID]: tenantId } } : {}),
        };
      },
      providesTags: ['Courier', 'Shipments'],
    }),

    recordCourierSettlement: builder.mutation<
      SuccessEnvelope<CourierSettlementDto>,
      { tenantId?: string; body: RecordSettlementDto }
    >({
      query: ({ tenantId, body }) => ({
        url: '/couriers/settlements',
        method: 'POST',
        headers: {
          [HEADER_IDEMPOTENCY_KEY]: crypto.randomUUID(),
          ...(tenantId ? { [HEADER_TENANT_ID]: tenantId } : {}),
        },
        body,
      }),
      invalidatesTags: ['Courier', 'Shipments', 'AuditLogs'],
    }),
  }),
});

export const {
  useGetCourierProvidersQuery,
  useGetCourierAccountsQuery,
  useSaveCourierAccountMutation,
  useUpdateCourierAccountMutation,
  useAddCourierPickupStoreMutation,
  useGetCourierAreasQuery,
  useGetShipmentsQuery,
  useBookShipmentMutation,
  useBulkBookShipmentsMutation,
  useGetShipmentTrackingQuery,
  useLazyGetShipmentTrackingQuery,
  useRecordShipmentManualEventMutation,
  useReconcileShipmentMutation,
  useCancelShipmentMutation,
  useGetCourierSettlementsQuery,
  useRecordCourierSettlementMutation,
} = courierApi;
