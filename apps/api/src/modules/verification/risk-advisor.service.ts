import { Injectable } from '@nestjs/common';
import {
  containsProhibitedAdvisoryLabel,
  type AdvisoryRiskFlagDto,
} from '@operix/contracts';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { ORDER_DUPLICATE_WINDOW_HOURS } from '@operix/config';
import { customers, orders } from '../../core/database/schema/index.js';
import type { OperixTx } from '../../core/database/tenant-db.service.js';

export interface EvaluateRiskInput {
  rtoCount: number;
  recentUnverifiedOrderCount: number;
  district: string;
  area: string;
  addressLine: string;
}

/**
 * Computes strictly factual, non-punitive advisory delivery indicators for COD verification agents.
 * Never labels buyers as fraudulent or blacklisted (MOD-005 / REQ-029).
 */
export function evaluateAdvisoryRiskFlags(input: EvaluateRiskInput): AdvisoryRiskFlagDto[] {
  const flags: AdvisoryRiskFlagDto[] = [];

  if (input.rtoCount > 0) {
    flags.push({
      code: 'PRIOR_RTO_HISTORY',
      severity: 'ATTENTION',
      label: 'Previous RTO parcel history',
      evidence: `${input.rtoCount} previous RTO parcel(s) recorded on customer profile`,
    });
  }

  if (input.recentUnverifiedOrderCount >= 2) {
    flags.push({
      code: 'RECENT_DUPLICATE_ORDER',
      severity: 'ATTENTION',
      label: 'Multiple recent unverified COD orders',
      evidence: `${input.recentUnverifiedOrderCount} active unverified order(s) placed in the last 24 hours`,
    });
  }

  const trimmedAddress = input.addressLine.trim();
  if (!input.district.trim() || !input.area.trim() || trimmedAddress.length < 10) {
    flags.push({
      code: 'INCOMPLETE_ADDRESS',
      severity: 'INFO',
      label: 'Short delivery address detail',
      evidence:
        'Address line is under 10 characters; confirm house number, road, or landmark during verification',
    });
  }

  return flags.filter(
    (f) => !containsProhibitedAdvisoryLabel(`${f.label} ${f.evidence}`),
  );
}

@Injectable()
export class RiskAdvisorService {
  async computeForOrderInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      customerId: string;
      district: string;
      area: string;
      addressLine: string;
    },
  ): Promise<AdvisoryRiskFlagDto[]> {
    const [customerRow] = await tx
      .select({ rtoCount: customers.rtoCount })
      .from(customers)
      .where(and(eq(customers.tenantId, input.tenantId), eq(customers.id, input.customerId)))
      .limit(1);

    const windowStart = new Date(Date.now() - ORDER_DUPLICATE_WINDOW_HOURS * 60 * 60 * 1000);
    const [recentAgg] = await tx
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, input.tenantId),
          eq(orders.customerId, input.customerId),
          inArray(orders.status, ['PENDING_VERIFICATION', 'DRAFT', 'ON_HOLD']),
          gte(orders.createdAt, windowStart),
        ),
      );

    return evaluateAdvisoryRiskFlags({
      rtoCount: customerRow?.rtoCount ?? 0,
      recentUnverifiedOrderCount: recentAgg?.count ?? 0,
      district: input.district,
      area: input.area,
      addressLine: input.addressLine,
    });
  }
}
