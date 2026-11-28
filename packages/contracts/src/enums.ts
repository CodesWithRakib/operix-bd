import { z } from 'zod';

export const PLATFORM_ROLE_CODES = [
  'PLATFORM_OWNER',
  'PLATFORM_ADMIN',
  'OPERATIONS_MANAGER',
  'TEAM_LEAD',
  'OPERATIONS_EXECUTIVE',
  'QA_REVIEWER',
  'FINANCE_MANAGER',
  'SALES_AGENT',
  'SUPPORT_AGENT',
] as const;

export const CLIENT_ROLE_CODES = [
  'CLIENT_OWNER',
  'CLIENT_MANAGER',
  'CLIENT_STAFF',
  'CLIENT_FINANCE_VIEWER',
] as const;

export const RoleCodeSchema = z.enum([...PLATFORM_ROLE_CODES, ...CLIENT_ROLE_CODES]);
export type RoleCode = z.infer<typeof RoleCodeSchema>;

export const ClientRoleCodeSchema = z.enum(CLIENT_ROLE_CODES);
export type ClientRoleCode = z.infer<typeof ClientRoleCodeSchema>;

export const PlatformRoleCodeSchema = z.enum(PLATFORM_ROLE_CODES);
export type PlatformRoleCode = z.infer<typeof PlatformRoleCodeSchema>;

export const SystemIdentitySchema = z.enum(['SYSTEM_WORKER', 'INTEGRATION_SERVICE']);
export type SystemIdentity = z.infer<typeof SystemIdentitySchema>;

export const UserStatusSchema = z.enum(['INVITED', 'ACTIVE', 'SUSPENDED', 'TERMINATED']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const RoleCategorySchema = z.enum(['PLATFORM', 'CLIENT']);
export type RoleCategory = z.infer<typeof RoleCategorySchema>;

export const ScopeTypeSchema = z.enum(['GLOBAL', 'TENANT', 'TEAM', 'ASSIGNED', 'OWN']);
export type ScopeType = z.infer<typeof ScopeTypeSchema>;

export const InvitationTypeSchema = z.enum(['STAFF', 'CLIENT_MEMBER']);
export type InvitationType = z.infer<typeof InvitationTypeSchema>;

export const TenantStatusSchema = z.enum(['PENDING_SETUP', 'ACTIVE', 'GRACE', 'SUSPENDED', 'OFFBOARDED']);
export type TenantStatus = z.infer<typeof TenantStatusSchema>;

export const MembershipStatusSchema = z.enum(['INVITED', 'ACTIVE', 'SUSPENDED', 'REMOVED']);
export type MembershipStatus = z.infer<typeof MembershipStatusSchema>;

export const LeadStageSchema = z.enum([
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'DEMO',
  'PROPOSAL',
  'NEGOTIATION',
  'WON',
  'LOST',
]);
export type LeadStage = z.infer<typeof LeadStageSchema>;

export const LeadActivityTypeSchema = z.enum(['CALL', 'MEETING', 'DEMO', 'NOTE', 'FOLLOW_UP']);
export type LeadActivityType = z.infer<typeof LeadActivityTypeSchema>;

export const ProposalStatusSchema = z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED']);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const ContractStatusSchema = z.enum(['DRAFT', 'SIGNED', 'SUPERSEDED', 'TERMINATED']);
export type ContractStatus = z.infer<typeof ContractStatusSchema>;

export const OnboardingChecklistStatusSchema = z.enum([
  'IN_PROGRESS',
  'READY_FOR_GO_LIVE',
  'COMPLETED',
]);
export type OnboardingChecklistStatus = z.infer<typeof OnboardingChecklistStatusSchema>;

export const SubscriptionStatusSchema = z.enum([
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
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;

export const BillingCycleSchema = z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY']);
export type BillingCycle = z.infer<typeof BillingCycleSchema>;

export const UsageMetricKeySchema = z.enum(['ORDERS', 'CONVERSATIONS', 'COD_CALLS']);
export type UsageMetricKey = z.infer<typeof UsageMetricKeySchema>;

export const CampaignStatusSchema = z.enum(['PLANNED', 'ACTIVE', 'PAUSED', 'COMPLETED']);
export type CampaignStatus = z.infer<typeof CampaignStatusSchema>;

export const ReferralRewardStatusSchema = z.enum(['PENDING', 'ELIGIBLE', 'PAID', 'VOID']);
export type ReferralRewardStatus = z.infer<typeof ReferralRewardStatusSchema>;

export const ApprovalStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ChannelTypeSchema = z.enum(['MESSENGER', 'INSTAGRAM', 'WEBSITE_CHAT', 'WHATSAPP']);
export type ChannelType = z.infer<typeof ChannelTypeSchema>;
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
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;
export const ConversationStatusSchema = z.enum(['OPEN', 'PENDING', 'RESOLVED', 'ARCHIVED', 'SPAM']);
export type ConversationStatus = z.infer<typeof ConversationStatusSchema>;
export const DeliveryStatusSchema = z.enum(['QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNKNOWN']);
export type DeliveryStatus = z.infer<typeof DeliveryStatusSchema>;
export const MessageDirectionSchema = z.enum(['INBOUND', 'OUTBOUND']);
export type MessageDirection = z.infer<typeof MessageDirectionSchema>;
export const MessageSenderTypeSchema = z.enum(['CUSTOMER', 'AGENT', 'SYSTEM', 'AI_DRAFT']);
export type MessageSenderType = z.infer<typeof MessageSenderTypeSchema>;
export const MessageTypeSchema = z.enum(['TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'FILE', 'TEMPLATE', 'ORDER_SUMMARY']);
export type MessageType = z.infer<typeof MessageTypeSchema>;
export const PriorityLevelSchema = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
export type PriorityLevel = z.infer<typeof PriorityLevelSchema>;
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
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export const PaymentMethodSchema = z.enum([
  'COD',
  'PREPAID_MFS',
  'PREPAID_BANK',
  'PREPAID_CARD',
]);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;
export const InventoryMovementTypeSchema = z.enum([
  'ORDER_RESERVE',
  'ORDER_RELEASE',
  'RETURN_RESTOCK',
  'MANUAL_ADJUST',
  'CSV_IMPORT',
]);
export type InventoryMovementType = z.infer<typeof InventoryMovementTypeSchema>;
export const VerificationOutcomeSchema = z.enum([
  'CONFIRMED',
  'NO_ANSWER',
  'BUSY',
  'WRONG_NUMBER',
  'CANCEL_REQUESTED',
  'CALLBACK_REQUESTED',
]);
export type VerificationOutcome = z.infer<typeof VerificationOutcomeSchema>;
export const VerificationTaskStatusSchema = z.enum([
  'PENDING',
  'IN_PROGRESS',
  'CALLBACK_SCHEDULED',
  'CONFIRMED',
  'CANCELLED',
  'ESCALATED',
]);
export type VerificationTaskStatus = z.infer<typeof VerificationTaskStatusSchema>;
export const CallbackScheduleStatusSchema = z.enum([
  'PENDING',
  'TRIGGERED',
  'COMPLETED',
  'CANCELLED',
]);
export type CallbackScheduleStatus = z.infer<typeof CallbackScheduleStatusSchema>;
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
export type ShipmentStatus = z.infer<typeof ShipmentStatusSchema>;

export const CourierProviderCodeSchema = z.enum([
  'STEADFAST',
  'PATHAO',
  'REDX',
  'PAPERFLY',
  'MANUAL',
]);
export type CourierProviderCode = z.infer<typeof CourierProviderCodeSchema>;

/**
 * Couriers currently offered for new accounts. Other adapters stay in the codebase so
 * existing records keep working; add a code here to offer that courier again.
 */
export const ENABLED_COURIER_PROVIDER_CODES: readonly CourierProviderCode[] = [
  'STEADFAST',
  'PATHAO',
];

export function isCourierProviderEnabled(code: string): boolean {
  return ENABLED_COURIER_PROVIDER_CODES.some((enabled) => enabled === code);
}

export const CourierOwnershipTypeSchema = z.enum(['CLIENT_OWNED', 'OPERIX_OWNED']);
export type CourierOwnershipType = z.infer<typeof CourierOwnershipTypeSchema>;

export const ShipmentEventSourceSchema = z.enum(['WEBHOOK', 'POLL', 'MANUAL']);
export type ShipmentEventSource = z.infer<typeof ShipmentEventSourceSchema>;

export const ReturnRequestTypeSchema = z.enum(['RETURN_REFUND', 'EXCHANGE']);
export type ReturnRequestType = z.infer<typeof ReturnRequestTypeSchema>;

export const ReturnStatusSchema = z.enum([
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
export type ReturnStatus = z.infer<typeof ReturnStatusSchema>;

export const ReceivedConditionSchema = z.enum(['GOOD', 'DAMAGED', 'WRONG_ITEM']);
export type ReceivedCondition = z.infer<typeof ReceivedConditionSchema>;

export const RefundMethodSchema = z.enum(['BKASH', 'NAGAD', 'BANK', 'STORE_CREDIT']);
export type RefundMethod = z.infer<typeof RefundMethodSchema>;

export const RefundStatusSchema = z.enum([
  'PENDING_APPROVAL',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'REJECTED',
  'UNKNOWN',
]);
export type RefundStatus = z.infer<typeof RefundStatusSchema>;

export const EmploymentStatusSchema = z.enum([
  'ACTIVE',
  'ON_LEAVE',
  'SUSPENDED',
  'TERMINATED',
]);
export type EmploymentStatus = z.infer<typeof EmploymentStatusSchema>;

export const WorkflowVersionStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export type WorkflowVersionStatus = z.infer<typeof WorkflowVersionStatusSchema>;

export const AutomationRunStatusSchema = z.enum([
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'DEAD_LETTERED',
]);
export type AutomationRunStatus = z.infer<typeof AutomationRunStatusSchema>;

export const KnowledgeVisibilitySchema = z.enum(['INTERNAL_ONLY', 'TENANT_SHARED']);
export type KnowledgeVisibility = z.infer<typeof KnowledgeVisibilitySchema>;

export const KnowledgeArticleStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'RETIRED']);
export type KnowledgeArticleStatus = z.infer<typeof KnowledgeArticleStatusSchema>;

export const AiTaskTypeSchema = z.enum([
  'SUGGEST_REPLY',
  'SUMMARY',
  'CLASSIFY',
  'EXTRACT_ORDER',
]);
export type AiTaskType = z.infer<typeof AiTaskTypeSchema>;

export const AiProviderCodeSchema = z.enum(['GEMINI', 'OPENAI', 'LOCAL_MOCK']);
export type AiProviderCode = z.infer<typeof AiProviderCodeSchema>;

export const ShiftStatusSchema = z.enum(['SCHEDULED', 'ACTIVE', 'COMPLETED', 'CANCELLED']);
export type ShiftStatus = z.infer<typeof ShiftStatusSchema>;

export const AttendanceStatusSchema = z.enum(['PRESENT', 'LATE', 'ABSENT', 'ADJUSTED']);
export type AttendanceStatus = z.infer<typeof AttendanceStatusSchema>;

export const LeaveTypeSchema = z.enum([
  'ANNUAL',
  'SICK',
  'CASUAL',
  'EMERGENCY',
  'UNPAID',
  'OTHER',
]);
export type LeaveType = z.infer<typeof LeaveTypeSchema>;

export const LeaveStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);
export type LeaveStatus = z.infer<typeof LeaveStatusSchema>;

export const TaskTypeSchema = z.enum([
  'FOLLOW_UP',
  'COD_ESCALATION',
  'QA_REWORK',
  'COURIER_RECONCILE',
  'SHIFT_HANDOVER',
  'GENERAL',
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export const TaskStatusSchema = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'BLOCKED',
  'COMPLETED',
  'CANCELLED',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const QaReviewTargetSchema = z.enum(['CONVERSATION', 'ORDER', 'COD_CALL']);
export type QaReviewTarget = z.infer<typeof QaReviewTargetSchema>;

export const QaSeveritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export type QaSeverity = z.infer<typeof QaSeveritySchema>;

export const SlaTargetTypeSchema = z.enum([
  'INBOX_FRT',
  'INBOX_RT',
  'COD_VERIFY',
  'SUPPORT_TICKET',
]);
export type SlaTargetType = z.infer<typeof SlaTargetTypeSchema>;

export const SlaEventTypeSchema = z.enum([
  'STARTED',
  'PAUSED',
  'RESUMED',
  'WARNING',
  'BREACHED',
  'MET',
  'OVERRIDDEN',
]);
export type SlaEventType = z.infer<typeof SlaEventTypeSchema>;

export const SlaOverrideActionSchema = z.enum(['PAUSE', 'RESUME', 'OVERRIDE']);
export type SlaOverrideAction = z.infer<typeof SlaOverrideActionSchema>;

export const ReportKeySchema = z.enum([
  'operations',
  'orders',
  'courier',
  'staff',
  'clients',
  'finance',
]);
export type ReportKey = z.infer<typeof ReportKeySchema>;

export const ReportGroupBySchema = z.enum(['day', 'week', 'month']);
export type ReportGroupBy = z.infer<typeof ReportGroupBySchema>;

export const ReportExportFormatSchema = z.enum(['CSV', 'XLSX', 'PDF']);
export type ReportExportFormat = z.infer<typeof ReportExportFormatSchema>;

export const ReportExportStatusSchema = z.enum([
  'QUEUED',
  'PROCESSING',
  'READY',
  'FAILED',
  'EXPIRED',
]);
export type ReportExportStatus = z.infer<typeof ReportExportStatusSchema>;

export const InvoiceStatusSchema = z.enum([
  'DRAFT',
  'ISSUED',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'VOIDED',
]);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const PaymentProviderSchema = z.enum([
  'SSLCOMMERZ',
  'BKASH',
  'NAGAD',
  'MANUAL_MFS',
  'MANUAL_BANK',
]);
export type PaymentProvider = z.infer<typeof PaymentProviderSchema>;

export const PaymentStatusSchema = z.enum([
  'PENDING',
  'VALIDATED',
  'FAILED',
  'CANCELLED',
  'REFUNDED',
  'UNKNOWN',
]);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const FinancialAdjustmentTypeSchema = z.enum(['CREDIT_NOTE', 'DEBIT_NOTE', 'WAIVER']);
export type FinancialAdjustmentType = z.infer<typeof FinancialAdjustmentTypeSchema>;

export const ExpenseStatusSchema = z.enum(['DRAFT', 'SUBMITTED', 'APPROVED', 'PAID', 'REJECTED']);
export type ExpenseStatus = z.infer<typeof ExpenseStatusSchema>;

export const SalaryStatusSchema = z.enum(['DRAFT', 'APPROVED', 'PAID']);
export type SalaryStatus = z.infer<typeof SalaryStatusSchema>;

export const ClientApprovalTypeSchema = z.enum([
  'RETURN_REVIEW',
  'REFUND_EXECUTION',
  'HIGH_VALUE_CANCEL',
  'POLICY_CHANGE',
  'AI_ENABLE',
]);
export type ClientApprovalType = z.infer<typeof ClientApprovalTypeSchema>;

export const ClientApprovalStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
]);
export type ClientApprovalStatus = z.infer<typeof ClientApprovalStatusSchema>;

export const TicketStatusSchema = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_ON_CLIENT',
  'ESCALATED',
  'RESOLVED',
  'CLOSED',
]);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const TicketCategorySchema = z.enum([
  'ORDERS_DELIVERY',
  'BILLING_INVOICE',
  'RETURNS_REFUNDS',
  'CHANNELS_INTEGRATION',
  'ACCOUNT_POLICY',
  'TECHNICAL_ESCALATION',
  'GENERAL',
]);
export type TicketCategory = z.infer<typeof TicketCategorySchema>;

export const TicketRelatedEntityTypeSchema = z.enum([
  'order',
  'shipment',
  'invoice',
  'return_request',
]);
export type TicketRelatedEntityType = z.infer<typeof TicketRelatedEntityTypeSchema>;

export const TicketEventTypeSchema = z.enum([
  'CREATED',
  'ASSIGNED',
  'STATUS_CHANGED',
  'PRIORITY_CHANGED',
  'INTERNAL_NOTE_ADDED',
  'PUBLIC_REPLY_ADDED',
  'CLIENT_REPLIED',
  'ESCALATED',
  'RESOLVED',
  'REOPENED',
  'CSAT_SUBMITTED',
  'AUTO_CLOSED',
]);
export type TicketEventType = z.infer<typeof TicketEventTypeSchema>;
