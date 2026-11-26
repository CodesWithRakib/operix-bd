import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  type ApprovalStatus,
  type OrderStatus,
  type PaymentMethod,
  ReceivedConditionSchema,
  type ReceivedCondition,
  RefundMethodSchema,
  type RefundMethod,
  type RefundStatus,
  ReturnRequestTypeSchema,
  type ReturnRequestType,
  ReturnStatusSchema,
  type ReturnStatus,
} from './enums.js';
import { ShippingAddressSchema } from './orders.js';

export function computeRemainingReturnableQuantity(
  orderedQty: number,
  alreadyReturnedQty: number,
): number {
  if (!Number.isInteger(orderedQty) || orderedQty < 0) {
    throw new Error('orderedQty must be a non-negative integer.');
  }
  if (!Number.isInteger(alreadyReturnedQty) || alreadyReturnedQty < 0) {
    throw new Error('alreadyReturnedQty must be a non-negative integer.');
  }
  return Math.max(0, orderedQty - alreadyReturnedQty);
}

/**
 * Computes the server-authoritative maximum eligible refund amount in minor units (poysha).
 * COD orders that were never delivered (e.g. failed delivery / unpaid RTO) yield 0
 * because cash was never collected from the buyer.
 */
export function computeEligibleRefundMinor(input: {
  orderStatus: OrderStatus;
  paymentMethod: PaymentMethod;
  codCollectedOrDelivered: boolean;
  items: Array<{
    lineTotalMinor: number;
    orderedQty: number;
    returnQty: number;
  }>;
  includeDeliveryFee?: boolean;
  deliveryFeeMinor?: number;
}): number {
  if (input.paymentMethod === 'COD' && !input.codCollectedOrDelivered) {
    return 0;
  }
  if (input.orderStatus === 'CANCELLED') {
    return input.paymentMethod === 'COD' ? 0 : Math.max(0, input.items.reduce((a, b) => a + b.lineTotalMinor, 0));
  }

  let itemsEligible = 0;
  for (const item of input.items) {
    if (item.orderedQty <= 0 || item.returnQty <= 0) {
      continue;
    }
    const clampedQty = Math.min(item.returnQty, item.orderedQty);
    const prorated = Math.round((item.lineTotalMinor * clampedQty) / item.orderedQty);
    itemsEligible += prorated;
  }

  const deliveryExtra =
    input.includeDeliveryFee && input.deliveryFeeMinor && input.deliveryFeeMinor > 0
      ? input.deliveryFeeMinor
      : 0;

  return itemsEligible + deliveryExtra;
}

export const ReturnReasonCodeSchema = z.enum([
  'DAMAGED_ON_ARRIVAL',
  'WRONG_ITEM_SENT',
  'SIZE_FIT_MISMATCH',
  'QUALITY_ISSUE',
  'CUSTOMER_CHANGED_MIND',
  'RTO_UNPAID',
  'OTHER',
]);
export type ReturnReasonCode = z.infer<typeof ReturnReasonCodeSchema>;

export const PresignReturnEvidenceSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
    sizeBytes: z.number().int().min(1).max(15 * 1024 * 1024),
  })
  .strict();
export type PresignReturnEvidenceDto = z.infer<typeof PresignReturnEvidenceSchema>;

export const CreateReturnItemInputSchema = z
  .object({
    orderItemId: z.string().uuid(),
    quantityRequested: z.number().int().min(1).max(1000),
  })
  .strict();

export const CreateReturnEvidenceInputSchema = z
  .object({
    objectKey: z.string().trim().min(5).max(500),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  })
  .strict();

export const CreateReturnSchema = z
  .object({
    orderId: z.string().uuid(),
    requestType: ReturnRequestTypeSchema,
    reasonCode: ReturnReasonCodeSchema,
    reasonDetails: z.string().trim().max(1500).optional(),
    items: z.array(CreateReturnItemInputSchema).min(1).max(50),
    evidences: z.array(CreateReturnEvidenceInputSchema).max(10).optional().default([]),
  })
  .strict();
export type CreateReturnDto = z.infer<typeof CreateReturnSchema>;

export const DecideReturnSchema = z
  .object({
    comments: z.string().trim().max(1000).optional(),
  })
  .strict();
export type DecideReturnDto = z.infer<typeof DecideReturnSchema>;

export const ReceiveReturnItemInputSchema = z
  .object({
    returnItemId: z.string().uuid(),
    quantityReceived: z.number().int().min(0).max(1000),
    restockApproved: z.boolean(),
  })
  .strict();

export const ReceiveReturnSchema = z
  .object({
    receivedCondition: ReceivedConditionSchema,
    items: z.array(ReceiveReturnItemInputSchema).min(1).max(50),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();
export type ReceiveReturnDto = z.infer<typeof ReceiveReturnSchema>;

export const CreateRefundSchema = z
  .object({
    method: RefundMethodSchema,
    overrideAmountMinor: z.number().int().min(0).max(100_000_000_00).optional(),
    overrideReason: z.string().trim().max(500).optional(),
    includeDeliveryFee: z.boolean().optional().default(false),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreateRefundDto = z.infer<typeof CreateRefundSchema>;

export const ApproveRefundSchema = z
  .object({
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
export type ApproveRefundDto = z.infer<typeof ApproveRefundSchema>;

export const ExecuteRefundSchema = z
  .object({
    providerReference: z.string().trim().max(255).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
export type ExecuteRefundDto = z.infer<typeof ExecuteRefundSchema>;

export const CreateExchangeOrderSchema = z
  .object({
    replacementItems: z
      .array(
        z
          .object({
            productVariantId: z.string().uuid(),
            quantity: z.number().int().min(1).max(1000),
          })
          .strict(),
      )
      .min(1)
      .max(25),
    shippingAddress: ShippingAddressSchema.optional(),
    deliveryFeeMinor: z.number().int().min(0).max(100_000_00).optional().default(0),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreateExchangeOrderDto = z.infer<typeof CreateExchangeOrderSchema>;

export const ReturnsQuerySchema = OffsetPaginationQuerySchema.extend({
  status: ReturnStatusSchema.optional(),
  requestType: ReturnRequestTypeSchema.optional(),
  orderId: z.string().uuid().optional(),
}).strict();
export type ReturnsQueryDto = z.infer<typeof ReturnsQuerySchema>;

export interface ReturnItemDto {
  id: string;
  returnRequestId: string;
  orderItemId: string;
  productNameSnapshot: string;
  variantNameSnapshot: string;
  skuSnapshot: string;
  unitPriceMinor: number;
  orderedQuantity: number;
  lineTotalMinor: number;
  quantityRequested: number;
  quantityReceived: number | null;
  restockApproved: boolean;
}

export interface ReturnEvidenceDto {
  id: string;
  returnRequestId: string;
  objectKey: string;
  mimeType: string;
  signedUrl: string;
  uploadedBy: string;
  uploadedByName: string | null;
  createdAt: string;
}

export interface ReturnApprovalDto {
  id: string;
  returnRequestId: string;
  decision: 'APPROVED' | 'REJECTED';
  decidedBy: string;
  decidedByName: string | null;
  comments: string | null;
  decidedAt: string;
}

export interface RefundDto {
  id: string;
  tenantId: string;
  returnRequestId: string;
  orderId: string;
  eligibleAmountMinor: number;
  approvedAmountMinor: number;
  overrideUsed: boolean;
  method: RefundMethod;
  status: RefundStatus;
  providerReference: string | null;
  requestedBy: string;
  requestedByName: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  executedBy: string | null;
  executedByName: string | null;
  executedAt: string | null;
  clientApprovalId: string | null;
  clientApprovalStatus: ApprovalStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExchangeOrderDto {
  id: string;
  returnRequestId: string;
  replacementOrderId: string;
  replacementOrderNumber: string;
  replacementOrderStatus: OrderStatus;
  priceDifferenceMinor: number;
  createdAt: string;
}

export interface ReturnSummaryDto {
  id: string;
  tenantId: string;
  orderId: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  customerName: string;
  returnNumber: string;
  requestType: ReturnRequestType;
  reasonCode: string;
  status: ReturnStatus;
  receivedCondition: ReceivedCondition | null;
  totalRequestedQty: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReturnDetailDto extends ReturnSummaryDto {
  reasonDetails: string | null;
  pickupShipmentId: string | null;
  receivedAt: string | null;
  createdBy: string;
  createdByName: string | null;
  paymentMethod: PaymentMethod;
  orderTotalMinor: number;
  deliveryFeeMinor: number;
  eligibleRefundMinor: number;
  pendingClientApprovalId: string | null;
  pendingClientApprovalStatus: ApprovalStatus | null;
  items: ReturnItemDto[];
  evidences: ReturnEvidenceDto[];
  approvals: ReturnApprovalDto[];
  refunds: RefundDto[];
  exchangeOrders: ExchangeOrderDto[];
}

export interface OrderReturnSummaryDto {
  id: string;
  returnNumber: string;
  requestType: ReturnRequestType;
  status: ReturnStatus;
  reasonCode: string;
  createdAt: string;
}
