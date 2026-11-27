import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_CURRENCY } from '@operix/config';
import type {
  ClientProfitabilityDto,
  FinanceAgingBucketDto,
  FinanceOverviewDto,
  ProfitabilityQueryDto,
} from '@operix/contracts';
import { and, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { buildPaginationMeta, buildSearchPattern } from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import {
  employees,
  expenses,
  financialAdjustments,
  invoices,
  payments,
  plans,
  salaryRecords,
  staffClientAssignments,
  subscriptions,
  tenants,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';

const DEFAULT_STAFF_COST_ALLOCATION_MINOR = 180_000;

@Injectable()
export class FinanceOverviewService {
  constructor(@Inject(TenantDbService) private readonly tenantDb: TenantDbService) {}

  async getOverview(): Promise<FinanceOverviewDto> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const now = new Date();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;

      const [subAgg] = await tx
        .select({
          mrrMinor: sql<number>`COALESCE(SUM(${plans.monthlyPriceMinor}), 0)::bigint`,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(inArray(subscriptions.status, ['ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE']));

      const invRows = await tx
        .select({
          id: invoices.id,
          status: invoices.status,
          totalMinor: invoices.totalMinor,
          amountPaidMinor: invoices.amountPaidMinor,
          dueAt: invoices.dueAt,
          issuedAt: invoices.issuedAt,
          createdAt: invoices.createdAt,
        })
        .from(invoices)
        .where(inArray(invoices.status, ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE', 'PAID']));

      const adjRows = await tx
        .select({
          invoiceId: financialAdjustments.invoiceId,
          adjustmentType: financialAdjustments.adjustmentType,
          amountMinor: financialAdjustments.amountMinor,
        })
        .from(financialAdjustments);

      const adjByInv = new Map<string, { credits: number; debits: number }>();
      for (const a of adjRows) {
        const cur = adjByInv.get(a.invoiceId) ?? { credits: 0, debits: 0 };
        if (a.adjustmentType === 'DEBIT_NOTE') {
          cur.debits += Number(a.amountMinor);
        } else {
          cur.credits += Number(a.amountMinor);
        }
        adjByInv.set(a.invoiceId, cur);
      }

      const buckets: Record<'CURRENT' | '0_15_DAYS' | '16_30_DAYS' | 'OVER_30_DAYS', FinanceAgingBucketDto> = {
        CURRENT: { bucket: 'CURRENT', label: 'Current (Not Yet Due)', invoiceCount: 0, amountMinor: 0 },
        '0_15_DAYS': { bucket: '0_15_DAYS', label: '0–15 Days Past Due', invoiceCount: 0, amountMinor: 0 },
        '16_30_DAYS': { bucket: '16_30_DAYS', label: '16–30 Days Past Due', invoiceCount: 0, amountMinor: 0 },
        OVER_30_DAYS: { bucket: 'OVER_30_DAYS', label: '30+ Days Past Due', invoiceCount: 0, amountMinor: 0 },
      };

      let receivablesMinor = 0;
      let invoicedThisMonthMinor = 0;

      for (const inv of invRows) {
        const adj = adjByInv.get(inv.id) ?? { credits: 0, debits: 0 };
        const netTotal = Math.max(0, Number(inv.totalMinor) + adj.debits - adj.credits);
        const balance = Math.max(0, netTotal - Number(inv.amountPaidMinor));

        const invDate = inv.issuedAt ?? inv.createdAt;
        if (invDate >= monthStart) {
          invoicedThisMonthMinor += netTotal;
        }

        if (inv.status !== 'PAID' && balance > 0) {
          receivablesMinor += balance;
          const daysPastDue = Math.floor((now.getTime() - inv.dueAt.getTime()) / (86400 * 1000));
          const key: keyof typeof buckets =
            daysPastDue <= 0
              ? 'CURRENT'
              : daysPastDue <= 15
                ? '0_15_DAYS'
                : daysPastDue <= 30
                  ? '16_30_DAYS'
                  : 'OVER_30_DAYS';
          buckets[key].invoiceCount += 1;
          buckets[key].amountMinor += balance;
        }
      }

      const [payAgg] = await tx
        .select({
          collectedThisMonthMinor: sql<number>`COALESCE(SUM(${payments.amountMinor}) FILTER (WHERE ${payments.status} = 'VALIDATED' AND COALESCE(${payments.paidAt}, ${payments.createdAt}) >= ${monthStart}), 0)::bigint`,
          pendingCount: sql<number>`COUNT(*) FILTER (WHERE ${payments.status} = 'PENDING')::int`,
          unknownCount: sql<number>`COUNT(*) FILTER (WHERE ${payments.status} = 'UNKNOWN')::int`,
        })
        .from(payments);

      const [expAgg] = await tx
        .select({
          expensesThisMonthMinor: sql<number>`COALESCE(SUM(${expenses.amountMinor}), 0)::bigint`,
        })
        .from(expenses)
        .where(
          and(
            inArray(expenses.status, ['APPROVED', 'PAID']),
            sql`${expenses.incurredOn} >= ${monthKey}::date`,
          ),
        );

      const [salAgg] = await tx
        .select({
          payrollThisMonthMinor: sql<number>`COALESCE(SUM(${salaryRecords.netPayMinor}), 0)::bigint`,
        })
        .from(salaryRecords)
        .where(
          and(
            inArray(salaryRecords.status, ['APPROVED', 'PAID']),
            eq(salaryRecords.periodMonth, monthKey),
          ),
        );

      const mrrMinor = Number(subAgg?.mrrMinor ?? 0);
      const collectedThisMonthMinor = Number(payAgg?.collectedThisMonthMinor ?? 0);
      const netCollectionRatePercent =
        invoicedThisMonthMinor > 0
          ? Math.min(100, Math.round((collectedThisMonthMinor / invoicedThisMonthMinor) * 1000) / 10)
          : collectedThisMonthMinor > 0
            ? 100
            : 0;

      return {
        currency: DEFAULT_CURRENCY,
        scopeNote: 'Operix SaaS Subscription Billing & Corporate Finance (Strictly Excludes Seller COD)',
        mrrMinor,
        arrMinor: mrrMinor * 12,
        receivablesMinor,
        collectedThisMonthMinor,
        invoicedThisMonthMinor,
        expensesThisMonthMinor: Number(expAgg?.expensesThisMonthMinor ?? 0),
        payrollThisMonthMinor: Number(salAgg?.payrollThisMonthMinor ?? 0),
        netCollectionRatePercent,
        pendingManualPaymentsCount: Number(payAgg?.pendingCount ?? 0),
        unknownPaymentsCount: Number(payAgg?.unknownCount ?? 0),
        agingBuckets: Object.values(buckets),
      };
    });
  }

  async getClientProfitability(
    query: ProfitabilityQueryDto = { page: 1, limit: 20, sortOrder: 'desc' },
  ): Promise<PaginatedResult<ClientProfitabilityDto>> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const tenantFilters: SQL[] = [];
      if (query.tenantId) {
        tenantFilters.push(eq(tenants.id, query.tenantId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        tenantFilters.push(or(ilike(tenants.name, pattern), ilike(plans.name, pattern))!);
      }

      const tenantRows = await tx
        .select({
          tenantId: tenants.id,
          tenantName: tenants.name,
          planName: plans.name,
          subscriptionStatus: subscriptions.status,
          monthlyPriceMinor: plans.monthlyPriceMinor,
        })
        .from(tenants)
        .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
        .leftJoin(plans, eq(plans.id, subscriptions.planId))
        .where(tenantFilters.length > 0 ? and(...tenantFilters) : undefined);

      const invoiceAggRows = await tx
        .select({
          tenantId: invoices.tenantId,
          invoicedMinor: sql<number>`COALESCE(SUM(${invoices.totalMinor}) FILTER (WHERE ${invoices.status} <> 'DRAFT' AND ${invoices.status} <> 'VOIDED'), 0)::bigint`,
          collectedMinor: sql<number>`COALESCE(SUM(${invoices.amountPaidMinor}) FILTER (WHERE ${invoices.status} <> 'VOIDED'), 0)::bigint`,
        })
        .from(invoices)
        .groupBy(invoices.tenantId);

      const expenseAggRows = await tx
        .select({
          tenantId: expenses.allocatedTenantId,
          directMinor: sql<number>`COALESCE(SUM(${expenses.amountMinor}), 0)::bigint`,
        })
        .from(expenses)
        .where(
          and(
            inArray(expenses.status, ['APPROVED', 'PAID']),
            sql`${expenses.allocatedTenantId} IS NOT NULL`,
          ),
        )
        .groupBy(expenses.allocatedTenantId);

      const assignmentRows = await tx
        .select({
          tenantId: staffClientAssignments.tenantId,
          userId: staffClientAssignments.userId,
        })
        .from(staffClientAssignments)
        .where(eq(staffClientAssignments.isActive, true));

      const staffCountByUser = new Map<string, number>();
      const usersByTenant = new Map<string, Set<string>>();
      for (const a of assignmentRows) {
        staffCountByUser.set(a.userId, (staffCountByUser.get(a.userId) ?? 0) + 1);
        const set = usersByTenant.get(a.tenantId) ?? new Set<string>();
        set.add(a.userId);
        usersByTenant.set(a.tenantId, set);
      }

      const empSalaryRows = await tx
        .select({
          userId: employees.userId,
          netPayMinor: salaryRecords.netPayMinor,
        })
        .from(salaryRecords)
        .innerJoin(employees, eq(employees.id, salaryRecords.employeeId))
        .where(inArray(salaryRecords.status, ['APPROVED', 'PAID']));

      const salaryByUser = new Map<string, number>();
      for (const s of empSalaryRows) {
        salaryByUser.set(s.userId, Number(s.netPayMinor));
      }

      const invMap = new Map(invoiceAggRows.map((i) => [i.tenantId, i]));
      const expMap = new Map(
        expenseAggRows
          .filter((e): e is { tenantId: string; directMinor: number } => Boolean(e.tenantId))
          .map((e) => [e.tenantId, Number(e.directMinor)]),
      );

      const seenTenantIds = new Set<string>();
      const results: ClientProfitabilityDto[] = [];

      for (const row of tenantRows) {
        if (seenTenantIds.has(row.tenantId)) continue;
        seenTenantIds.add(row.tenantId);

        const activeSub =
          row.subscriptionStatus &&
          ['ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE'].includes(row.subscriptionStatus);
        const saasMrrMinor = activeSub ? Number(row.monthlyPriceMinor ?? 0) : 0;
        const inv = invMap.get(row.tenantId);
        const saasInvoicedMinor = Number(inv?.invoicedMinor ?? 0);
        const saasCollectedMinor = Number(inv?.collectedMinor ?? 0);
        const effectiveRevenueMinor = Math.max(saasInvoicedMinor, saasMrrMinor);

        const assignedUsers = usersByTenant.get(row.tenantId) ?? new Set<string>();
        let allocatedStaffCostMinor = 0;
        for (const uid of assignedUsers) {
          const splitDivisor = Math.max(1, staffCountByUser.get(uid) ?? 1);
          const empSalary = salaryByUser.get(uid);
          allocatedStaffCostMinor += Math.round(
            (empSalary ?? DEFAULT_STAFF_COST_ALLOCATION_MINOR) / splitDivisor,
          );
        }

        const directExpensesMinor = expMap.get(row.tenantId) ?? 0;
        const netContributionMinor =
          effectiveRevenueMinor - allocatedStaffCostMinor - directExpensesMinor;
        const marginPercent =
          effectiveRevenueMinor > 0
            ? Math.round((netContributionMinor / effectiveRevenueMinor) * 1000) / 10
            : 0;

        results.push({
          tenantId: row.tenantId,
          tenantName: row.tenantName,
          planName: row.planName ?? null,
          subscriptionStatus: row.subscriptionStatus ?? null,
          saasMrrMinor,
          saasInvoicedMinor,
          saasCollectedMinor,
          allocatedStaffCostMinor,
          directExpensesMinor,
          netContributionMinor,
          marginPercent,
          assignedStaffCount: assignedUsers.size,
        });
      }

      const sortDir = query.sortOrder === 'asc' ? 1 : -1;
      const sortBy = query.sortBy ?? 'netContributionMinor';
      results.sort((a, b) => {
        switch (sortBy) {
          case 'tenantName':
            return sortDir * a.tenantName.localeCompare(b.tenantName);
          case 'saasMrrMinor':
            return sortDir * (a.saasMrrMinor - b.saasMrrMinor);
          case 'saasInvoicedMinor':
            return sortDir * (a.saasInvoicedMinor - b.saasInvoicedMinor);
          case 'saasCollectedMinor':
            return sortDir * (a.saasCollectedMinor - b.saasCollectedMinor);
          case 'allocatedStaffCostMinor':
            return sortDir * (a.allocatedStaffCostMinor - b.allocatedStaffCostMinor);
          case 'directExpensesMinor':
            return sortDir * (a.directExpensesMinor - b.directExpensesMinor);
          case 'marginPercent':
            return sortDir * (a.marginPercent - b.marginPercent);
          case 'assignedStaffCount':
            return sortDir * (a.assignedStaffCount - b.assignedStaffCount);
          case 'netContributionMinor':
          default:
            return sortDir * (a.netContributionMinor - b.netContributionMinor);
        }
      });

      const total = results.length;
      const offset = (query.page - 1) * query.limit;
      const pageItems = results.slice(offset, offset + query.limit);

      return new PaginatedResult(pageItems, buildPaginationMeta(query.page, query.limit, total));
    });
  }
}
