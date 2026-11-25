import { Inject, Injectable } from '@nestjs/common';
import { computeQuotaUtilization, type UsageMetricKey } from '@operix/contracts';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { plans, subscriptions, usageRecords } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';

@Injectable()
export class UsageMeteringService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  async recordUsageInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      subscriptionId: string;
      metricKey: UsageMetricKey;
      sourceEntityType: string;
      sourceEntityId: string;
      quantity?: number;
    },
  ): Promise<{ recorded: boolean; warningLevel: 'OK' | 'WARNING_80' | 'LIMIT_100' }> {
    const qty = input.quantity ?? 1;
    const inserted = await tx
      .insert(usageRecords)
      .values({
        tenantId: input.tenantId,
        subscriptionId: input.subscriptionId,
        metricKey: input.metricKey,
        quantity: qty,
        sourceEntityType: input.sourceEntityType,
        sourceEntityId: input.sourceEntityId,
      })
      .onConflictDoNothing({
        target: [
          usageRecords.tenantId,
          usageRecords.metricKey,
          usageRecords.sourceEntityType,
          usageRecords.sourceEntityId,
        ],
      })
      .returning({ id: usageRecords.id });

    const [subWithPlan] = await tx
      .select({
        currentPeriodStart: subscriptions.currentPeriodStart,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        includedOrdersQuota: plans.includedOrdersQuota,
        includedConversationsQuota: plans.includedConversationsQuota,
        includedCallsQuota: plans.includedCallsQuota,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.id, input.subscriptionId))
      .limit(1);

    if (!subWithPlan) {
      return { recorded: inserted.length > 0, warningLevel: 'OK' };
    }

    const [usageSum] = await tx
      .select({ totalUsed: sql<number>`COALESCE(SUM(${usageRecords.quantity}), 0)::int` })
      .from(usageRecords)
      .where(
        and(
          eq(usageRecords.tenantId, input.tenantId),
          eq(usageRecords.subscriptionId, input.subscriptionId),
          eq(usageRecords.metricKey, input.metricKey),
          gte(usageRecords.recordedAt, subWithPlan.currentPeriodStart),
          lte(usageRecords.recordedAt, subWithPlan.currentPeriodEnd),
        ),
      );

    const limitMap: Record<UsageMetricKey, number> = {
      ORDERS: subWithPlan.includedOrdersQuota,
      CONVERSATIONS: subWithPlan.includedConversationsQuota,
      COD_CALLS: subWithPlan.includedCallsQuota,
    };

    const utilization = computeQuotaUtilization(usageSum?.totalUsed ?? 0, limitMap[input.metricKey]);

    if (inserted.length > 0 && utilization.warningLevel !== 'OK') {
      await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'subscription',
        aggregateId: input.subscriptionId,
        eventName:
          utilization.warningLevel === 'LIMIT_100'
            ? 'subscription.quota_100'
            : 'subscription.quota_80',
        queueName: 'notifications',
        payload: {
          tenantId: input.tenantId,
          subscriptionId: input.subscriptionId,
          metricKey: input.metricKey,
          used: utilization.used,
          limit: utilization.limit,
          percent: utilization.percent,
        },
      });
    }

    return { recorded: inserted.length > 0, warningLevel: utilization.warningLevel };
  }

  async recordUsage(input: {
    tenantId: string;
    subscriptionId: string;
    metricKey: UsageMetricKey;
    sourceEntityType: string;
    sourceEntityId: string;
    quantity?: number;
  }) {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => this.recordUsageInTx(tx, input));
  }
}
