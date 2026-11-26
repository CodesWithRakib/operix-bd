import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_TIMEZONE } from '@operix/config';
import {
  buildReportDataCompleteness,
  computeClientGrossContributionMinor,
  computeCodConfirmationRate,
  computeDeliverySuccessRate,
  computeRepeatCustomerRate,
  isValidIanaTimezone,
  type ReportDataCompletenessDto,
  type ReportGroupBy,
  resolveReportUtcWindow,
} from '@operix/contracts';
import { eq, sql, type SQL } from 'drizzle-orm';
import { tenants } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';

@Injectable()
export class KpiDefinitionsService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async resolveTenantTimezone(tenantId: string | null, overrideTimezone?: string): Promise<string> {
    if (overrideTimezone && isValidIanaTimezone(overrideTimezone)) {
      return overrideTimezone;
    }
    if (!tenantId) {
      return DEFAULT_TIMEZONE;
    }
    const row = await this.tenantDb.withSystemBypass(async (tx) => {
      const [found] = await tx
        .select({ timezone: tenants.timezone })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      return found;
    });
    return row?.timezone && isValidIanaTimezone(row.timezone) ? row.timezone : DEFAULT_TIMEZONE;
  }

  async resolveTenantTimezoneInTx(
    tx: OperixTx,
    tenantId: string | null,
    overrideTimezone?: string,
  ): Promise<string> {
    if (overrideTimezone && isValidIanaTimezone(overrideTimezone)) {
      return overrideTimezone;
    }
    if (!tenantId) {
      return DEFAULT_TIMEZONE;
    }
    const [found] = await tx
      .select({ timezone: tenants.timezone })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    return found?.timezone && isValidIanaTimezone(found.timezone) ? found.timezone : DEFAULT_TIMEZONE;
  }

  resolveWindow(input: {
    dateFrom?: string;
    dateTo?: string;
    timezone?: string;
    now?: Date;
  }) {
    return resolveReportUtcWindow(input);
  }

  bucketExpression(timestampCol: SQL | unknown, timezone: string, groupBy: ReportGroupBy) {
    const expr =
      groupBy === 'month'
        ? sql<string>`to_char(date_trunc('month', ${timestampCol} AT TIME ZONE ${timezone}), 'YYYY-MM')`
        : groupBy === 'week'
          ? sql<string>`to_char(date_trunc('week', ${timestampCol} AT TIME ZONE ${timezone})::date, 'YYYY-MM-DD')`
          : sql<string>`to_char((${timestampCol} AT TIME ZONE ${timezone})::date, 'YYYY-MM-DD')`;
    return {
      selectCol: sql<string>`(${expr})`.as('bucket_date'),
      groupCol: sql.raw('"bucket_date"'),
    };
  }

  computeCodConfirmationRate(confirmedCount: number, totalCompletedCount: number): number {
    return computeCodConfirmationRate(confirmedCount, totalCompletedCount);
  }

  computeDeliverySuccessRate(delivered: number, returned: number): number {
    return computeDeliverySuccessRate({ delivered, returned });
  }

  computeRepeatCustomerRate(repeatOrderingCustomers: number, totalOrderingCustomers: number): number {
    return computeRepeatCustomerRate(repeatOrderingCustomers, totalOrderingCustomers);
  }

  computeClientGrossContributionMinor(input: {
    invoicedSaasRevenueMinor: number;
    allocatedStaffCostMinor: number;
    directExpensesMinor: number;
  }): number {
    return computeClientGrossContributionMinor(input);
  }

  buildDataCompleteness(unknownShipments: number, pendingCourierSync: number): ReportDataCompletenessDto {
    return buildReportDataCompleteness({ unknownShipments, pendingCourierSync });
  }
}
