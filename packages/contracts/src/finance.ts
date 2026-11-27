import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ExpenseStatusSchema,
  FinancialAdjustmentTypeSchema,
  InvoiceStatusSchema,
  PaymentStatusSchema,
  SalaryStatusSchema,
  type BillingCycle,
  type ExpenseStatus,
  type FinancialAdjustmentType,
  type InvoiceStatus,
  type PaymentProvider,
  type PaymentStatus,
  type SalaryStatus,
} from './enums.js';

export const CreateInvoiceItemSchema = z.object({
  description: z.string().trim().min(2).max(255),
  quantity: z.coerce.number().int().min(1).max(100_000),
  unitPriceMinor: z.coerce.number().int().min(0).max(500_000_000),
});
export type CreateInvoiceItemDto = z.infer<typeof CreateInvoiceItemSchema>;

export const CreateInvoiceSchema = z.object({
  tenantId: z.string().uuid(),
  subscriptionId: z.string().uuid().optional().nullable(),
  items: z.array(CreateInvoiceItemSchema).min(1).max(50),
  discountMinor: z.coerce.number().int().min(0).max(500_000_000).default(0),
  taxMinor: z.coerce.number().int().min(0).max(500_000_000).default(0),
  billingPeriodStart: z.string().datetime().optional().nullable(),
  billingPeriodEnd: z.string().datetime().optional().nullable(),
  dueAt: z.string().datetime(),
  issueImmediately: z.boolean().optional().default(false),
});
export type CreateInvoiceDto = z.infer<typeof CreateInvoiceSchema>;

export const UpdateInvoiceDraftSchema = z.object({
  items: z.array(CreateInvoiceItemSchema).min(1).max(50).optional(),
  discountMinor: z.coerce.number().int().min(0).max(500_000_000).optional(),
  taxMinor: z.coerce.number().int().min(0).max(500_000_000).optional(),
  dueAt: z.string().datetime().optional(),
});
export type UpdateInvoiceDraftDto = z.infer<typeof UpdateInvoiceDraftSchema>;

export const InvoicesQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tenantId: z.string().uuid().optional(),
  status: InvoiceStatusSchema.optional(),
});
export type InvoicesQueryDto = z.infer<typeof InvoicesQuerySchema>;

export const CreateAdjustmentSchema = z.object({
  adjustmentType: FinancialAdjustmentTypeSchema,
  amountMinor: z.coerce.number().int().min(1).max(500_000_000),
  reason: z.string().trim().min(5).max(1000),
  approvedByUserId: z.string().uuid(),
});
export type CreateAdjustmentDto = z.infer<typeof CreateAdjustmentSchema>;

export const InitiatePaymentSchema = z.object({
  provider: z.enum(['SSLCOMMERZ', 'BKASH', 'NAGAD']).default('SSLCOMMERZ'),
  returnUrl: z.string().url().optional(),
});
export type InitiatePaymentDto = z.infer<typeof InitiatePaymentSchema>;

export const VerifyPaymentRedirectSchema = z.object({
  paymentId: z.string().uuid(),
  valId: z.string().trim().min(1).max(255).optional(),
  tranId: z.string().trim().min(1).max(255).optional(),
});
export type VerifyPaymentRedirectDto = z.infer<typeof VerifyPaymentRedirectSchema>;

export const ReconcileManualPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  provider: z.enum(['MANUAL_MFS', 'MANUAL_BANK']),
  providerReference: z.string().trim().min(3).max(255),
  amountMinor: z.coerce.number().int().min(1).max(500_000_000),
  paidAt: z.string().datetime(),
  proofObjectKey: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});
export type ReconcileManualPaymentDto = z.infer<typeof ReconcileManualPaymentSchema>;

export const PaymentsQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tenantId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  status: PaymentStatusSchema.optional(),
});
export type PaymentsQueryDto = z.infer<typeof PaymentsQuerySchema>;

export const CreateVendorSchema = z.object({
  name: z.string().trim().min(2).max(180),
  contactPhone: z.string().trim().max(30).optional().nullable(),
  email: z.string().email().max(255).optional().nullable(),
  taxId: z.string().trim().max(80).optional().nullable(),
});
export type CreateVendorDto = z.infer<typeof CreateVendorSchema>;

export const CreateExpenseSchema = z.object({
  categoryId: z.string().uuid(),
  vendorId: z.string().uuid().optional().nullable(),
  allocatedTenantId: z.string().uuid().optional().nullable(),
  description: z.string().trim().min(3).max(1000),
  amountMinor: z.coerce.number().int().min(1).max(500_000_000),
  incurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  receiptObjectKey: z.string().trim().max(500).optional().nullable(),
  submitImmediately: z.boolean().optional().default(true),
});
export type CreateExpenseDto = z.infer<typeof CreateExpenseSchema>;

export const ExpenseActionSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'MARK_PAID']),
  reason: z.string().trim().max(500).optional(),
});
export type ExpenseActionDto = z.infer<typeof ExpenseActionSchema>;

export const ExpensesQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: ExpenseStatusSchema.optional(),
  categoryId: z.string().uuid().optional(),
  allocatedTenantId: z.string().uuid().optional(),
});
export type ExpensesQueryDto = z.infer<typeof ExpensesQuerySchema>;

export const UpsertSalaryRecordSchema = z.object({
  employeeId: z.string().uuid(),
  periodMonth: z.string().regex(/^\d{4}-\d{2}-01$/, 'periodMonth must be YYYY-MM-01'),
  baseSalaryMinor: z.coerce.number().int().min(0).max(500_000_000),
  bonusMinor: z.coerce.number().int().min(0).max(500_000_000).default(0),
  deductionMinor: z.coerce.number().int().min(0).max(500_000_000).default(0),
});
export type UpsertSalaryRecordDto = z.infer<typeof UpsertSalaryRecordSchema>;

export const PayrollActionSchema = z.object({
  action: z.enum(['APPROVE', 'MARK_PAID']),
});
export type PayrollActionDto = z.infer<typeof PayrollActionSchema>;

export const PayrollQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  periodMonth: z.string().regex(/^\d{4}-\d{2}-01$/).optional(),
  status: SalaryStatusSchema.optional(),
  employeeId: z.string().uuid().optional(),
});
export type PayrollQueryDto = z.infer<typeof PayrollQuerySchema>;

export const ProfitabilityQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tenantId: z.string().uuid().optional(),
});
export type ProfitabilityQueryDto = z.infer<typeof ProfitabilityQuerySchema>;

export interface InvoiceItemDto {
  id: string;
  invoiceId: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface AdjustmentDto {
  id: string;
  tenantId: string;
  invoiceId: string;
  adjustmentType: FinancialAdjustmentType;
  amountMinor: number;
  reason: string;
  createdBy: string;
  createdByName?: string | null;
  approvedBy: string;
  approvedByName?: string | null;
  createdAt: string;
}

export interface PaymentDto {
  id: string;
  tenantId: string;
  tenantName?: string | null;
  invoiceId: string;
  invoiceNumber?: string | null;
  provider: PaymentProvider;
  providerReference: string;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  proofObjectKey: string | null;
  proofDownloadUrl?: string | null;
  reconciledBy: string | null;
  reconciledAt: string | null;
  paidAt: string | null;
  rawMetadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceDto {
  id: string;
  tenantId: string;
  tenantName?: string | null;
  subscriptionId: string | null;
  invoiceNumber: string;
  status: InvoiceStatus;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  creditsAppliedMinor: number;
  debitsAppliedMinor: number;
  adjustedTotalMinor: number;
  balanceDueMinor: number;
  billingPeriodStart: string | null;
  billingPeriodEnd: string | null;
  issuedAt: string | null;
  dueAt: string;
  pdfObjectKey: string | null;
  pdfDownloadUrl: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  items?: InvoiceItemDto[];
  adjustments?: AdjustmentDto[];
  payments?: PaymentDto[];
}

export interface ExpenseCategoryDto {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface VendorDto {
  id: string;
  name: string;
  contactPhone: string | null;
  email: string | null;
  taxId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseDto {
  id: string;
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  vendorId: string | null;
  vendorName: string | null;
  allocatedTenantId: string | null;
  allocatedTenantName: string | null;
  description: string;
  amountMinor: number;
  currency: string;
  incurredOn: string;
  status: ExpenseStatus;
  receiptObjectKey: string | null;
  createdBy: string;
  createdByName: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalaryRecordDto {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string;
  department: string | null;
  periodMonth: string;
  baseSalaryMinor: number;
  bonusMinor: number;
  deductionMinor: number;
  netPayMinor: number;
  status: SalaryStatus;
  paidAt: string | null;
  createdBy: string;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceAgingBucketDto {
  bucket: 'CURRENT' | '0_15_DAYS' | '16_30_DAYS' | 'OVER_30_DAYS';
  label: string;
  invoiceCount: number;
  amountMinor: number;
}

export interface FinanceOverviewDto {
  currency: string;
  scopeNote: string;
  mrrMinor: number;
  arrMinor: number;
  receivablesMinor: number;
  collectedThisMonthMinor: number;
  invoicedThisMonthMinor: number;
  expensesThisMonthMinor: number;
  payrollThisMonthMinor: number;
  netCollectionRatePercent: number;
  pendingManualPaymentsCount: number;
  unknownPaymentsCount: number;
  agingBuckets: FinanceAgingBucketDto[];
}

export interface ClientProfitabilityDto {
  tenantId: string;
  tenantName: string;
  planName: string | null;
  subscriptionStatus: string | null;
  saasMrrMinor: number;
  saasInvoicedMinor: number;
  saasCollectedMinor: number;
  allocatedStaffCostMinor: number;
  directExpensesMinor: number;
  netContributionMinor: number;
  marginPercent: number;
  assignedStaffCount: number;
}

export interface FinanceApproverDto {
  userId: string;
  fullName: string;
  email: string;
  roleCodes: string[];
}

/**
 * Pure financial arithmetic utilities shared across API services, BullMQ billing cron, and tests (`TEST-073`, `TEST-074`).
 */
export function computeInvoiceTotals(input: {
  items: ReadonlyArray<{ quantity: number; unitPriceMinor: number }>;
  discountMinor: number;
  taxMinor: number;
}): {
  lineTotalsMinor: number[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
} {
  const lineTotalsMinor = input.items.map((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new Error('Invoice item quantity must be a positive integer');
    }
    if (!Number.isInteger(item.unitPriceMinor) || item.unitPriceMinor < 0) {
      throw new Error('Invoice item unitPriceMinor must be a non-negative integer');
    }
    return item.quantity * item.unitPriceMinor;
  });
  const subtotalMinor = lineTotalsMinor.reduce((sum, val) => sum + val, 0);
  const discountMinor = Math.max(0, Math.trunc(input.discountMinor));
  const taxMinor = Math.max(0, Math.trunc(input.taxMinor));
  const netBeforeTax = subtotalMinor - discountMinor;
  if (netBeforeTax < 0) {
    throw new Error('Discount cannot exceed invoice subtotal');
  }
  const totalMinor = netBeforeTax + taxMinor;
  return {
    lineTotalsMinor,
    subtotalMinor,
    discountMinor,
    taxMinor,
    totalMinor,
  };
}

export function canMutateInvoiceLineItems(status: InvoiceStatus): boolean {
  return status === 'DRAFT';
}

export function computeInvoiceAdjustmentBalance(input: {
  totalMinor: number;
  amountPaidMinor: number;
  adjustments: ReadonlyArray<{ adjustmentType: FinancialAdjustmentType; amountMinor: number }>;
  currentStatus: InvoiceStatus;
}): {
  creditsAppliedMinor: number;
  debitsAppliedMinor: number;
  adjustedTotalMinor: number;
  balanceDueMinor: number;
  recommendedStatus: InvoiceStatus;
} {
  let creditsAppliedMinor = 0;
  let debitsAppliedMinor = 0;

  for (const adj of input.adjustments) {
    if (adj.adjustmentType === 'DEBIT_NOTE') {
      debitsAppliedMinor += Math.max(0, Math.trunc(adj.amountMinor));
    } else {
      creditsAppliedMinor += Math.max(0, Math.trunc(adj.amountMinor));
    }
  }

  const adjustedTotalMinor = Math.max(0, input.totalMinor + debitsAppliedMinor - creditsAppliedMinor);
  const balanceDueMinor = Math.max(0, adjustedTotalMinor - input.amountPaidMinor);

  let recommendedStatus: InvoiceStatus = input.currentStatus;
  if (input.currentStatus !== 'DRAFT' && input.currentStatus !== 'VOIDED') {
    if (balanceDueMinor === 0) {
      recommendedStatus = 'PAID';
    } else if (input.amountPaidMinor > 0) {
      recommendedStatus = 'PARTIALLY_PAID';
    } else if (input.currentStatus === 'PAID') {
      recommendedStatus = 'ISSUED';
    }
  }

  return {
    creditsAppliedMinor,
    debitsAppliedMinor,
    adjustedTotalMinor,
    balanceDueMinor,
    recommendedStatus,
  };
}

export function computeSalaryNetPayMinor(input: {
  baseSalaryMinor: number;
  bonusMinor: number;
  deductionMinor: number;
}): number {
  const base = Math.trunc(input.baseSalaryMinor);
  const bonus = Math.trunc(input.bonusMinor);
  const deduction = Math.trunc(input.deductionMinor);
  if (base < 0 || bonus < 0 || deduction < 0) {
    throw new Error('Salary components must be non-negative integers');
  }
  const gross = base + bonus;
  if (deduction > gross) {
    throw new Error('Salary deduction cannot exceed base salary plus bonus');
  }
  return gross - deduction;
}

export function isDistinctMakerChecker(
  createdBy: string,
  approvedBy: string | null | undefined,
): boolean {
  if (!approvedBy) return false;
  return createdBy.toLowerCase() !== approvedBy.toLowerCase();
}

export function computeSubscriptionCycleMultiplier(cycle: BillingCycle): number {
  if (cycle === 'YEARLY') return 12;
  if (cycle === 'QUARTERLY') return 3;
  return 1;
}

export function computeOverageChargeMinor(input: {
  ordersUsed: number;
  includedOrdersQuota: number;
  overagePerOrderMinor: number;
}): { overageOrders: number; overageAmountMinor: number } {
  const overageOrders = Math.max(0, Math.trunc(input.ordersUsed - input.includedOrdersQuota));
  const overageAmountMinor = overageOrders * Math.max(0, Math.trunc(input.overagePerOrderMinor));
  return { overageOrders, overageAmountMinor };
}
