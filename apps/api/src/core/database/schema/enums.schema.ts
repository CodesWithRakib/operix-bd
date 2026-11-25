import { pgEnum } from 'drizzle-orm/pg-core';

export const userStatusEnum = pgEnum('user_status', ['INVITED', 'ACTIVE', 'SUSPENDED', 'TERMINATED']);
export const tenantStatusEnum = pgEnum('tenant_status', [
  'PENDING_SETUP',
  'ACTIVE',
  'GRACE',
  'SUSPENDED',
  'OFFBOARDED',
]);
export const membershipStatusEnum = pgEnum('membership_status', [
  'INVITED',
  'ACTIVE',
  'SUSPENDED',
  'REMOVED',
]);
export const scopeTypeEnum = pgEnum('scope_type', ['GLOBAL', 'TENANT', 'TEAM', 'ASSIGNED', 'OWN']);
export const leadStageEnum = pgEnum('lead_stage', [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'DEMO',
  'PROPOSAL',
  'NEGOTIATION',
  'WON',
  'LOST',
]);
export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'DRAFT',
  'PENDING_PAYMENT',
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'GRACE',
  'SUSPENDED',
  'CANCELLED',
  'EXPIRED',
]);
export const channelTypeEnum = pgEnum('channel_type', [
  'MESSENGER',
  'INSTAGRAM',
  'WEBSITE_CHAT',
  'WHATSAPP',
]);
export const connectionStatusEnum = pgEnum('connection_status', [
  'NOT_CONFIGURED',
  'PENDING',
  'PENDING_APPROVAL',
  'ACTIVE',
  'DEGRADED',
  'EXPIRED',
  'REVOKED',
  'ERROR',
  'DISCONNECTED',
]);
export const conversationStatusEnum = pgEnum('conversation_status', [
  'OPEN',
  'PENDING',
  'RESOLVED',
  'ARCHIVED',
  'SPAM',
]);
export const priorityLevelEnum = pgEnum('priority_level', ['LOW', 'NORMAL', 'HIGH', 'URGENT']);
export const messageDirectionEnum = pgEnum('message_direction', ['INBOUND', 'OUTBOUND']);
export const messageSenderTypeEnum = pgEnum('message_sender_type', [
  'CUSTOMER',
  'AGENT',
  'SYSTEM',
  'AI_DRAFT',
]);
export const messageTypeEnum = pgEnum('message_type', [
  'TEXT',
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'FILE',
  'TEMPLATE',
  'ORDER_SUMMARY',
]);
export const deliveryStatusEnum = pgEnum('delivery_status', [
  'QUEUED',
  'SENDING',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'UNKNOWN',
]);
export const paymentMethodEnum = pgEnum('payment_method', [
  'COD',
  'PREPAID_MFS',
  'PREPAID_BANK',
  'PREPAID_CARD',
]);
export const orderStatusEnum = pgEnum('order_status', [
  'DRAFT',
  'PENDING_VERIFICATION',
  'CONFIRMED',
  'READY_TO_SHIP',
  'COURIER_BOOKED',
  'IN_TRANSIT',
  'DELIVERED',
  'FAILED_DELIVERY',
  'RETURN_REQUESTED',
  'RETURNED',
  'CANCELLED',
  'ON_HOLD',
]);
export const verificationOutcomeEnum = pgEnum('verification_outcome', [
  'CONFIRMED',
  'NO_ANSWER',
  'BUSY',
  'WRONG_NUMBER',
  'CANCEL_REQUESTED',
  'CALLBACK_REQUESTED',
]);
export const shipmentStatusEnum = pgEnum('shipment_status', [
  'PENDING_BOOKING',
  'BOOKED',
  'PICKED_UP',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED_ATTEMPT',
  'RTO_INITIATED',
  'RETURNED',
  'CANCELLED',
  'UNKNOWN',
]);
export const returnStatusEnum = pgEnum('return_status', [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'PICKUP_BOOKED',
  'RECEIVED',
  'INSPECTED',
  'REFUNDED',
  'EXCHANGED',
  'CANCELLED',
]);
export const refundStatusEnum = pgEnum('refund_status', [
  'PENDING_APPROVAL',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'REJECTED',
  'UNKNOWN',
]);
export const invoiceStatusEnum = pgEnum('invoice_status', [
  'DRAFT',
  'ISSUED',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'VOIDED',
]);
export const paymentStatusEnum = pgEnum('payment_status', [
  'PENDING',
  'VALIDATED',
  'FAILED',
  'CANCELLED',
  'REFUNDED',
  'UNKNOWN',
]);
export const ticketStatusEnum = pgEnum('ticket_status', [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_CLIENT',
  'ESCALATED',
  'RESOLVED',
  'CLOSED',
]);
export const approvalStatusEnum = pgEnum('approval_status', [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
]);
