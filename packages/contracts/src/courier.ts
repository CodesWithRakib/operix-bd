import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ConnectionStatusSchema,
  CourierOwnershipTypeSchema,
  CourierProviderCodeSchema,
  type ConnectionStatus,
  type CourierOwnershipType,
  type CourierProviderCode,
  type OrderStatus,
  type ShipmentEventSource,
  ShipmentStatusSchema,
  type ShipmentStatus,
} from './enums.js';

export const CourierWebhookProviderSchema = z.enum(['steadfast', 'pathao', 'redx', 'paperfly']);
export type CourierWebhookProvider = z.infer<typeof CourierWebhookProviderSchema>;

function normalizeRawKey(rawStatus: string): string {
  return rawStatus
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

const STEADFAST_STATUS_MAP: Record<string, ShipmentStatus> = {
  in_review: 'BOOKED',
  pending: 'BOOKED',
  pickup: 'PICKED_UP',
  picked_up: 'PICKED_UP',
  in_transit: 'IN_TRANSIT',
  out_for_delivery: 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  delivered_approval_pending: 'DELIVERED',
  partial_delivered: 'DELIVERED',
  partial_delivered_approval_pending: 'DELIVERED',
  hold: 'FAILED_ATTEMPT',
  failed: 'FAILED_ATTEMPT',
  cancelled_approval_pending: 'RTO_INITIATED',
  returned: 'RETURNED',
  cancelled: 'CANCELLED',
  unknown: 'UNKNOWN',
  unknown_approval_pending: 'UNKNOWN',
};

const PATHAO_STATUS_MAP: Record<string, ShipmentStatus> = {
  pending: 'BOOKED',
  order_created: 'BOOKED',
  pickup_requested: 'BOOKED',
  assigned_for_pickup: 'BOOKED',
  picked: 'PICKED_UP',
  pickup_done: 'PICKED_UP',
  at_the_sorting_hub: 'IN_TRANSIT',
  in_transit: 'IN_TRANSIT',
  received_at_last_mile_hub: 'IN_TRANSIT',
  assigned_for_delivery: 'OUT_FOR_DELIVERY',
  delivery_ongoing: 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  partial_delivery: 'DELIVERED',
  delivery_failed: 'FAILED_ATTEMPT',
  on_hold: 'FAILED_ATTEMPT',
  return_initiated: 'RTO_INITIATED',
  return: 'RETURNED',
  returned: 'RETURNED',
  pickup_cancelled: 'CANCELLED',
  cancelled: 'CANCELLED',
};

const REDX_STATUS_MAP: Record<string, ShipmentStatus> = {
  ready_for_delivery: 'BOOKED',
  pickup_pending: 'BOOKED',
  picked_up: 'PICKED_UP',
  in_transit: 'IN_TRANSIT',
  delivery_in_progress: 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  agent_hold: 'FAILED_ATTEMPT',
  failed_attempt: 'FAILED_ATTEMPT',
  agent_returning: 'RTO_INITIATED',
  returned: 'RETURNED',
  cancelled: 'CANCELLED',
};

const PAPERFLY_STATUS_MAP: Record<string, ShipmentStatus> = {
  created: 'BOOKED',
  picked: 'PICKED_UP',
  in_transit: 'IN_TRANSIT',
  on_the_way: 'OUT_FOR_DELIVERY',
  delivered: 'DELIVERED',
  hold: 'FAILED_ATTEMPT',
  returned: 'RETURNED',
  cancelled: 'CANCELLED',
};

const PROVIDER_STATUS_MAPS: Record<CourierProviderCode, Record<string, ShipmentStatus>> = {
  STEADFAST: STEADFAST_STATUS_MAP,
  PATHAO: PATHAO_STATUS_MAP,
  REDX: REDX_STATUS_MAP,
  PAPERFLY: PAPERFLY_STATUS_MAP,
  MANUAL: {
    pending_booking: 'PENDING_BOOKING',
    booked: 'BOOKED',
    picked_up: 'PICKED_UP',
    in_transit: 'IN_TRANSIT',
    out_for_delivery: 'OUT_FOR_DELIVERY',
    delivered: 'DELIVERED',
    failed_attempt: 'FAILED_ATTEMPT',
    rto_initiated: 'RTO_INITIATED',
    returned: 'RETURNED',
    cancelled: 'CANCELLED',
    unknown: 'UNKNOWN',
  },
};

export function normalizeCourierStatus(
  providerCode: CourierProviderCode,
  rawStatus: string,
): ShipmentStatus {
  const normalizedKey = normalizeRawKey(rawStatus);
  const direct = PROVIDER_STATUS_MAPS[providerCode]?.[normalizedKey];
  if (direct) {
    return direct;
  }

  const parsedCanonical = ShipmentStatusSchema.safeParse(normalizedKey.toUpperCase());
  if (parsedCanonical.success) {
    return parsedCanonical.data;
  }

  if (normalizedKey.includes('deliver') && !normalizedKey.includes('fail')) {
    return normalizedKey.includes('ongoing') || normalizedKey.includes('progress')
      ? 'OUT_FOR_DELIVERY'
      : 'DELIVERED';
  }
  if (normalizedKey.includes('rto')) {
    return 'RTO_INITIATED';
  }
  if (normalizedKey.includes('return')) {
    return 'RETURNED';
  }
  if (normalizedKey.includes('fail') || normalizedKey.includes('hold')) {
    return 'FAILED_ATTEMPT';
  }
  if (normalizedKey.includes('cancel')) {
    return 'CANCELLED';
  }
  if (normalizedKey.includes('pickup') || normalizedKey.includes('picked')) {
    return 'PICKED_UP';
  }
  if (normalizedKey.includes('transit') || normalizedKey.includes('hub')) {
    return 'IN_TRANSIT';
  }
  return 'UNKNOWN';
}

const SHIPMENT_TO_ORDER_STATUS: Record<ShipmentStatus, OrderStatus | null> = {
  PENDING_BOOKING: null,
  BOOKED: 'COURIER_BOOKED',
  PICKED_UP: 'IN_TRANSIT',
  IN_TRANSIT: 'IN_TRANSIT',
  OUT_FOR_DELIVERY: 'IN_TRANSIT',
  DELIVERED: 'DELIVERED',
  FAILED_ATTEMPT: 'FAILED_DELIVERY',
  RTO_INITIATED: 'FAILED_DELIVERY',
  RETURNED: 'RETURNED',
  CANCELLED: 'READY_TO_SHIP',
  UNKNOWN: null,
};

export function resolveOrderStatusFromShipment(status: ShipmentStatus): OrderStatus | null {
  return SHIPMENT_TO_ORDER_STATUS[status] ?? null;
}

export function computeSettlementNetPayoutMinor(
  codCollectedMinor: number,
  courierFeeMinor: number,
): number {
  if (!Number.isSafeInteger(codCollectedMinor) || codCollectedMinor < 0) {
    throw new Error('codCollectedMinor must be a non-negative safe integer.');
  }
  if (!Number.isSafeInteger(courierFeeMinor) || courierFeeMinor < 0) {
    throw new Error('courierFeeMinor must be a non-negative safe integer.');
  }
  return codCollectedMinor - courierFeeMinor;
}

export const CreateCourierAccountSchema = z
  .object({
    providerCode: CourierProviderCodeSchema,
    accountLabel: z.string().trim().min(2).max(120),
    ownershipType: CourierOwnershipTypeSchema.default('CLIENT_OWNED'),
    credentials: z.record(z.string(), z.string().trim()).default({}),
    isDefault: z.boolean().optional().default(false),
    pickupStore: z
      .object({
        externalStoreId: z.string().trim().min(1).max(120),
        storeName: z.string().trim().min(2).max(180),
        address: z.string().trim().min(3).max(500),
      })
      .optional(),
  })
  .strict();
export type CreateCourierAccountDto = z.infer<typeof CreateCourierAccountSchema>;

export const UpdateCourierAccountSchema = z
  .object({
    accountLabel: z.string().trim().min(2).max(120).optional(),
    ownershipType: CourierOwnershipTypeSchema.optional(),
    credentials: z.record(z.string(), z.string().trim()).optional(),
    status: ConnectionStatusSchema.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();
export type UpdateCourierAccountDto = z.infer<typeof UpdateCourierAccountSchema>;

export const CreatePickupStoreSchema = z
  .object({
    externalStoreId: z.string().trim().min(1).max(120),
    storeName: z.string().trim().min(2).max(180),
    address: z.string().trim().min(3).max(500),
    isDefault: z.boolean().optional().default(false),
  })
  .strict();
export type CreatePickupStoreDto = z.infer<typeof CreatePickupStoreSchema>;

export const CourierAreasQuerySchema = z
  .object({
    search: z.string().trim().max(120).optional(),
  })
  .strict();
export type CourierAreasQueryDto = z.infer<typeof CourierAreasQuerySchema>;

export const ShipmentsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: ShipmentStatusSchema.optional(),
  boardTab: z.enum(['ACTIVE', 'FAILED_RTO', 'UNKNOWN']).optional(),
  providerCode: CourierProviderCodeSchema.optional(),
  reconciliationRequired: z.coerce.boolean().optional(),
  orderId: z.string().uuid().optional(),
}).strict();
export type ShipmentsQueryDto = z.infer<typeof ShipmentsQuerySchema>;

export const CreateShipmentSchema = z
  .object({
    orderId: z.string().uuid(),
    courierAccountId: z.string().uuid(),
    pickupStoreId: z.string().uuid().optional(),
    codAmountMinor: z.number().int().min(0).max(10_000_000_00).optional(),
    parcelWeightGrams: z.number().int().min(50).max(100_000).optional().default(500),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreateShipmentDto = z.infer<typeof CreateShipmentSchema>;

export const BulkBookShipmentsSchema = z
  .object({
    orderIds: z.array(z.string().uuid()).min(1).max(50),
    courierAccountId: z.string().uuid(),
    pickupStoreId: z.string().uuid().optional(),
    dryRun: z.boolean().optional().default(false),
  })
  .strict();
export type BulkBookShipmentsDto = z.infer<typeof BulkBookShipmentsSchema>;

export const CancelShipmentSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type CancelShipmentDto = z.infer<typeof CancelShipmentSchema>;

export const ShipmentTrackingQuerySchema = z
  .object({
    refresh: z.coerce.boolean().optional().default(false),
    manualStatus: ShipmentStatusSchema.optional(),
    manualDescription: z.string().trim().max(300).optional(),
  })
  .strict();
export type ShipmentTrackingQueryDto = z.infer<typeof ShipmentTrackingQuerySchema>;

export const RecordShipmentManualEventSchema = z
  .object({
    status: ShipmentStatusSchema,
    description: z.string().trim().min(2).max(500).optional(),
    rawStatus: z.string().trim().max(120).optional(),
  })
  .strict();
export type RecordShipmentManualEventDto = z.infer<typeof RecordShipmentManualEventSchema>;

export const CourierSettlementsQuerySchema = OffsetPaginationQuerySchema.extend({
  providerId: z.string().uuid().optional(),
  shipmentId: z.string().uuid().optional(),
}).strict();
export type CourierSettlementsQueryDto = z.infer<typeof CourierSettlementsQuerySchema>;

export const RecordSettlementSchema = z
  .object({
    courierProviderId: z.string().uuid(),
    shipmentId: z.string().uuid().optional(),
    settlementReference: z.string().trim().min(3).max(160),
    codCollectedMinor: z.number().int().min(0).max(100_000_000_00),
    courierFeeMinor: z.number().int().min(0).max(10_000_000_00),
    settledAt: z.string().datetime(),
  })
  .strict();
export type RecordSettlementDto = z.infer<typeof RecordSettlementSchema>;

export interface CourierProviderDto {
  id: string;
  code: CourierProviderCode;
  name: string;
  supportsApiBooking: boolean;
  supportsWebhooks: boolean;
  isActive: boolean;
  featureEnabled: boolean;
}

export interface CourierPickupStoreDto {
  id: string;
  courierAccountId: string;
  externalStoreId: string;
  storeName: string;
  address: string;
  isDefault: boolean;
  createdAt: string;
}

export interface CourierAccountDto {
  id: string;
  tenantId: string;
  providerId: string;
  providerCode: CourierProviderCode;
  providerName: string;
  accountLabel: string;
  ownershipType: CourierOwnershipType;
  hasCredentials: boolean;
  credentialHints: Record<string, string>;
  status: ConnectionStatus;
  isDefault: boolean;
  pickupStores: CourierPickupStoreDto[];
  createdAt: string;
  updatedAt: string;
}

export interface CourierAreaDto {
  code: string;
  name: string;
  district: string;
  zoneId?: string | number | null;
  areaId?: string | number | null;
}

export interface ShipmentEventDto {
  id: string;
  shipmentId: string;
  rawStatus: string;
  normalizedStatus: ShipmentStatus;
  description: string | null;
  occurredAt: string;
  source: ShipmentEventSource;
  createdAt: string;
}

export interface ShipmentDto {
  id: string;
  tenantId: string;
  orderId: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  customerName: string;
  recipientPhone: string | null;
  recipientDistrict: string;
  recipientArea: string;
  courierProviderId: string;
  providerCode: CourierProviderCode;
  providerName: string;
  courierAccountId: string | null;
  accountLabel: string | null;
  externalShipmentId: string | null;
  trackingNumber: string | null;
  idempotencyKey: string;
  status: ShipmentStatus;
  codAmountMinor: number;
  deliveryFeeMinor: number | null;
  reconciliationRequired: boolean;
  lastSyncedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentTrackingDto {
  shipment: ShipmentDto;
  events: ShipmentEventDto[];
}

export interface BulkPreflightRejectedItemDto {
  orderId: string;
  orderNumber: string | null;
  reason: string;
}

export interface BulkPreflightResultDto {
  batchId: string;
  dryRun: boolean;
  acceptedOrderIds: string[];
  rejected: BulkPreflightRejectedItemDto[];
  enqueuedCount: number;
}

export interface CourierSettlementDto {
  id: string;
  tenantId: string;
  courierProviderId: string;
  providerCode: CourierProviderCode;
  providerName: string;
  shipmentId: string | null;
  orderNumber: string | null;
  trackingNumber: string | null;
  settlementReference: string;
  codCollectedMinor: number;
  courierFeeMinor: number;
  netPayoutMinor: number;
  settledAt: string;
  reconciledBy: string | null;
  reconciledByName: string | null;
  createdAt: string;
}

export interface OrderShipmentSummaryDto {
  id: string;
  providerCode: CourierProviderCode;
  providerName: string;
  trackingNumber: string | null;
  externalShipmentId: string | null;
  status: ShipmentStatus;
  reconciliationRequired: boolean;
  codAmountMinor: number;
  createdAt: string;
}
