import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { DomainException } from '../errors/domain.exception.js';
import {
  planFeatures,
  plans,
  subscriptions,
  tenants,
  usageRecords,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedRequest } from '../../modules/access-control/access-control.types.js';
import {
  type EntitlementRequirement,
  IS_PUBLIC_KEY,
  REQUIRE_ENTITLEMENT_KEY,
} from '../../modules/access-control/auth.decorators.js';

const BLOCKED_SUB_STATUSES = new Set(['SUSPENDED', 'CANCELLED', 'EXPIRED']);

@Injectable()
export class EntitlementGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requirement = this.reflector.getAllAndOverride<EntitlementRequirement | undefined>(
      REQUIRE_ENTITLEMENT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const tenantId = req.tenantContext?.tenantId ?? req.user?.activeTenantId;
    if (!tenantId) {
      if (
        req.user?.isPlatformStaff &&
        requirement.allowDuringSuspendedBilling &&
        !requirement.featureKey &&
        !requirement.quotaMetric
      ) {
        return true;
      }
      throw new DomainException(
        'TENANT_SCOPE_VIOLATION',
        'Tenant context required for subscription entitlement evaluation.',
      );
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [tenantRow] = await tx
        .select({ status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);

      if (!tenantRow) {
        throw new DomainException('TENANT_SCOPE_VIOLATION', 'Target tenant does not exist.');
      }

      if (
        !requirement.allowDuringSuspendedBilling &&
        (tenantRow.status === 'SUSPENDED' || tenantRow.status === 'OFFBOARDED')
      ) {
        throw new DomainException(
          'SUBSCRIPTION_LIMIT_EXCEEDED',
          `Tenant account is ${tenantRow.status}; operation is blocked until service is restored.`,
        );
      }

      const [sub] = await tx
        .select({
          subscriptionId: subscriptions.id,
          planId: subscriptions.planId,
          status: subscriptions.status,
          currentPeriodStart: subscriptions.currentPeriodStart,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
          includedOrdersQuota: plans.includedOrdersQuota,
          includedConversationsQuota: plans.includedConversationsQuota,
          includedCallsQuota: plans.includedCallsQuota,
          overagePerOrderMinor: plans.overagePerOrderMinor,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(subscriptions.tenantId, tenantId))
        .orderBy(desc(subscriptions.createdAt))
        .limit(1);

      if (!sub) {
        throw new DomainException(
          'SUBSCRIPTION_LIMIT_EXCEEDED',
          'No active subscription found for this tenant.',
        );
      }

      if (!requirement.allowDuringSuspendedBilling && BLOCKED_SUB_STATUSES.has(sub.status)) {
        throw new DomainException(
          'SUBSCRIPTION_LIMIT_EXCEEDED',
          `Tenant subscription is ${sub.status}; upgrade or renew subscription to continue.`,
        );
      }

      if (requirement.featureKey) {
        const [feature] = await tx
          .select({ isEnabled: planFeatures.isEnabled })
          .from(planFeatures)
          .where(
            and(
              eq(planFeatures.planId, sub.planId),
              eq(planFeatures.featureKey, requirement.featureKey),
            ),
          )
          .limit(1);

        if (!feature || !feature.isEnabled) {
          throw new DomainException(
            'SUBSCRIPTION_LIMIT_EXCEEDED',
            `Current plan does not include required feature "${requirement.featureKey}".`,
          );
        }
      }

      if (requirement.quotaMetric) {
        const quotaMap = {
          ORDERS: sub.includedOrdersQuota,
          CONVERSATIONS: sub.includedConversationsQuota,
          COD_CALLS: sub.includedCallsQuota,
        } as const;
        const limit = quotaMap[requirement.quotaMetric];

        if (limit > 0) {
          const [usageSum] = await tx
            .select({ totalUsed: sql<number>`COALESCE(SUM(${usageRecords.quantity}), 0)::int` })
            .from(usageRecords)
            .where(
              and(
                eq(usageRecords.tenantId, tenantId),
                eq(usageRecords.subscriptionId, sub.subscriptionId),
                eq(usageRecords.metricKey, requirement.quotaMetric),
                gte(usageRecords.recordedAt, sub.currentPeriodStart),
                lte(usageRecords.recordedAt, sub.currentPeriodEnd),
              ),
            );

          const used = usageSum?.totalUsed ?? 0;
          const allowOverage =
            requirement.quotaMetric === 'ORDERS' && sub.overagePerOrderMinor > 0;
          if (!allowOverage && used >= limit) {
            throw new DomainException(
              'SUBSCRIPTION_LIMIT_EXCEEDED',
              `Monthly ${requirement.quotaMetric} quota (${limit}) has been exhausted.`,
            );
          }
        }
      }

      return true;
    });
  }
}
