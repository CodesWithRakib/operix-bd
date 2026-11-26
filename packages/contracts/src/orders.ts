import { z } from 'zod';
import type { CsvRowErrorDto } from './catalog.js';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  OrderStatusSchema,
  PaymentMethodSchema,
  type ChannelType,
  type OrderStatus,
  type PaymentMethod,
} from './enums.js';
import { CurrencyCodeSchema, MinorUnitSchema } from './money.js';
import { BdPhoneSchema } from './phone.js';
import type { OrderShipmentSummaryDto } from './courier.js';
import type { OrderReturnSummaryDto } from './returns.js';
import type { OrderVerificationSummaryDto } from './verification.js';

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  DRAFT: ['PENDING_VERIFICATION', 'CONFIRMED', 'CANCELLED'],
  PENDING_VERIFICATION: ['CONFIRMED', 'ON_HOLD', 'CANCELLED'],
  CONFIRMED: ['READY_TO_SHIP', 'ON_HOLD', 'CANCELLED'],
  ON_HOLD: ['PENDING_VERIFICATION', 'CONFIRMED', 'READY_TO_SHIP', 'CANCELLED'],
  READY_TO_SHIP: ['COURIER_BOOKED', 'ON_HOLD', 'CANCELLED'],
  COURIER_BOOKED: ['READY_TO_SHIP', 'IN_TRANSIT', 'ON_HOLD', 'CANCELLED'],
  IN_TRANSIT: ['DELIVERED', 'FAILED_DELIVERY', 'RETURNED'],
  FAILED_DELIVERY: ['IN_TRANSIT', 'RETURN_REQUESTED', 'RETURNED'],
  DELIVERED: ['RETURN_REQUESTED'],
  RETURN_REQUESTED: ['RETURNED', 'DELIVERED'],
  RETURNED: [],
  CANCELLED: [],
};

export function getAllowedOrderTransitions(fromStatus: OrderStatus): readonly OrderStatus[] {
  return ORDER_STATUS_TRANSITIONS[fromStatus] ?? [];
}

export function isValidOrderTransition(fromStatus: OrderStatus, toStatus: OrderStatus): boolean {
  if (fromStatus === toStatus) {
    return false;
  }
  return getAllowedOrderTransitions(fromStatus).includes(toStatus);
}

export interface OrderPricingLineInput {
  productVariantId: string;
  unitPriceMinor: number;
  quantity: number;
}

export interface OrderPricingResult {
  lineTotals: Array<{
    productVariantId: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  codCollectibleMinor: number;
}

export function calculateOrderPricing(input: {
  items: OrderPricingLineInput[];
  discountMinor: number;
  deliveryFeeMinor: number;
  paymentMethod: PaymentMethod;
}): OrderPricingResult {
  if (input.items.length === 0) {
    throw new Error('Order must contain at least one item.');
  }
  if (!Number.isInteger(input.discountMinor) || input.discountMinor < 0) {
    throw new Error('discountMinor must be a non-negative integer.');
  }
  if (!Number.isInteger(input.deliveryFeeMinor) || input.deliveryFeeMinor < 0) {
    throw new Error('deliveryFeeMinor must be a non-negative integer.');
  }

  let subtotalMinor = 0;
  const lineTotals = input.items.map((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Item quantity must be a positive integer.');
    }
    if (!Number.isInteger(item.unitPriceMinor) || item.unitPriceMinor < 0) {
      throw new Error('unitPriceMinor must be a non-negative integer.');
    }
    const lineTotalMinor = item.unitPriceMinor * item.quantity;
    if (!Number.isSafeInteger(lineTotalMinor)) {
      throw new Error('Order line total exceeds safe integer bounds.');
    }
    subtotalMinor += lineTotalMinor;
    return {
      productVariantId: item.productVariantId,
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
      lineTotalMinor,
    };
  });

  if (input.discountMinor > subtotalMinor) {
    throw new Error('discountMinor cannot exceed subtotalMinor.');
  }

  const totalMinor = subtotalMinor - input.discountMinor + input.deliveryFeeMinor;
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) {
    throw new Error('Computed totalMinor is invalid.');
  }

  const codCollectibleMinor = input.paymentMethod === 'COD' ? totalMinor : 0;

  return {
    lineTotals,
    subtotalMinor,
    discountMinor: input.discountMinor,
    deliveryFeeMinor: input.deliveryFeeMinor,
    totalMinor,
    codCollectibleMinor,
  };
}

export const ShippingAddressSchema = z
  .object({
    recipientName: z.string().trim().min(1).max(180),
    phone: BdPhoneSchema,
    district: z.string().trim().min(1).max(100),
    area: z.string().trim().min(1).max(120),
    addressLine: z.string().trim().min(3).max(500),
  })
  .strict();
export type ShippingAddressDto = z.infer<typeof ShippingAddressSchema>;

export const OrderItemInputSchema = z
  .object({
    productVariantId: z.string().uuid(),
    quantity: z.number().int().min(1).max(1000),
  })
  .strict();
export type OrderItemInputDto = z.infer<typeof OrderItemInputSchema>;

export const CreateOrderSchema = z
  .object({
    customerId: z.string().uuid(),
    sourceConversationId: z.string().uuid().nullable().optional(),
    paymentMethod: PaymentMethodSchema.default('COD'),
    items: z.array(OrderItemInputSchema).min(1).max(100),
    shippingAddress: ShippingAddressSchema,
    discountMinor: MinorUnitSchema.default(0),
    deliveryFeeMinor: MinorUnitSchema.default(0),
    notes: z.string().trim().max(1500).nullable().optional(),
    isDraft: z.boolean().optional(),
    confirmDuplicate: z.boolean().optional(),
  })
  .strict();
export type CreateOrderDto = z.infer<typeof CreateOrderSchema>;

export const UpdateOrderSchema = z
  .object({
    shippingAddress: ShippingAddressSchema.optional(),
    discountMinor: MinorUnitSchema.optional(),
    deliveryFeeMinor: MinorUnitSchema.optional(),
    notes: z.string().trim().max(1500).nullable().optional(),
  })
  .strict();
export type UpdateOrderDto = z.infer<typeof UpdateOrderSchema>;

export const TransitionOrderStatusSchema = z
  .object({
    toStatus: OrderStatusSchema,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type TransitionOrderStatusDto = z.infer<typeof TransitionOrderStatusSchema>;

export const CancelOrderRequestSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type CancelOrderRequestDto = z.infer<typeof CancelOrderRequestSchema>;

export const ApproveCancelOrderSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type ApproveCancelOrderDto = z.infer<typeof ApproveCancelOrderSchema>;

export const AddOrderNoteSchema = z
  .object({
    body: z.string().trim().min(1).max(2000),
    isClientVisible: z.boolean().default(false),
  })
  .strict();
export type AddOrderNoteDto = z.infer<typeof AddOrderNoteSchema>;

export const OrdersQuerySchema = OffsetPaginationQuerySchema.extend({
  status: OrderStatusSchema.optional(),
  paymentMethod: PaymentMethodSchema.optional(),
  customerId: z.string().uuid().optional(),
  sourceConversationId: z.string().uuid().optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
});
export type OrdersQueryDto = z.infer<typeof OrdersQuerySchema>;

export interface OrderShippingAddressViewDto {
  recipientName: string;
  phoneMasked: string;
  phone: string | null;
  district: string;
  area: string;
  addressLine: string | null;
}

export interface OrderItemSnapshotDto {
  id: string;
  productId: string | null;
  variantId: string | null;
  productNameSnapshot: string;
  variantNameSnapshot: string;
  skuSnapshot: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
}

export interface OrderStatusHistoryDto {
  id: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  changedBy: string;
  changedByName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface OrderNoteDto {
  id: string;
  orderId: string;
  authorUserId: string;
  authorUserName: string | null;
  isClientVisible: boolean;
  body: string;
  createdAt: string;
}

export interface OrderSummaryDto {
  id: string;
  tenantId: string;
  orderNumber: string;
  customerId: string;
  customerDisplayName: string;
  customerPhoneMasked: string | null;
  sourceConversationId: string | null;
  sourceChannel: ChannelType | null;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  codCollectibleMinor: number;
  currency: z.infer<typeof CurrencyCodeSchema>;
  assignedUserId: string | null;
  pendingApprovalId: string | null;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrderDetailDto extends OrderSummaryDto {
  shippingAddressSnapshot: OrderShippingAddressViewDto;
  notes: string | null;
  cancelReason: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  allowedTransitions: readonly OrderStatus[];
  items: OrderItemSnapshotDto[];
  statusHistory: OrderStatusHistoryDto[];
  orderNotes: OrderNoteDto[];
  duplicateWarning: string | null;
  verification?: OrderVerificationSummaryDto | null;
  shipments?: OrderShipmentSummaryDto[];
  returns?: OrderReturnSummaryDto[];
}

export interface CancelOrderResponseDto {
  order: OrderDetailDto;
  approvalRequired: boolean;
  approvalId: string | null;
}

export interface OrderCsvImportResultDto {
  createdCount: number;
  failedCount: number;
  errorReportUrl: string | null;
  errors: CsvRowErrorDto[];
}
