import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  inet,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth-rbac.schema.js';
import {
  approvalStatusEnum,
  leadStageEnum,
  membershipStatusEnum,
  subscriptionStatusEnum,
} from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

const tenantIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
)`;

const platformInternalIsolationCheck = sql`(
  current_setting('app.bypass_rls', true) = 'true'
  OR current_setting('app.platform_scope', true) = 'true'
)`;

// DB-034: plans (GLOBAL_REFERENCE)
export const plans = pgTable(
  'plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    monthlyPriceMinor: bigint('monthly_price_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    includedOrdersQuota: integer('included_orders_quota').notNull(),
    includedConversationsQuota: integer('included_conversations_quota').notNull(),
    includedCallsQuota: integer('included_calls_quota').notNull(),
    overagePerOrderMinor: bigint('overage_per_order_minor', { mode: 'number' }).notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    isIllustrativeSeed: boolean('is_illustrative_seed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_plans_code').on(table.code),
    check('chk_plans_monthly_price_non_neg', sql`${table.monthlyPriceMinor} >= 0`),
  ],
);

// DB-035: plan_features (GLOBAL_REFERENCE)
export const planFeatures = pgTable(
  'plan_features',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    featureKey: varchar('feature_key', { length: 80 }).notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    limitValue: integer('limit_value'),
  },
  (table) => [
    uniqueIndex('uq_plan_features_plan_key').on(table.planId, table.featureKey),
  ],
);

// DB-008: tenant_members (TENANT_SCOPED)
export const tenantMembers = pgTable(
  'tenant_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: membershipStatusEnum('status').notNull().default('ACTIVE'),
    isPrimaryOwner: boolean('is_primary_owner').notNull().default(false),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_tenant_members_tenant_user').on(table.tenantId, table.userId),
    index('idx_tenant_members_user_status').on(table.userId, table.status),
    pgPolicy('tenant_isolation_tenant_members', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-016: staff_client_assignments (PLATFORM_INTERNAL)
export const staffClientAssignments = pgTable(
  'staff_client_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    assignmentRole: varchar('assignment_role', { length: 40 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_staff_assignments_user_active').on(table.userId, table.isActive),
    index('idx_staff_assignments_tenant_active').on(table.tenantId, table.isActive),
    pgPolicy('platform_isolation_staff_client_assignments', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-021: lead_sources (PLATFORM_INTERNAL)
export const leadSources = pgTable(
  'lead_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_lead_sources_code').on(table.code),
    pgPolicy('platform_isolation_lead_sources', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-022: leads (PLATFORM_INTERNAL)
export const leads = pgTable(
  'leads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    businessName: varchar('business_name', { length: 200 }).notNull(),
    ownerName: varchar('owner_name', { length: 180 }).notNull(),
    phoneNormalized: varchar('phone_normalized', { length: 20 }).notNull(),
    email: varchar('email', { length: 255 }),
    niche: varchar('niche', { length: 100 }).notNull(),
    socialPageUrl: text('social_page_url'),
    socialHandle: varchar('social_handle', { length: 120 }),
    leadSourceId: uuid('lead_source_id').references(() => leadSources.id, { onDelete: 'restrict' }),
    stage: leadStageEnum('stage').notNull().default('NEW'),
    assignedSalesUserId: uuid('assigned_sales_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    estimatedMonthlyOrders: integer('estimated_monthly_orders'),
    lostReason: varchar('lost_reason', { length: 160 }),
    competitorName: varchar('competitor_name', { length: 120 }),
    convertedTenantId: uuid('converted_tenant_id').references(() => tenants.id, {
      onDelete: 'restrict',
    }),
    convertedAt: timestamp('converted_at', { withTimezone: true }),
    notes: text('notes'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_leads_stage_assignee').on(table.stage, table.assignedSalesUserId),
    index('idx_leads_phone_normalized').on(table.phoneNormalized),
    index('idx_leads_social_handle_lower').on(sql`LOWER(${table.socialHandle})`),
    uniqueIndex('uq_leads_converted_tenant')
      .on(table.convertedTenantId)
      .where(sql`${table.convertedTenantId} IS NOT NULL`),
    pgPolicy('platform_isolation_leads', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-023: lead_activities (PLATFORM_INTERNAL)
export const leadActivities = pgTable(
  'lead_activities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    activityType: varchar('activity_type', { length: 30 }).notNull(),
    summary: text('summary').notNull(),
    outcome: varchar('outcome', { length: 100 }),
    nextFollowUpAt: timestamp('next_follow_up_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_lead_activities_lead_created').on(table.leadId, table.createdAt),
    index('idx_lead_activities_followup').on(table.nextFollowUpAt),
    pgPolicy('platform_isolation_lead_activities', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-024: proposals (PLATFORM_INTERNAL)
export const proposals = pgTable(
  'proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'restrict' }),
    version: integer('version').notNull().default(1),
    planId: uuid('plan_id').references(() => plans.id, { onDelete: 'restrict' }),
    proposedMonthlyFeeMinor: bigint('proposed_monthly_fee_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    scopeSummary: text('scope_summary').notNull(),
    status: varchar('status', { length: 24 }).notNull().default('DRAFT'),
    validUntil: date('valid_until'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_proposals_lead_version').on(table.leadId, table.version),
    check('chk_proposals_fee_non_neg', sql`${table.proposedMonthlyFeeMinor} >= 0`),
    pgPolicy('platform_isolation_proposals', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-025: contracts (PLATFORM_INTERNAL)
export const contracts = pgTable(
  'contracts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'restrict' }),
    proposalId: uuid('proposal_id').references(() => proposals.id, { onDelete: 'restrict' }),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    contractNumber: varchar('contract_number', { length: 64 }).notNull(),
    documentObjectKey: text('document_object_key'),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    signerName: varchar('signer_name', { length: 180 }),
    status: varchar('status', { length: 24 }).notNull().default('DRAFT'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_contracts_number').on(table.contractNumber),
    pgPolicy('platform_isolation_contracts', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-026: client_profiles (TENANT_SCOPED)
export const clientProfiles = pgTable(
  'client_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    legalBusinessName: varchar('legal_business_name', { length: 200 }).notNull(),
    brandName: varchar('brand_name', { length: 180 }).notNull(),
    niche: varchar('niche', { length: 100 }).notNull(),
    facebookPageUrl: text('facebook_page_url'),
    instagramHandle: varchar('instagram_handle', { length: 120 }),
    websiteUrl: text('website_url'),
    escalationContactName: varchar('escalation_contact_name', { length: 180 }).notNull(),
    escalationPhone: varchar('escalation_phone', { length: 20 }).notNull(),
    returnAddress: text('return_address'),
    refundPolicyText: text('refund_policy_text'),
    deliveryPolicyText: text('delivery_policy_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_client_profiles_tenant_id').on(table.tenantId),
    pgPolicy('tenant_isolation_client_profiles', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-027: client_onboarding_checklists (TENANT_SCOPED)
export const clientOnboardingChecklists = pgTable(
  'client_onboarding_checklists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 24 }).notNull().default('IN_PROGRESS'),
    completedBy: uuid('completed_by').references(() => users.id, { onDelete: 'set null' }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_client_onboarding_checklists_tenant_id').on(table.tenantId),
    pgPolicy('tenant_isolation_client_onboarding_checklists', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-028: client_onboarding_items (TENANT_SCOPED)
export const clientOnboardingItems = pgTable(
  'client_onboarding_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    checklistId: uuid('checklist_id')
      .notNull()
      .references(() => clientOnboardingChecklists.id, { onDelete: 'cascade' }),
    itemKey: varchar('item_key', { length: 64 }).notNull(),
    title: varchar('title', { length: 180 }).notNull(),
    isRequired: boolean('is_required').notNull().default(true),
    isCompleted: boolean('is_completed').notNull().default(false),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    notes: text('notes'),
    sortOrder: smallint('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('uq_client_onboarding_items_key').on(table.checklistId, table.itemKey),
    pgPolicy('tenant_isolation_client_onboarding_items', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-029: service_agreements (TENANT_SCOPED)
export const serviceAgreements = pgTable(
  'service_agreements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    version: varchar('version', { length: 32 }).notNull(),
    termsHash: varchar('terms_hash', { length: 64 }).notNull(),
    acceptedByUserId: uuid('accepted_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull(),
    ipAddress: inet('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_service_agreements_tenant_version').on(table.tenantId, table.version),
    pgPolicy('tenant_isolation_service_agreements', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-030: campaigns (PLATFORM_INTERNAL)
export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    channel: varchar('channel', { length: 60 }).notNull(),
    utmCampaign: varchar('utm_campaign', { length: 100 }),
    budgetMinor: bigint('budget_minor', { mode: 'number' }).notNull().default(0),
    spendMinor: bigint('spend_minor', { mode: 'number' }).notNull().default(0),
    currency: char('currency', { length: 3 }).notNull().default('BDT'),
    startsAt: date('starts_at').notNull(),
    endsAt: date('ends_at'),
    status: varchar('status', { length: 24 }).notNull().default('ACTIVE'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_campaigns_status_starts').on(table.status, table.startsAt),
    check(
      'chk_campaigns_budget_spend_non_neg',
      sql`${table.budgetMinor} >= 0 AND ${table.spendMinor} >= 0`,
    ),
    pgPolicy('platform_isolation_campaigns', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-031: campaign_leads (PLATFORM_INTERNAL)
export const campaignLeads = pgTable(
  'campaign_leads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    attributedAt: timestamp('attributed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_campaign_leads_pair').on(table.campaignId, table.leadId),
    pgPolicy('platform_isolation_campaign_leads', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-032: referrals (PLATFORM_INTERNAL)
export const referrals = pgTable(
  'referrals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    referrerTenantId: uuid('referrer_tenant_id').references(() => tenants.id, {
      onDelete: 'restrict',
    }),
    referrerName: varchar('referrer_name', { length: 180 }).notNull(),
    referredLeadId: uuid('referred_lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'restrict' }),
    rewardStatus: varchar('reward_status', { length: 24 }).notNull().default('PENDING'),
    rewardAmountMinor: bigint('reward_amount_minor', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_referrals_referred_lead').on(table.referredLeadId),
    check('chk_referrals_reward_non_neg', sql`${table.rewardAmountMinor} >= 0`),
    pgPolicy('platform_isolation_referrals', {
      for: 'all',
      using: platformInternalIsolationCheck,
      withCheck: platformInternalIsolationCheck,
    }),
  ],
);

// DB-033: client_approvals (TENANT_SCOPED)
export const clientApprovals = pgTable(
  'client_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    approvalType: varchar('approval_type', { length: 48 }).notNull(),
    entityType: varchar('entity_type', { length: 60 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: approvalStatusEnum('status').notNull().default('PENDING'),
    decisionBy: uuid('decision_by').references(() => users.id, { onDelete: 'restrict' }),
    decisionAt: timestamp('decision_at', { withTimezone: true }),
    decisionReason: text('decision_reason'),
    payloadSnapshot: jsonb('payload_snapshot').$type<Record<string, unknown>>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_client_approvals_tenant_status').on(table.tenantId, table.status, table.createdAt),
    index('idx_client_approvals_entity').on(table.entityType, table.entityId),
    pgPolicy('tenant_isolation_client_approvals', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-036: subscriptions (TENANT_SCOPED)
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    status: subscriptionStatusEnum('status').notNull(),
    billingCycle: varchar('billing_cycle', { length: 20 }).notNull().default('MONTHLY'),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    graceEndsAt: timestamp('grace_ends_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    autoRenew: boolean('auto_renew').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_subscriptions_tenant_status').on(table.tenantId, table.status),
    index('idx_subscriptions_period_end').on(table.currentPeriodEnd),
    pgPolicy('tenant_isolation_subscriptions', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-037: subscription_items (TENANT_SCOPED)
export const subscriptionItems = pgTable(
  'subscription_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    itemType: varchar('item_type', { length: 24 }).notNull(),
    name: varchar('name', { length: 150 }).notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_subscription_items_sub_id').on(table.subscriptionId),
    pgPolicy('tenant_isolation_subscription_items', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);

// DB-038: usage_records (TENANT_SCOPED, append-only)
export const usageRecords = pgTable(
  'usage_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'restrict' }),
    metricKey: varchar('metric_key', { length: 40 }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    sourceEntityType: varchar('source_entity_type', { length: 60 }).notNull(),
    sourceEntityId: uuid('source_entity_id').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_usage_records_source').on(
      table.tenantId,
      table.metricKey,
      table.sourceEntityType,
      table.sourceEntityId,
    ),
    index('idx_usage_records_tenant_sub_metric').on(
      table.tenantId,
      table.subscriptionId,
      table.metricKey,
      table.recordedAt,
    ),
    pgPolicy('tenant_isolation_usage_records', {
      for: 'all',
      using: tenantIsolationCheck,
      withCheck: tenantIsolationCheck,
    }),
  ],
);
