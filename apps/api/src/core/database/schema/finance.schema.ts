import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import { employees } from './automation-knowledge.schema.js';
import { subscriptions } from './crm-onboarding.schema.js';
import { invoiceStatusEnum, paymentStatusEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const platformInternalIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)`;

// DB-039: invoices (TENANT_SCOPED, immutable once ISSUED)
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id, {
      onDelete: 'restrict',
    }),
    invoiceNumber: varchar('invoice_number', { length: 64 }).notNull(),
    status: invoiceStatusEnum('status').notNull().default('DRAFT'),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull().default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    amountPaidMinor: bigint('amount_paid_minor', { mode: 'number' }).notNull().default(0),
    billingPeriodStart: timestamp('billing_period_start', { withTimezone: true }),
    billingPeriodEnd: timestamp('billing_period_end', { withTimezone: true }),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    pdfObjectKey: text('pdf_object_key'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_invoices_number').on(table.invoiceNumber),
    index('idx_invoices_tenant_status_due').on(table.tenantId, table.status, table.dueAt),
    uniqueIndex('uq_invoices_sub_period_active')
      .on(table.subscriptionId, table.billingPeriodStart, table.billingPeriodEnd)
      .where(sql`${table.subscriptionId} IS NOT NULL AND ${table.status} <> 'VOIDED'`),
    check(
      'chk_invoices_amounts_non_neg',
      sql`${table.subtotalMinor} >= 0 AND ${table.taxMinor} >= 0 AND ${table.discountMinor} >= 0 AND ${table.totalMinor} >= 0 AND ${table.amountPaidMinor} >= 0`,
    ),
    pgPolicy('tenant_isolation_invoices', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-040: invoice_items (TENANT_SCOPED, immutable once parent invoice issued)
export const invoiceItems = pgTable(
  'invoice_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    description: varchar('description', { length: 255 }).notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    lineTotalMinor: bigint('line_total_minor', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('idx_invoice_items_invoice_id').on(table.invoiceId),
    check(
      'chk_invoice_items_valid',
      sql`${table.quantity} > 0 AND ${table.unitPriceMinor} >= 0 AND ${table.lineTotalMinor} >= 0`,
    ),
    pgPolicy('tenant_isolation_invoice_items', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-041: payments (TENANT_SCOPED)
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    provider: varchar('provider', { length: 60 }).notNull(),
    providerReference: varchar('provider_reference', { length: 255 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    status: paymentStatusEnum('status').notNull(),
    proofObjectKey: text('proof_object_key'),
    reconciledBy: uuid('reconciled_by').references(() => users.id, { onDelete: 'restrict' }),
    reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_payments_provider_ref').on(table.provider, table.providerReference),
    index('idx_payments_tenant_invoice_status').on(table.tenantId, table.invoiceId, table.status),
    check('chk_payments_amount_pos', sql`${table.amountMinor} > 0`),
    check(
      'chk_payments_provider',
      sql`${table.provider} IN ('SSLCOMMERZ', 'BKASH', 'NAGAD', 'MANUAL_MFS', 'MANUAL_BANK')`,
    ),
    pgPolicy('tenant_isolation_payments', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-042: financial_adjustments (TENANT_SCOPED, append-only + DB maker-checker check)
export const financialAdjustments = pgTable(
  'financial_adjustments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    adjustmentType: varchar('adjustment_type', { length: 20 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_financial_adjustments_invoice_id').on(table.invoiceId),
    check('chk_financial_adjustments_maker_checker', sql`${table.createdBy} <> ${table.approvedBy}`),
    check('chk_financial_adjustments_amount_pos', sql`${table.amountMinor} > 0`),
    check(
      'chk_financial_adjustments_type',
      sql`${table.adjustmentType} IN ('CREDIT_NOTE', 'DEBIT_NOTE', 'WAIVER')`,
    ),
    pgPolicy('tenant_isolation_financial_adjustments', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-043: expense_categories (PLATFORM_INTERNAL)
export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_expense_categories_code').on(table.code),
    pgPolicy('platform_isolation_expense_categories', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-044: vendors (PLATFORM_INTERNAL)
export const vendors = pgTable(
  'vendors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 180 }).notNull(),
    contactPhone: varchar('contact_phone', { length: 30 }),
    email: varchar('email', { length: 255 }),
    taxId: varchar('tax_id', { length: 80 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_vendors_name').on(table.name),
    pgPolicy('platform_isolation_vendors', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-045: expenses (PLATFORM_INTERNAL, maker-checker enforced in DB CHECK)
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategories.id, { onDelete: 'restrict' }),
    vendorId: uuid('vendor_id').references(() => vendors.id, { onDelete: 'restrict' }),
    allocatedTenantId: uuid('allocated_tenant_id').references(() => tenants.id, {
      onDelete: 'restrict',
    }),
    description: text('description').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    incurredOn: date('incurred_on').notNull(),
    status: varchar('status', { length: 24 }).notNull().default('SUBMITTED'),
    receiptObjectKey: text('receipt_object_key'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'restrict' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_expenses_status_incurred').on(table.status, table.incurredOn),
    index('idx_expenses_allocated_tenant').on(table.allocatedTenantId),
    check('chk_expenses_amount_pos', sql`${table.amountMinor} > 0`),
    check(
      'chk_expenses_status',
      sql`${table.status} IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PAID', 'REJECTED')`,
    ),
    check(
      'chk_expenses_maker_checker',
      sql`${table.approvedBy} IS NULL OR ${table.createdBy} <> ${table.approvedBy}`,
    ),
    pgPolicy('platform_isolation_expenses', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-046: salary_records (PLATFORM_INTERNAL)
export const salaryRecords = pgTable(
  'salary_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'restrict' }),
    periodMonth: date('period_month').notNull(),
    baseSalaryMinor: bigint('base_salary_minor', { mode: 'number' }).notNull(),
    bonusMinor: bigint('bonus_minor', { mode: 'number' }).notNull().default(0),
    deductionMinor: bigint('deduction_minor', { mode: 'number' }).notNull().default(0),
    netPayMinor: bigint('net_pay_minor', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('DRAFT'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_salary_records_emp_month').on(table.employeeId, table.periodMonth),
    check(
      'chk_salary_records_amounts_non_neg',
      sql`${table.baseSalaryMinor} >= 0 AND ${table.bonusMinor} >= 0 AND ${table.deductionMinor} >= 0 AND ${table.netPayMinor} >= 0`,
    ),
    check('chk_salary_records_status', sql`${table.status} IN ('DRAFT', 'APPROVED', 'PAID')`),
    check(
      'chk_salary_records_maker_checker',
      sql`${table.approvedBy} IS NULL OR ${table.createdBy} <> ${table.approvedBy}`,
    ),
    pgPolicy('platform_isolation_salary_records', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);
