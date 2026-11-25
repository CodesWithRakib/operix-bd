import { z } from 'zod';

export const RoleCodeSchema = z.enum([
  'PLATFORM_OWNER',
  'PLATFORM_ADMIN',
  'OPERATIONS_MANAGER',
  'TEAM_LEAD',
  'OPERATIONS_EXECUTIVE',
  'QA_REVIEWER',
  'FINANCE_MANAGER',
  'SALES_AGENT',
  'SUPPORT_AGENT',
  'CLIENT_OWNER',
  'CLIENT_MANAGER',
  'CLIENT_STAFF',
  'CLIENT_FINANCE_VIEWER',
]);
export type RoleCode = z.infer<typeof RoleCodeSchema>;

export const SystemIdentitySchema = z.enum(['SYSTEM_WORKER', 'INTEGRATION_SERVICE']);
export type SystemIdentity = z.infer<typeof SystemIdentitySchema>;

export const TenantStatusSchema = z.enum(['PENDING_SETUP', 'ACTIVE', 'GRACE', 'SUSPENDED', 'OFFBOARDED']);
export const ChannelTypeSchema = z.enum(['MESSENGER', 'INSTAGRAM', 'WEBSITE_CHAT', 'WHATSAPP']);
export const ConnectionStatusSchema = z.enum([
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
export const ConversationStatusSchema = z.enum(['OPEN', 'PENDING', 'RESOLVED', 'ARCHIVED', 'SPAM']);
export const DeliveryStatusSchema = z.enum(['QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN']);
export const OrderStatusSchema = z.enum([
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
export const VerificationOutcomeSchema = z.enum([
  'CONFIRMED',
  'NO_ANSWER',
  'BUSY',
  'WRONG_NUMBER',
  'CANCEL_REQUESTED',
  'CALLBACK_REQUESTED',
]);
export const ShipmentStatusSchema = z.enum([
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
export const PriorityLevelSchema = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
