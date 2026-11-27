import { Inject, Injectable } from '@nestjs/common';
import {
  computeQuotaUtilization,
  isValidSubscriptionTransition,
  type BillingCycle,
  type CreateSubscriptionDto,
  type SubscriptionActionDto,
  type SubscriptionDto,
  type SubscriptionsQueryDto,
  type SubscriptionUsageDto,
  type UsageMetricKey,
} from '@operix/contracts';
import { and, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { resolveStaffAccessibleTenantIds } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  planFeatures,
  plans,
  subscriptionItems,
  subscriptions,
  tenants,
  usageRecords,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { PlansService } from './plans.service.js';

function addBillingPeriod(start: Date, cycle: BillingCycle): Date {
  const days = cycle === 'YEARLY' ? 365 : cycle === 'QUARTERLY' ? 90 : 30;
  return new Date(start.getTime() + days * 86400 * 1000);
}

@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(PlansService) private readonly plansService: PlansService,
  ) {}

  async createSubscriptionInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      planId: string;
      status: SubscriptionDto['status'];
      billingCycle: BillingCycle;
      autoRenew: boolean;
      periodDays?: number;
    },
  ): Promise<string> {
    const planRow = await this.plansService.findActivePlanInTx(tx, input.planId);
    if (!planRow) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Referenced active subscription plan not found.');
    }

    const start = new Date();
    const end = input.periodDays
      ? new Date(start.getTime() + input.periodDays * 86400 * 1000)
      : addBillingPeriod(start, input.billingCycle);

    const [created] = await tx
      .insert(subscriptions)
      .values({
        tenantId: input.tenantId,
        planId: planRow.id,
        status: input.status,
        billingCycle: input.billingCycle,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        autoRenew: input.autoRenew,
      })
      .returning({ id: subscriptions.id });

    if (!created) {
      throw new Error('Failed to create subscription record');
    }

    await tx.insert(subscriptionItems).values({
      tenantId: input.tenantId,
      subscriptionId: created.id,
      itemType: 'BASE_PLAN',
      name: planRow.name,
      unitPriceMinor: planRow.monthlyPriceMinor,
      quantity: 1,
    });

    return created.id;
  }

  async listAllSubscriptions(
    principal: AuthenticatedPrincipal,
    query: SubscriptionsQueryDto,
  ): Promise<PaginatedResult<SubscriptionDto>> {
    const offset = (query.page - 1) * query.limit;
    const isGlobal = principal.globalPermissions.get('subscriptions.read') === 'GLOBAL';

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (query.status) {
        filters.push(eq(subscriptions.status, query.status));
      }
      if (query.tenantId) {
        filters.push(eq(subscriptions.tenantId, query.tenantId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(tenants.name, pattern),
            ilike(tenants.slug, pattern),
            ilike(plans.name, pattern),
            ilike(plans.code, pattern),
          )!,
        );
      }
      if (!isGlobal) {
        const ids = Array.from(await resolveStaffAccessibleTenantIds(tx, principal.userId));
        if (ids.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(subscriptions.tenantId, ids));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          tenantName: tenants.name,
          planName: plans.name,
          monthlyPriceMinor: plans.monthlyPriceMinor,
          status: subscriptions.status,
          billingCycle: subscriptions.billingCycle,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
          createdAt: subscriptions.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(subscriptions.createdAt),
      );

      const rows = await tx
        .select({
          sub: subscriptions,
          planCode: plans.code,
          planName: plans.name,
          monthlyPriceMinor: plans.monthlyPriceMinor,
          tenantName: tenants.name,
          tenantSlug: tenants.slug,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const dtos: SubscriptionDto[] = rows.map((r) => ({
        id: r.sub.id,
        tenantId: r.sub.tenantId,
        tenantName: r.tenantName,
        tenantSlug: r.tenantSlug,
        planId: r.sub.planId,
        planCode: r.planCode,
        planName: r.planName,
        monthlyPriceMinor: r.monthlyPriceMinor,
        status: r.sub.status,
        billingCycle: r.sub.billingCycle as BillingCycle,
        currentPeriodStart: r.sub.currentPeriodStart.toISOString(),
        currentPeriodEnd: r.sub.currentPeriodEnd.toISOString(),
        graceEndsAt: r.sub.graceEndsAt ? r.sub.graceEndsAt.toISOString() : null,
        cancelledAt: r.sub.cancelledAt ? r.sub.cancelledAt.toISOString() : null,
        autoRenew: r.sub.autoRenew,
        createdAt: r.sub.createdAt.toISOString(),
        updatedAt: r.sub.updatedAt.toISOString(),
      }));

      return new PaginatedResult(dtos, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      });
    });
  }

  async getCurrentSubscriptionUsage(tenantId: string): Promise<SubscriptionUsageDto> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select({
          sub: subscriptions,
          plan: plans,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(subscriptions.tenantId, tenantId))
        .orderBy(desc(subscriptions.createdAt))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'No subscription exists for this tenant.');
      }

      const [usageRows, featureRows] = await Promise.all([
        tx
          .select({
            metricKey: usageRecords.metricKey,
            totalUsed: sql<number>`COALESCE(SUM(${usageRecords.quantity}), 0)::int`,
          })
          .from(usageRecords)
          .where(
            and(
              eq(usageRecords.tenantId, tenantId),
              eq(usageRecords.subscriptionId, row.sub.id),
              gte(usageRecords.recordedAt, row.sub.currentPeriodStart),
              lte(usageRecords.recordedAt, row.sub.currentPeriodEnd),
            ),
          )
          .groupBy(usageRecords.metricKey),
        tx.select().from(planFeatures).where(eq(planFeatures.planId, row.plan.id)),
      ]);

      const usedByMetric = new Map<string, number>();
      for (const u of usageRows) {
        usedByMetric.set(u.metricKey, u.totalUsed);
      }

      const orders = computeQuotaUtilization(
        usedByMetric.get('ORDERS') ?? 0,
        row.plan.includedOrdersQuota,
      );
      const conversations = computeQuotaUtilization(
        usedByMetric.get('CONVERSATIONS') ?? 0,
        row.plan.includedConversationsQuota,
      );
      const codCalls = computeQuotaUtilization(
        usedByMetric.get('COD_CALLS') ?? 0,
        row.plan.includedCallsQuota,
      );

      const warningMetrics: UsageMetricKey[] = [];
      if (orders.warningLevel !== 'OK') warningMetrics.push('ORDERS');
      if (conversations.warningLevel !== 'OK') warningMetrics.push('CONVERSATIONS');
      if (codCalls.warningLevel !== 'OK') warningMetrics.push('COD_CALLS');

      return {
        subscription: {
          id: row.sub.id,
          tenantId: row.sub.tenantId,
          planId: row.sub.planId,
          planCode: row.plan.code,
          planName: row.plan.name,
          monthlyPriceMinor: row.plan.monthlyPriceMinor,
          status: row.sub.status,
          billingCycle: row.sub.billingCycle as BillingCycle,
          currentPeriodStart: row.sub.currentPeriodStart.toISOString(),
          currentPeriodEnd: row.sub.currentPeriodEnd.toISOString(),
          graceEndsAt: row.sub.graceEndsAt ? row.sub.graceEndsAt.toISOString() : null,
          cancelledAt: row.sub.cancelledAt ? row.sub.cancelledAt.toISOString() : null,
          autoRenew: row.sub.autoRenew,
          createdAt: row.sub.createdAt.toISOString(),
          updatedAt: row.sub.updatedAt.toISOString(),
        },
        quotas: { orders, conversations, codCalls },
        features: featureRows.map((f) => ({
          id: f.id,
          featureKey: f.featureKey,
          isEnabled: f.isEnabled,
          limitValue: f.limitValue,
        })),
        warningMetrics,
      };
    });
  }

  async createOrSwitchSubscription(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateSubscriptionDto;
    ipAddress: string | null;
  }): Promise<SubscriptionDto> {
    const { principal, tenantId, dto, ipAddress } = params;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const planRow = await this.plansService.findActivePlanInTx(tx, dto.planId);
      if (!planRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Active plan not found.');
      }

      const now = new Date();
      // Cancel/expire prior active subscription on plan switch without touching past invoices
      await tx
        .update(subscriptions)
        .set({ status: 'EXPIRED', updatedAt: now })
        .where(
          and(
            eq(subscriptions.tenantId, tenantId),
            inArray(subscriptions.status, ['TRIAL', 'ACTIVE', 'PENDING_PAYMENT', 'PAST_DUE', 'GRACE']),
          ),
        );

      const newId = await this.createSubscriptionInTx(tx, {
        tenantId,
        planId: planRow.id,
        status: dto.status,
        billingCycle: dto.billingCycle,
        autoRenew: dto.autoRenew,
      });

      const [created] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, newId))
        .limit(1);
      if (!created) throw new Error('Failed to load created subscription');

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'subscriptions.updated',
        entityType: 'subscription',
        entityId: created.id,
        afterData: { planCode: planRow.code, status: created.status, billingCycle: created.billingCycle },
        ipAddress,
      });

      return {
        id: created.id,
        tenantId: created.tenantId,
        planId: created.planId,
        planCode: planRow.code,
        planName: planRow.name,
        monthlyPriceMinor: planRow.monthlyPriceMinor,
        status: created.status,
        billingCycle: created.billingCycle as BillingCycle,
        currentPeriodStart: created.currentPeriodStart.toISOString(),
        currentPeriodEnd: created.currentPeriodEnd.toISOString(),
        graceEndsAt: null,
        cancelledAt: null,
        autoRenew: created.autoRenew,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async renewSubscription(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    subscriptionId: string;
    ipAddress: string | null;
  }): Promise<SubscriptionDto> {
    const { principal, tenantId, subscriptionId, ipAddress } = params;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select({ sub: subscriptions, plan: plans })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.tenantId, tenantId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Subscription not found for this tenant.');
      }

      const baseStart =
        row.sub.currentPeriodEnd > new Date() ? row.sub.currentPeriodEnd : new Date();
      const nextEnd = addBillingPeriod(baseStart, row.sub.billingCycle as BillingCycle);

      const [updated] = await tx
        .update(subscriptions)
        .set({
          status: 'ACTIVE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: nextEnd,
          graceEndsAt: null,
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.id, subscriptionId))
        .returning();

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'subscriptions.updated',
        entityType: 'subscription',
        entityId: subscriptionId,
        beforeData: { status: row.sub.status, currentPeriodEnd: row.sub.currentPeriodEnd },
        afterData: { status: 'ACTIVE', currentPeriodEnd: nextEnd },
        ipAddress,
      });

      const s = updated ?? row.sub;
      return {
        id: s.id,
        tenantId: s.tenantId,
        planId: s.planId,
        planCode: row.plan.code,
        planName: row.plan.name,
        monthlyPriceMinor: row.plan.monthlyPriceMinor,
        status: s.status,
        billingCycle: s.billingCycle as BillingCycle,
        currentPeriodStart: s.currentPeriodStart.toISOString(),
        currentPeriodEnd: s.currentPeriodEnd.toISOString(),
        graceEndsAt: s.graceEndsAt ? s.graceEndsAt.toISOString() : null,
        cancelledAt: s.cancelledAt ? s.cancelledAt.toISOString() : null,
        autoRenew: s.autoRenew,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      };
    });
  }

  async changeSubscriptionState(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    subscriptionId: string;
    targetStatus: 'SUSPENDED' | 'CANCELLED' | 'ACTIVE';
    dto: SubscriptionActionDto;
    ipAddress: string | null;
  }): Promise<SubscriptionDto> {
    const { principal, tenantId, subscriptionId, targetStatus, dto, ipAddress } = params;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select({ sub: subscriptions, plan: plans })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.tenantId, tenantId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Subscription not found for this tenant.');
      }

      if (!isValidSubscriptionTransition(row.sub.status, targetStatus)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot transition subscription from ${row.sub.status} to ${targetStatus}.`,
        );
      }

      const now = new Date();
      const [updated] = await tx
        .update(subscriptions)
        .set({
          status: targetStatus,
          ...(targetStatus === 'CANCELLED' ? { cancelledAt: now, autoRenew: false } : {}),
          updatedAt: now,
        })
        .where(eq(subscriptions.id, subscriptionId))
        .returning();

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'subscriptions.state_changed',
        entityType: 'subscription',
        entityId: subscriptionId,
        beforeData: { status: row.sub.status },
        afterData: { status: targetStatus },
        reason: dto.reason,
        ipAddress,
      });

      const s = updated ?? row.sub;
      return {
        id: s.id,
        tenantId: s.tenantId,
        planId: s.planId,
        planCode: row.plan.code,
        planName: row.plan.name,
        monthlyPriceMinor: row.plan.monthlyPriceMinor,
        status: s.status,
        billingCycle: s.billingCycle as BillingCycle,
        currentPeriodStart: s.currentPeriodStart.toISOString(),
        currentPeriodEnd: s.currentPeriodEnd.toISOString(),
        graceEndsAt: s.graceEndsAt ? s.graceEndsAt.toISOString() : null,
        cancelledAt: s.cancelledAt ? s.cancelledAt.toISOString() : null,
        autoRenew: s.autoRenew,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      };
    });
  }
}
