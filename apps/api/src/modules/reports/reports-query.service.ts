import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_CURRENCY } from '@operix/config';
import type {
  PermissionKey,
  ReportAlertItemDto,
  ReportBreakdownItemDto,
  ReportDataCompletenessDto,
  ReportKey,
  ReportKpiCardDto,
  ReportPayloadDto,
  ReportQueryDto,
  ReportTimeBucketDto,
} from '@operix/contracts';
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  attendanceRecords,
  clientApprovals,
  conversations,
  courierProviders,
  courierSettlements,
  employees,
  expenses,
  invoices,
  orders,
  plans,
  qaReviews,
  returnRequests,
  salaryRecords,
  shipments,
  slaEvents,
  staffClientAssignments,
  subscriptions,
  tasks,
  tenants,
  usageRecords,
  users,
  verificationTasks,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { KpiDefinitionsService } from './kpi-definitions.service.js';

function formatBdtMinor(minor: number): string {
  const neg = minor < 0;
  const absBdt = Math.abs(minor) / 100;
  const formatted = absBdt.toLocaleString('en-US', {
    minimumFractionDigits: absBdt % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${neg ? '-' : ''}৳ ${formatted}`;
}

@Injectable()
export class ReportsQueryService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(KpiDefinitionsService) private readonly kpis: KpiDefinitionsService,
  ) {}

  assertCanReadReport(
    principal: AuthenticatedPrincipal,
    reportKey: ReportKey,
    tenantId: string | null,
  ): {
    isPlatformStaff: boolean;
    isGlobalAdmin: boolean;
    ownOnlyUserId: string | null;
  } {
    const isPlatformStaff =
      principal.isPlatformStaff && principal.roles.some((r) => r.roleCategory === 'PLATFORM');
    const isGlobalAdmin = principal.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' ||
          r.roleCode === 'PLATFORM_ADMIN' ||
          r.roleCode === 'FINANCE_MANAGER'),
    );

    if (!isPlatformStaff && (reportKey === 'staff' || reportKey === 'finance')) {
      throw new DomainException(
        'PERMISSION_DENIED',
        `Client accounts are not permitted to access Operix internal ${reportKey} reports.`,
      );
    }

    const requiredPerm: PermissionKey =
      reportKey === 'finance' ? 'reports.finance.read' : 'reports.operations.read';
    const scope = principal.effectivePermissions.get(requiredPerm);
    if (!scope) {
      throw new DomainException(
        'PERMISSION_DENIED',
        `Missing required permission: ${requiredPerm}`,
      );
    }

    if (!tenantId && !isGlobalAdmin && scope !== 'GLOBAL') {
      throw new DomainException(
        'TENANT_SCOPE_VIOLATION',
        'Active client workspace header (X-Tenant-Id) is required.',
      );
    }

    const ownOnlyUserId = scope === 'OWN' ? principal.userId : null;
    return { isPlatformStaff, isGlobalAdmin, ownOnlyUserId };
  }

  async getReport(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    reportKey: ReportKey;
    query: ReportQueryDto;
  }): Promise<ReportPayloadDto> {
    const { isPlatformStaff, ownOnlyUserId } = this.assertCanReadReport(
      input.principal,
      input.reportKey,
      input.tenantId,
    );

    const resolvedTz = await this.kpis.resolveTenantTimezone(input.tenantId, input.query.timezone);
    const window = this.kpis.resolveWindow({
      dateFrom: input.query.dateFrom,
      dateTo: input.query.dateTo,
      timezone: resolvedTz,
    });

    if (input.reportKey === 'staff') {
      return this.buildStaffReport({
        tenantId: input.tenantId,
        ownOnlyUserId,
        window,
        groupBy: input.query.groupBy,
      });
    }

    if (input.reportKey === 'finance') {
      return this.buildFinanceReport({
        tenantId: input.tenantId,
        isPlatformStaff,
        window,
        groupBy: input.query.groupBy,
      });
    }

    const runner = async (tx: OperixTx): Promise<ReportPayloadDto> => {
      const completeness = await this.computeCompletenessInTx(tx, input.tenantId);

      if (input.reportKey === 'orders') {
        return this.buildOrdersReportInTx(tx, {
          tenantId: input.tenantId,
          ownOnlyUserId,
          window,
          groupBy: input.query.groupBy,
          completeness,
        });
      }

      if (input.reportKey === 'courier') {
        return this.buildCourierReportInTx(tx, {
          tenantId: input.tenantId,
          window,
          groupBy: input.query.groupBy,
          completeness,
        });
      }

      if (input.reportKey === 'clients') {
        return this.buildClientsReportInTx(tx, {
          tenantId: input.tenantId,
          window,
          groupBy: input.query.groupBy,
          completeness,
        });
      }

      return this.buildOperationsReportInTx(tx, {
        tenantId: input.tenantId,
        ownOnlyUserId,
        window,
        groupBy: input.query.groupBy,
        completeness,
      });
    };

    return input.tenantId
      ? this.tenantDb.withTenant(input.tenantId, runner)
      : this.tenantDb.withPlatformScope(runner);
  }

  private async computeCompletenessInTx(
    tx: OperixTx,
    tenantId: string | null,
  ): Promise<ReportDataCompletenessDto> {
    const staleThreshold = new Date(Date.now() - 6 * 3600 * 1000);
    const tenantFilter = tenantId ? eq(shipments.tenantId, tenantId) : sql`TRUE`;

    const [row] = await tx
      .select({
        unknownCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'UNKNOWN')::int`,
        staleCount: sql<number>`COUNT(*) FILTER (
          WHERE ${shipments.status} IN ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY')
            AND (${shipments.lastSyncedAt} IS NULL OR ${shipments.lastSyncedAt} < ${staleThreshold})
        )::int`,
      })
      .from(shipments)
      .where(tenantFilter);

    return this.kpis.buildDataCompleteness(
      Number(row?.unknownCount ?? 0),
      Number(row?.staleCount ?? 0),
    );
  }

  private async buildOperationsReportInTx(
    tx: OperixTx,
    ctx: {
      tenantId: string | null;
      ownOnlyUserId: string | null;
      window: ReturnType<KpiDefinitionsService['resolveWindow']>;
      groupBy: ReportQueryDto['groupBy'];
      completeness: ReportDataCompletenessDto;
    },
  ): Promise<ReportPayloadDto> {
    const { startUtc, endUtc, timezone, dateFrom, dateTo } = ctx.window;

    const orderConditions = [gte(orders.createdAt, startUtc), lte(orders.createdAt, endUtc)];
    if (ctx.tenantId) orderConditions.push(eq(orders.tenantId, ctx.tenantId));
    if (ctx.ownOnlyUserId) orderConditions.push(eq(orders.assignedUserId, ctx.ownOnlyUserId));

    const [orderStats] = await tx
      .select({
        totalOrders: sql<number>`COUNT(*)::int`,
        gmvMinor: sql<number>`COALESCE(SUM(${orders.totalMinor}) FILTER (WHERE ${orders.status} <> 'CANCELLED'), 0)::bigint`,
        codPendingCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'PENDING_VERIFICATION')::int`,
        cancelledCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'CANCELLED')::int`,
      })
      .from(orders)
      .where(and(...orderConditions));

    const codConditions = [
      gte(verificationTasks.createdAt, startUtc),
      lte(verificationTasks.createdAt, endUtc),
    ];
    if (ctx.tenantId) codConditions.push(eq(verificationTasks.tenantId, ctx.tenantId));
    if (ctx.ownOnlyUserId) codConditions.push(eq(verificationTasks.assignedUserId, ctx.ownOnlyUserId));

    const [codStats] = await tx
      .select({
        confirmedCount: sql<number>`COUNT(*) FILTER (WHERE ${verificationTasks.status} = 'CONFIRMED')::int`,
        completedCount: sql<number>`COUNT(*) FILTER (WHERE ${verificationTasks.status} IN ('CONFIRMED', 'CANCELLED'))::int`,
        escalatedCount: sql<number>`COUNT(*) FILTER (WHERE ${verificationTasks.status} = 'ESCALATED')::int`,
      })
      .from(verificationTasks)
      .where(and(...codConditions));

    const shipmentConditions = [
      gte(shipments.createdAt, startUtc),
      lte(shipments.createdAt, endUtc),
    ];
    if (ctx.tenantId) shipmentConditions.push(eq(shipments.tenantId, ctx.tenantId));

    const [shipStats] = await tx
      .select({
        deliveredCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'DELIVERED')::int`,
        returnedCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'RETURNED')::int`,
        inTransitCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} IN ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'))::int`,
        unknownCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'UNKNOWN')::int`,
      })
      .from(shipments)
      .where(and(...shipmentConditions));

    const convConditions = [
      gte(conversations.createdAt, startUtc),
      lte(conversations.createdAt, endUtc),
    ];
    if (ctx.tenantId) convConditions.push(eq(conversations.tenantId, ctx.tenantId));
    if (ctx.ownOnlyUserId) convConditions.push(eq(conversations.assignedUserId, ctx.ownOnlyUserId));

    const [convStats] = await tx
      .select({
        totalConvs: sql<number>`COUNT(*)::int`,
        openConvs: sql<number>`COUNT(*) FILTER (WHERE ${conversations.status} IN ('OPEN', 'PENDING'))::int`,
        avgFrtMin: sql<number>`COALESCE(ROUND(AVG(GREATEST(0, EXTRACT(EPOCH FROM (${conversations.firstResponseAt} - ${conversations.createdAt})) / 60.0)) FILTER (WHERE ${conversations.firstResponseAt} IS NOT NULL))::int, 0)`,
      })
      .from(conversations)
      .where(and(...convConditions));

    const slaConditions = [gte(slaEvents.occurredAt, startUtc), lte(slaEvents.occurredAt, endUtc)];
    if (ctx.tenantId) slaConditions.push(eq(slaEvents.tenantId, ctx.tenantId));

    const [slaStats] = await tx
      .select({
        metCount: sql<number>`COUNT(*) FILTER (WHERE ${slaEvents.eventType} = 'MET')::int`,
        breachedCount: sql<number>`COUNT(*) FILTER (WHERE ${slaEvents.eventType} = 'BREACHED')::int`,
        warningCount: sql<number>`COUNT(*) FILTER (WHERE ${slaEvents.eventType} = 'WARNING')::int`,
      })
      .from(slaEvents)
      .where(and(...slaConditions));

    const qaConditions = [gte(qaReviews.createdAt, startUtc), lte(qaReviews.createdAt, endUtc)];
    if (ctx.tenantId) qaConditions.push(eq(qaReviews.tenantId, ctx.tenantId));
    if (ctx.ownOnlyUserId) qaConditions.push(eq(qaReviews.reviewedUserId, ctx.ownOnlyUserId));

    const [qaStats] = await tx
      .select({
        avgScore: sql<number>`COALESCE(ROUND(AVG(${qaReviews.totalScore}))::int, 0)`,
        totalReviews: sql<number>`COUNT(*)::int`,
      })
      .from(qaReviews)
      .where(and(...qaConditions));

    const [approvalRow] = await tx
      .select({
        pendingCount: sql<number>`COUNT(*)::int`,
      })
      .from(clientApprovals)
      .where(
        and(
          ctx.tenantId ? eq(clientApprovals.tenantId, ctx.tenantId) : sql`TRUE`,
          eq(clientApprovals.status, 'PENDING'),
        ),
      );

    // Time series buckets grouped by tenant timezone
    const orderBucket = this.kpis.bucketExpression(orders.createdAt, timezone, ctx.groupBy);
    const orderBuckets = await tx
      .select({
        bucketDate: orderBucket.selectCol,
        ordersCount: sql<number>`COUNT(*)::int`,
        ordersGmvMinor: sql<number>`COALESCE(SUM(${orders.totalMinor}) FILTER (WHERE ${orders.status} <> 'CANCELLED'), 0)::bigint`,
      })
      .from(orders)
      .where(and(...orderConditions))
      .groupBy(orderBucket.groupCol)
      .orderBy(orderBucket.groupCol);

    const convBucket = this.kpis.bucketExpression(conversations.createdAt, timezone, ctx.groupBy);
    const convBuckets = await tx
      .select({
        bucketDate: convBucket.selectCol,
        conversationsCount: sql<number>`COUNT(*)::int`,
        avgFrtBusinessMinutes: sql<number>`COALESCE(ROUND(AVG(GREATEST(0, EXTRACT(EPOCH FROM (${conversations.firstResponseAt} - ${conversations.createdAt})) / 60.0)) FILTER (WHERE ${conversations.firstResponseAt} IS NOT NULL))::int, 0)`,
      })
      .from(conversations)
      .where(and(...convConditions))
      .groupBy(convBucket.groupCol)
      .orderBy(convBucket.groupCol);

    const shipBucket = this.kpis.bucketExpression(shipments.createdAt, timezone, ctx.groupBy);
    const shipBuckets = await tx
      .select({
        bucketDate: shipBucket.selectCol,
        deliveredCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'DELIVERED')::int`,
        returnedCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'RETURNED')::int`,
      })
      .from(shipments)
      .where(and(...shipmentConditions))
      .groupBy(shipBucket.groupCol)
      .orderBy(shipBucket.groupCol);

    const slaBucket = this.kpis.bucketExpression(slaEvents.occurredAt, timezone, ctx.groupBy);
    const slaBuckets = await tx
      .select({
        bucketDate: slaBucket.selectCol,
        slaMetCount: sql<number>`COUNT(*) FILTER (WHERE ${slaEvents.eventType} = 'MET')::int`,
        slaBreachedCount: sql<number>`COUNT(*) FILTER (WHERE ${slaEvents.eventType} = 'BREACHED')::int`,
      })
      .from(slaEvents)
      .where(and(...slaConditions))
      .groupBy(slaBucket.groupCol)
      .orderBy(slaBucket.groupCol);

    const seriesMap = new Map<string, ReportTimeBucketDto>();
    const ensureBucket = (bucketDate: string): ReportTimeBucketDto => {
      let existing = seriesMap.get(bucketDate);
      if (!existing) {
        existing = {
          bucketDate,
          label: bucketDate,
          ordersCount: 0,
          ordersGmvMinor: 0,
          deliveredCount: 0,
          returnedCount: 0,
          codCollectedMinor: 0,
          conversationsCount: 0,
          avgFrtBusinessMinutes: 0,
          slaMetCount: 0,
          slaBreachedCount: 0,
        };
        seriesMap.set(bucketDate, existing);
      }
      return existing;
    };

    for (const row of orderBuckets) {
      const b = ensureBucket(row.bucketDate);
      b.ordersCount = Number(row.ordersCount);
      b.ordersGmvMinor = Number(row.ordersGmvMinor);
    }
    for (const row of convBuckets) {
      const b = ensureBucket(row.bucketDate);
      b.conversationsCount = Number(row.conversationsCount);
      b.avgFrtBusinessMinutes = Number(row.avgFrtBusinessMinutes);
    }
    for (const row of shipBuckets) {
      const b = ensureBucket(row.bucketDate);
      b.deliveredCount = Number(row.deliveredCount);
      b.returnedCount = Number(row.returnedCount);
    }
    for (const row of slaBuckets) {
      const b = ensureBucket(row.bucketDate);
      b.slaMetCount = Number(row.slaMetCount);
      b.slaBreachedCount = Number(row.slaBreachedCount);
    }

    const series = Array.from(seriesMap.values()).sort((a, b) =>
      a.bucketDate.localeCompare(b.bucketDate),
    );

    const codRate = this.kpis.computeCodConfirmationRate(
      Number(codStats?.confirmedCount ?? 0),
      Number(codStats?.completedCount ?? 0),
    );
    const delivRate = this.kpis.computeDeliverySuccessRate(
      Number(shipStats?.deliveredCount ?? 0),
      Number(shipStats?.returnedCount ?? 0),
    );
    const totalOrders = Number(orderStats?.totalOrders ?? 0);
    const gmvMinor = Number(orderStats?.gmvMinor ?? 0);

    const kpiCards: ReportKpiCardDto[] = [
      {
        key: 'orders_gmv_minor',
        label: 'Seller Merchandise GMV',
        value: gmvMinor,
        unit: 'currency_minor',
        formattedValue: formatBdtMinor(gmvMinor),
        subtitle: `${totalOrders} order(s) (Seller COD/Prepaid, distinct from SaaS revenue)`,
        linkHref: '/app/operations/orders',
      },
      {
        key: 'cod_confirmation_rate',
        label: 'COD Confirmation Rate',
        value: codRate,
        unit: 'percent',
        formattedValue: `${codRate}%`,
        subtitle: `${Number(codStats?.confirmedCount ?? 0)} / ${Number(codStats?.completedCount ?? 0)} verified`,
        linkHref: '/app/operations/verification',
      },
      {
        key: 'delivery_success_rate',
        label: 'Delivery Success Rate',
        value: delivRate,
        unit: 'percent',
        formattedValue: `${delivRate}%`,
        subtitle: `${Number(shipStats?.deliveredCount ?? 0)} delivered · ${Number(shipStats?.returnedCount ?? 0)} returned`,
        linkHref: '/app/operations/courier',
      },
      {
        key: 'avg_frt_minutes',
        label: 'Avg First Response Time',
        value: Number(convStats?.avgFrtMin ?? 0),
        unit: 'minutes',
        formattedValue: `${Number(convStats?.avgFrtMin ?? 0)} min`,
        subtitle: `${Number(convStats?.openConvs ?? 0)} open of ${Number(convStats?.totalConvs ?? 0)} thread(s)`,
        linkHref: '/app/inbox/all',
      },
    ];

    const alerts: ReportAlertItemDto[] = [];
    if (ctx.completeness.unknownShipments > 0 || ctx.completeness.pendingCourierSync > 0) {
      alerts.push({
        severity: 'warning',
        title: 'Unverified Courier Shipments',
        detail: ctx.completeness.warnings.join(' '),
        href: '/app/operations/courier',
      });
    }
    if (Number(orderStats?.codPendingCount ?? 0) > 0 || Number(codStats?.escalatedCount ?? 0) > 0) {
      alerts.push({
        severity: 'info',
        title: 'COD Verification Attention Needed',
        detail: `${Number(orderStats?.codPendingCount ?? 0)} order(s) awaiting verification, ${Number(codStats?.escalatedCount ?? 0)} escalated.`,
        href: '/app/operations/verification',
      });
    }
    if (Number(slaStats?.breachedCount ?? 0) > 0 || Number(slaStats?.warningCount ?? 0) > 0) {
      alerts.push({
        severity: 'danger',
        title: 'SLA Threshold Warnings & Breaches',
        detail: `${Number(slaStats?.breachedCount ?? 0)} breach(es) and ${Number(slaStats?.warningCount ?? 0)} warning(s) logged in period.`,
        href: '/app/quality/sla',
      });
    }
    if (Number(approvalRow?.pendingCount ?? 0) > 0) {
      alerts.push({
        severity: 'info',
        title: 'Pending Client Approvals',
        detail: `${Number(approvalRow?.pendingCount ?? 0)} approval request(s) awaiting seller sign-off.`,
        href: '/portal/orders',
      });
    }

    const breakdown: ReportBreakdownItemDto[] = [
      {
        key: 'qa_avg',
        label: 'Average QA Audit Score',
        count: Number(qaStats?.totalReviews ?? 0),
        ratePercent: Number(qaStats?.avgScore ?? 0),
      },
      {
        key: 'sla_met',
        label: 'SLA Met Events',
        count: Number(slaStats?.metCount ?? 0),
        secondaryCount: Number(slaStats?.breachedCount ?? 0),
      },
      {
        key: 'shipments_in_transit',
        label: 'Active In-Transit Shipments (Excluded from Delivery %)',
        count: Number(shipStats?.inTransitCount ?? 0),
      },
      {
        key: 'shipments_unknown',
        label: 'UNKNOWN Courier Shipments',
        count: Number(shipStats?.unknownCount ?? 0),
      },
    ];

    return {
      reportKey: 'operations',
      dateFrom,
      dateTo,
      groupBy: ctx.groupBy,
      timezone,
      currency: DEFAULT_CURRENCY,
      scopeLabel: 'Seller Merchandise & Operational Metrics (Excludes Operix SaaS Revenue)',
      isPlatformInternal: false,
      kpis: kpiCards,
      series,
      breakdown,
      secondaryBreakdown: [],
      alerts,
      dataCompleteness: ctx.completeness,
    };
  }

  private async buildOrdersReportInTx(
    tx: OperixTx,
    ctx: {
      tenantId: string | null;
      ownOnlyUserId: string | null;
      window: ReturnType<KpiDefinitionsService['resolveWindow']>;
      groupBy: ReportQueryDto['groupBy'];
      completeness: ReportDataCompletenessDto;
    },
  ): Promise<ReportPayloadDto> {
    const { startUtc, endUtc, timezone, dateFrom, dateTo } = ctx.window;
    const baseConditions = [gte(orders.createdAt, startUtc), lte(orders.createdAt, endUtc)];
    if (ctx.tenantId) baseConditions.push(eq(orders.tenantId, ctx.tenantId));
    if (ctx.ownOnlyUserId) baseConditions.push(eq(orders.assignedUserId, ctx.ownOnlyUserId));

    const [summary] = await tx
      .select({
        totalOrders: sql<number>`COUNT(*)::int`,
        gmvMinor: sql<number>`COALESCE(SUM(${orders.totalMinor}) FILTER (WHERE ${orders.status} <> 'CANCELLED'), 0)::bigint`,
        codCollectibleMinor: sql<number>`COALESCE(SUM(${orders.codCollectibleMinor}) FILTER (WHERE ${orders.status} <> 'CANCELLED'), 0)::bigint`,
        cancelledCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'CANCELLED')::int`,
      })
      .from(orders)
      .where(and(...baseConditions));

    const customerOrderCounts = await tx
      .select({
        customerId: orders.customerId,
        orderCount: sql<number>`COUNT(*)::int`,
      })
      .from(orders)
      .where(and(...baseConditions, sql`${orders.status} <> 'CANCELLED'`))
      .groupBy(orders.customerId);

    const repeatCount = customerOrderCounts.filter((c) => Number(c.orderCount) >= 2).length;
    const repeatRate = this.kpis.computeRepeatCustomerRate(repeatCount, customerOrderCounts.length);

    const byStatus = await tx
      .select({
        status: orders.status,
        count: sql<number>`COUNT(*)::int`,
        amountMinor: sql<number>`COALESCE(SUM(${orders.totalMinor}), 0)::bigint`,
      })
      .from(orders)
      .where(and(...baseConditions))
      .groupBy(orders.status);

    const byChannel = await tx
      .select({
        channel: sql<string>`COALESCE(${orders.sourceChannel}::text, 'MANUAL')`.as('channel_label'),
        count: sql<number>`COUNT(*)::int`,
        amountMinor: sql<number>`COALESCE(SUM(${orders.totalMinor}), 0)::bigint`,
      })
      .from(orders)
      .where(and(...baseConditions))
      .groupBy(sql.raw('"channel_label"'));

    const orderBucket = this.kpis.bucketExpression(orders.createdAt, timezone, ctx.groupBy);
    const bucketRows = await tx
      .select({
        bucketDate: orderBucket.selectCol,
        ordersCount: sql<number>`COUNT(*)::int`,
        ordersGmvMinor: sql<number>`COALESCE(SUM(${orders.totalMinor}) FILTER (WHERE ${orders.status} <> 'CANCELLED'), 0)::bigint`,
        deliveredCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} = 'DELIVERED')::int`,
        returnedCount: sql<number>`COUNT(*) FILTER (WHERE ${orders.status} IN ('RETURNED', 'RETURN_REQUESTED'))::int`,
      })
      .from(orders)
      .where(and(...baseConditions))
      .groupBy(orderBucket.groupCol)
      .orderBy(orderBucket.groupCol);

    const gmvMinor = Number(summary?.gmvMinor ?? 0);
    const codMinor = Number(summary?.codCollectibleMinor ?? 0);
    const totalOrders = Number(summary?.totalOrders ?? 0);

    return {
      reportKey: 'orders',
      dateFrom,
      dateTo,
      groupBy: ctx.groupBy,
      timezone,
      currency: DEFAULT_CURRENCY,
      scopeLabel: 'Seller Merchandise Orders & Channel Mix (COD Separate from SaaS Revenue)',
      isPlatformInternal: false,
      kpis: [
        {
          key: 'total_orders',
          label: 'Total Orders Placed',
          value: totalOrders,
          unit: 'count',
          formattedValue: String(totalOrders),
          subtitle: `${Number(summary?.cancelledCount ?? 0)} cancelled`,
          linkHref: '/app/operations/orders',
        },
        {
          key: 'orders_gmv_minor',
          label: 'Merchandise GMV',
          value: gmvMinor,
          unit: 'currency_minor',
          formattedValue: formatBdtMinor(gmvMinor),
          subtitle: 'Non-cancelled seller merchandise value',
        },
        {
          key: 'cod_collectible_minor',
          label: 'Seller COD Collectible',
          value: codMinor,
          unit: 'currency_minor',
          formattedValue: formatBdtMinor(codMinor),
          subtitle: 'Cash-on-delivery payable (not Operix revenue)',
        },
        {
          key: 'repeat_customer_rate',
          label: 'Repeat Customer Rate',
          value: repeatRate,
          unit: 'percent',
          formattedValue: `${repeatRate}%`,
          subtitle: `${repeatCount} of ${customerOrderCounts.length} active customer(s)`,
        },
      ],
      series: bucketRows.map((r) => ({
        bucketDate: r.bucketDate,
        label: r.bucketDate,
        ordersCount: Number(r.ordersCount),
        ordersGmvMinor: Number(r.ordersGmvMinor),
        deliveredCount: Number(r.deliveredCount),
        returnedCount: Number(r.returnedCount),
        codCollectedMinor: 0,
        conversationsCount: 0,
        avgFrtBusinessMinutes: 0,
        slaMetCount: 0,
        slaBreachedCount: 0,
      })),
      breakdown: byStatus.map((row) => ({
        key: String(row.status),
        label: String(row.status),
        count: Number(row.count),
        amountMinor: Number(row.amountMinor),
      })),
      secondaryBreakdown: byChannel.map((row) => ({
        key: String(row.channel),
        label: String(row.channel),
        count: Number(row.count),
        amountMinor: Number(row.amountMinor),
      })),
      alerts: [],
      dataCompleteness: ctx.completeness,
    };
  }

  private async buildCourierReportInTx(
    tx: OperixTx,
    ctx: {
      tenantId: string | null;
      window: ReturnType<KpiDefinitionsService['resolveWindow']>;
      groupBy: ReportQueryDto['groupBy'];
      completeness: ReportDataCompletenessDto;
    },
  ): Promise<ReportPayloadDto> {
    const { startUtc, endUtc, timezone, dateFrom, dateTo } = ctx.window;
    const shipConds = [gte(shipments.createdAt, startUtc), lte(shipments.createdAt, endUtc)];
    if (ctx.tenantId) shipConds.push(eq(shipments.tenantId, ctx.tenantId));

    const [shipAgg] = await tx
      .select({
        total: sql<number>`COUNT(*)::int`,
        delivered: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'DELIVERED')::int`,
        returned: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'RETURNED')::int`,
        inTransit: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} IN ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY'))::int`,
        unknown: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'UNKNOWN')::int`,
      })
      .from(shipments)
      .where(and(...shipConds));

    const settleConds = [
      gte(courierSettlements.settledAt, startUtc),
      lte(courierSettlements.settledAt, endUtc),
    ];
    if (ctx.tenantId) settleConds.push(eq(courierSettlements.tenantId, ctx.tenantId));

    const [settleAgg] = await tx
      .select({
        codCollectedMinor: sql<number>`COALESCE(SUM(${courierSettlements.codCollectedMinor}), 0)::bigint`,
        netPayoutMinor: sql<number>`COALESCE(SUM(${courierSettlements.netPayoutMinor}), 0)::bigint`,
      })
      .from(courierSettlements)
      .where(and(...settleConds));

    const byProvider = await tx
      .select({
        providerCode: courierProviders.code,
        providerName: courierProviders.name,
        totalCount: sql<number>`COUNT(*)::int`,
        deliveredCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'DELIVERED')::int`,
        returnedCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'RETURNED')::int`,
        codMinor: sql<number>`COALESCE(SUM(${shipments.codAmountMinor}), 0)::bigint`,
      })
      .from(shipments)
      .innerJoin(courierProviders, eq(courierProviders.id, shipments.courierProviderId))
      .where(and(...shipConds))
      .groupBy(courierProviders.code, courierProviders.name);

    const [returnsAgg] = await tx
      .select({ totalReturns: sql<number>`COUNT(*)::int` })
      .from(returnRequests)
      .where(
        and(
          ctx.tenantId ? eq(returnRequests.tenantId, ctx.tenantId) : sql`TRUE`,
          gte(returnRequests.createdAt, startUtc),
          lte(returnRequests.createdAt, endUtc),
        ),
      );

    const shipBucket = this.kpis.bucketExpression(shipments.createdAt, timezone, ctx.groupBy);
    const shipSeries = await tx
      .select({
        bucketDate: shipBucket.selectCol,
        deliveredCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'DELIVERED')::int`,
        returnedCount: sql<number>`COUNT(*) FILTER (WHERE ${shipments.status} = 'RETURNED')::int`,
        codCollectedMinor: sql<number>`COALESCE(SUM(${shipments.codAmountMinor}) FILTER (WHERE ${shipments.status} = 'DELIVERED'), 0)::bigint`,
      })
      .from(shipments)
      .where(and(...shipConds))
      .groupBy(shipBucket.groupCol)
      .orderBy(shipBucket.groupCol);

    const delivered = Number(shipAgg?.delivered ?? 0);
    const returned = Number(shipAgg?.returned ?? 0);
    const deliveryRate = this.kpis.computeDeliverySuccessRate(delivered, returned);
    const rtoDenominator = delivered + returned;
    const rtoRate = rtoDenominator > 0 ? Math.round((returned / rtoDenominator) * 1000) / 10 : 0;
    const settledMinor = Number(settleAgg?.netPayoutMinor ?? 0);

    return {
      reportKey: 'courier',
      dateFrom,
      dateTo,
      groupBy: ctx.groupBy,
      timezone,
      currency: DEFAULT_CURRENCY,
      scopeLabel: 'Courier Delivery & Settlement Summary (Excludes IN_TRANSIT & UNKNOWN from Success Rate)',
      isPlatformInternal: false,
      kpis: [
        {
          key: 'delivery_success_rate',
          label: 'Delivery Success Rate',
          value: deliveryRate,
          unit: 'percent',
          formattedValue: `${deliveryRate}%`,
          subtitle: `${delivered} delivered / ${delivered + returned} completed`,
          linkHref: '/app/operations/courier',
        },
        {
          key: 'rto_rate',
          label: 'RTO / Return Rate',
          value: rtoRate,
          unit: 'percent',
          formattedValue: `${rtoRate}%`,
          subtitle: `${returned} returned shipment(s) · ${Number(returnsAgg?.totalReturns ?? 0)} return request(s)`,
        },
        {
          key: 'in_transit_and_unknown',
          label: 'In-Transit / UNKNOWN',
          value: Number(shipAgg?.inTransit ?? 0) + Number(shipAgg?.unknown ?? 0),
          unit: 'count',
          formattedValue: `${Number(shipAgg?.inTransit ?? 0)} / ${Number(shipAgg?.unknown ?? 0)}`,
          subtitle: 'Tracked separately outside delivery success denominator',
        },
        {
          key: 'courier_net_settled',
          label: 'Seller COD Net Settled',
          value: settledMinor,
          unit: 'currency_minor',
          formattedValue: formatBdtMinor(settledMinor),
          subtitle: `Gross COD collected: ${formatBdtMinor(Number(settleAgg?.codCollectedMinor ?? 0))}`,
        },
      ],
      series: shipSeries.map((r) => ({
        bucketDate: r.bucketDate,
        label: r.bucketDate,
        ordersCount: Number(r.deliveredCount) + Number(r.returnedCount),
        ordersGmvMinor: 0,
        deliveredCount: Number(r.deliveredCount),
        returnedCount: Number(r.returnedCount),
        codCollectedMinor: Number(r.codCollectedMinor),
        conversationsCount: 0,
        avgFrtBusinessMinutes: 0,
        slaMetCount: 0,
        slaBreachedCount: 0,
      })),
      breakdown: byProvider.map((p) => ({
        key: p.providerCode,
        label: p.providerName,
        count: Number(p.deliveredCount),
        secondaryCount: Number(p.returnedCount),
        amountMinor: Number(p.codMinor),
        ratePercent: this.kpis.computeDeliverySuccessRate(
          Number(p.deliveredCount),
          Number(p.returnedCount),
        ),
      })),
      secondaryBreakdown: [],
      alerts: ctx.completeness.warnings.map((w) => ({
        severity: 'warning',
        title: 'Incomplete Courier Sync',
        detail: w,
        href: '/app/operations/courier',
      })),
      dataCompleteness: ctx.completeness,
    };
  }

  private async buildStaffReport(ctx: {
    tenantId: string | null;
    ownOnlyUserId: string | null;
    window: ReturnType<KpiDefinitionsService['resolveWindow']>;
    groupBy: ReportQueryDto['groupBy'];
  }): Promise<ReportPayloadDto> {
    const { startUtc, endUtc, timezone, dateFrom, dateTo } = ctx.window;

    // Platform internal tables (employees, attendanceRecords, staffClientAssignments) require platform_scope
    const staffMetrics = await this.tenantDb.withPlatformScope(async (tx) => {
      let allowedUserIds: string[] | null = null;
      if (ctx.tenantId) {
        const assignedRows = await tx
          .select({ userId: staffClientAssignments.userId })
          .from(staffClientAssignments)
          .where(
            and(
              eq(staffClientAssignments.tenantId, ctx.tenantId),
              eq(staffClientAssignments.isActive, true),
            ),
          );
        allowedUserIds = assignedRows.map((a) => a.userId);
      }
      if (ctx.ownOnlyUserId) {
        allowedUserIds = [ctx.ownOnlyUserId];
      }

      const empRows = await tx
        .select({
          employeeId: employees.id,
          userId: employees.userId,
          employeeCode: employees.employeeCode,
          department: employees.department,
          jobTitle: employees.jobTitle,
          fullName: users.fullName,
        })
        .from(employees)
        .innerJoin(users, eq(users.id, employees.userId))
        .where(
          allowedUserIds !== null
            ? allowedUserIds.length > 0
              ? inArray(employees.userId, allowedUserIds)
              : sql`FALSE`
            : eq(employees.employmentStatus, 'ACTIVE'),
        );

      const attRows = await tx
        .select({
          presentCount: sql<number>`COUNT(*) FILTER (WHERE ${attendanceRecords.status} IN ('PRESENT', 'ADJUSTED'))::int`,
          lateCount: sql<number>`COUNT(*) FILTER (WHERE ${attendanceRecords.status} = 'LATE')::int`,
        })
        .from(attendanceRecords)
        .where(and(gte(attendanceRecords.workDate, dateFrom), lte(attendanceRecords.workDate, dateTo)));

      return { empRows, attStats: attRows[0] };
    });

    const tenantScopedStats = await (ctx.tenantId
      ? this.tenantDb.withTenant(ctx.tenantId, (tx) => this.queryTaskAndQaForStaffInTx(tx, ctx.tenantId, startUtc, endUtc))
      : this.tenantDb.withPlatformScope((tx) => this.queryTaskAndQaForStaffInTx(tx, null, startUtc, endUtc)));

    const qaByUser = new Map<string, { count: number; avgScore: number }>();
    for (const r of tenantScopedStats.qaPerUser) {
      qaByUser.set(r.userId, { count: Number(r.count), avgScore: Number(r.avgScore) });
    }

    const tasksByUser = new Map<string, { total: number; completed: number }>();
    for (const r of tenantScopedStats.tasksPerUser) {
      if (r.userId) {
        tasksByUser.set(r.userId, { total: Number(r.total), completed: Number(r.completed) });
      }
    }

    const breakdown: ReportBreakdownItemDto[] = staffMetrics.empRows.map((emp) => {
      const qa = qaByUser.get(emp.userId);
      const t = tasksByUser.get(emp.userId);
      return {
        key: emp.employeeCode,
        label: `${emp.fullName} (${emp.jobTitle})`,
        count: t?.completed ?? 0,
        secondaryCount: t?.total ?? 0,
        ratePercent: qa?.avgScore ?? 0,
      };
    });

    const avgQa =
      tenantScopedStats.qaPerUser.length > 0
        ? Math.round(
            tenantScopedStats.qaPerUser.reduce((s, r) => s + Number(r.avgScore), 0) /
              tenantScopedStats.qaPerUser.length,
          )
        : 0;

    return {
      reportKey: 'staff',
      dateFrom,
      dateTo,
      groupBy: ctx.groupBy,
      timezone,
      currency: DEFAULT_CURRENCY,
      scopeLabel: 'Operix Internal Staff Utilization & QA Pairing (Restricted from Clients)',
      isPlatformInternal: true,
      kpis: [
        {
          key: 'active_staff',
          label: 'Scoped Operix Staff',
          value: staffMetrics.empRows.length,
          unit: 'count',
          formattedValue: String(staffMetrics.empRows.length),
          linkHref: '/app/workforce/employees',
        },
        {
          key: 'tasks_completed',
          label: 'Completed Tasks',
          value: tenantScopedStats.totalTasksCompleted,
          unit: 'count',
          formattedValue: String(tenantScopedStats.totalTasksCompleted),
          subtitle: `${tenantScopedStats.totalTasksOpen} open / in-progress`,
          linkHref: '/app/workforce/tasks',
        },
        {
          key: 'attendance_present',
          label: 'Logged Attendance Shifts',
          value: Number(staffMetrics.attStats?.presentCount ?? 0),
          unit: 'count',
          formattedValue: String(Number(staffMetrics.attStats?.presentCount ?? 0)),
          subtitle: `${Number(staffMetrics.attStats?.lateCount ?? 0)} late arrival(s)`,
          linkHref: '/app/workforce/attendance',
        },
        {
          key: 'staff_qa_avg',
          label: 'Team Average QA Score',
          value: avgQa,
          unit: 'percent',
          formattedValue: `${avgQa} / 100`,
          linkHref: '/app/quality/reviews',
        },
      ],
      series: [],
      breakdown,
      secondaryBreakdown: [],
      alerts: [],
      dataCompleteness: {
        isComplete: true,
        unknownShipments: 0,
        pendingCourierSync: 0,
        warnings: [],
      },
    };
  }

  private async queryTaskAndQaForStaffInTx(
    tx: OperixTx,
    tenantId: string | null,
    startUtc: Date,
    endUtc: Date,
  ) {
    const taskConds = [gte(tasks.createdAt, startUtc), lte(tasks.createdAt, endUtc)];
    if (tenantId) taskConds.push(eq(tasks.tenantId, tenantId));

    const tasksPerUser = await tx
      .select({
        userId: tasks.assignedUserId,
        total: sql<number>`COUNT(*)::int`,
        completed: sql<number>`COUNT(*) FILTER (WHERE ${tasks.status} = 'COMPLETED')::int`,
      })
      .from(tasks)
      .where(and(...taskConds))
      .groupBy(tasks.assignedUserId);

    const qaConds = [gte(qaReviews.createdAt, startUtc), lte(qaReviews.createdAt, endUtc)];
    if (tenantId) qaConds.push(eq(qaReviews.tenantId, tenantId));

    const qaPerUser = await tx
      .select({
        userId: qaReviews.reviewedUserId,
        count: sql<number>`COUNT(*)::int`,
        avgScore: sql<number>`COALESCE(ROUND(AVG(${qaReviews.totalScore}))::int, 0)`,
      })
      .from(qaReviews)
      .where(and(...qaConds))
      .groupBy(qaReviews.reviewedUserId);

    const totalTasksCompleted = tasksPerUser.reduce((s, r) => s + Number(r.completed), 0);
    const totalTasksOpen = tasksPerUser.reduce(
      (s, r) => s + (Number(r.total) - Number(r.completed)),
      0,
    );

    return { tasksPerUser, qaPerUser, totalTasksCompleted, totalTasksOpen };
  }

  private async buildClientsReportInTx(
    tx: OperixTx,
    ctx: {
      tenantId: string | null;
      window: ReturnType<KpiDefinitionsService['resolveWindow']>;
      groupBy: ReportQueryDto['groupBy'];
      completeness: ReportDataCompletenessDto;
    },
  ): Promise<ReportPayloadDto> {
    const { startUtc, endUtc, timezone, dateFrom, dateTo } = ctx.window;

    const subRows = await tx
      .select({
        tenantId: tenants.id,
        tenantName: tenants.name,
        planName: plans.name,
        ordersQuota: plans.includedOrdersQuota,
        convsQuota: plans.includedConversationsQuota,
        callsQuota: plans.includedCallsQuota,
        status: subscriptions.status,
      })
      .from(subscriptions)
      .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(ctx.tenantId ? eq(subscriptions.tenantId, ctx.tenantId) : sql`TRUE`);

    const usageRows = await tx
      .select({
        tenantId: usageRecords.tenantId,
        ordersUsed: sql<number>`COALESCE(SUM(${usageRecords.quantity}) FILTER (WHERE ${usageRecords.metricKey} = 'ORDERS'), 0)::int`,
        convsUsed: sql<number>`COALESCE(SUM(${usageRecords.quantity}) FILTER (WHERE ${usageRecords.metricKey} = 'CONVERSATIONS'), 0)::int`,
      })
      .from(usageRecords)
      .where(
        and(
          ctx.tenantId ? eq(usageRecords.tenantId, ctx.tenantId) : sql`TRUE`,
          gte(usageRecords.recordedAt, startUtc),
          lte(usageRecords.recordedAt, endUtc),
        ),
      )
      .groupBy(usageRecords.tenantId);

    const usageMap = new Map(usageRows.map((u) => [u.tenantId, u]));
    const totalQuotaOrders = subRows.reduce((s, r) => s + Number(r.ordersQuota), 0);
    const totalUsedOrders = usageRows.reduce((s, r) => s + Number(r.ordersUsed), 0);
    const utilPercent =
      totalQuotaOrders > 0 ? Math.round((totalUsedOrders / totalQuotaOrders) * 1000) / 10 : 0;

    return {
      reportKey: 'clients',
      dateFrom,
      dateTo,
      groupBy: ctx.groupBy,
      timezone,
      currency: DEFAULT_CURRENCY,
      scopeLabel: 'Client Subscriptions & Quota Utilization Summary',
      isPlatformInternal: false,
      kpis: [
        {
          key: 'active_client_subs',
          label: 'Tracked Client Subscriptions',
          value: subRows.length,
          unit: 'count',
          formattedValue: String(subRows.length),
          linkHref: '/app/subscriptions',
        },
        {
          key: 'quota_orders_used',
          label: 'Period Orders Quota Used',
          value: totalUsedOrders,
          unit: 'count',
          formattedValue: String(totalUsedOrders),
          subtitle: `of ${totalQuotaOrders} included`,
        },
        {
          key: 'quota_utilization',
          label: 'Quota Utilization',
          value: utilPercent,
          unit: 'percent',
          formattedValue: `${utilPercent}%`,
        },
      ],
      series: [],
      breakdown: subRows.map((sub) => {
        const usage = usageMap.get(sub.tenantId);
        const used = Number(usage?.ordersUsed ?? 0);
        const rate =
          sub.ordersQuota > 0 ? Math.round((used / sub.ordersQuota) * 1000) / 10 : 0;
        return {
          key: sub.tenantId,
          label: `${sub.tenantName} (${sub.planName})`,
          count: used,
          secondaryCount: sub.ordersQuota,
          ratePercent: rate,
        };
      }),
      secondaryBreakdown: [],
      alerts: [],
      dataCompleteness: ctx.completeness,
    };
  }

  private async buildFinanceReport(ctx: {
    tenantId: string | null;
    isPlatformStaff: boolean;
    window: ReturnType<KpiDefinitionsService['resolveWindow']>;
    groupBy: ReportQueryDto['groupBy'];
  }): Promise<ReportPayloadDto> {
    if (!ctx.isPlatformStaff) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Internal Operix finance profitability reports require platform staff privileges.',
      );
    }

    const { timezone, dateFrom, dateTo } = ctx.window;

    const data = await this.tenantDb.withPlatformScope(async (tx) => {
      const subRows = await tx
        .select({
          tenantId: tenants.id,
          tenantName: tenants.name,
          planName: plans.name,
          monthlyPriceMinor: plans.monthlyPriceMinor,
          billingCycle: subscriptions.billingCycle,
          status: subscriptions.status,
        })
        .from(subscriptions)
        .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(
          and(
            ctx.tenantId ? eq(subscriptions.tenantId, ctx.tenantId) : sql`TRUE`,
            inArray(subscriptions.status, ['ACTIVE', 'TRIAL', 'PAST_DUE', 'GRACE']),
          ),
        );

      const assignmentRows = await tx
        .select({
          tenantId: staffClientAssignments.tenantId,
          userId: staffClientAssignments.userId,
        })
        .from(staffClientAssignments)
        .where(eq(staffClientAssignments.isActive, true));

      const invoiceAggRows = await tx
        .select({
          tenantId: invoices.tenantId,
          invoicedMinor: sql<number>`COALESCE(SUM(${invoices.totalMinor}) FILTER (WHERE ${invoices.status} <> 'DRAFT' AND ${invoices.status} <> 'VOIDED'), 0)::bigint`,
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

      const salaryRows = await tx
        .select({
          userId: employees.userId,
          netPayMinor: salaryRecords.netPayMinor,
        })
        .from(salaryRecords)
        .innerJoin(employees, eq(employees.id, salaryRecords.employeeId))
        .where(inArray(salaryRecords.status, ['APPROVED', 'PAID']));

      return { subRows, assignmentRows, invoiceAggRows, expenseAggRows, salaryRows };
    });

    const DEFAULT_ALLOCATED_STAFF_COST_MINOR = 180_000;
    const staffSplitCount = new Map<string, number>();
    const usersByTenant = new Map<string, Set<string>>();
    for (const a of data.assignmentRows) {
      staffSplitCount.set(a.userId, (staffSplitCount.get(a.userId) ?? 0) + 1);
      const set = usersByTenant.get(a.tenantId) ?? new Set<string>();
      set.add(a.userId);
      usersByTenant.set(a.tenantId, set);
    }
    const salaryMap = new Map(data.salaryRows.map((s) => [s.userId, Number(s.netPayMinor)]));
    const invMap = new Map(data.invoiceAggRows.map((i) => [i.tenantId, Number(i.invoicedMinor)]));
    const expMap = new Map(
      data.expenseAggRows
        .filter((e): e is { tenantId: string; directMinor: number } => Boolean(e.tenantId))
        .map((e) => [e.tenantId, Number(e.directMinor)]),
    );

    let totalMrrMinor = 0;
    let totalAllocatedCostMinor = 0;
    let totalDirectExpensesMinor = 0;
    const breakdown: ReportBreakdownItemDto[] = data.subRows.map((row) => {
      const mrrMinor = Number(row.monthlyPriceMinor);
      const effectiveRevenue = Math.max(mrrMinor, invMap.get(row.tenantId) ?? 0);
      const assignedUsers = usersByTenant.get(row.tenantId) ?? new Set<string>();
      let staffCostMinor = 0;
      for (const uid of assignedUsers) {
        const split = Math.max(1, staffSplitCount.get(uid) ?? 1);
        staffCostMinor += Math.round(
          (salaryMap.get(uid) ?? DEFAULT_ALLOCATED_STAFF_COST_MINOR) / split,
        );
      }
      const directExpMinor = expMap.get(row.tenantId) ?? 0;
      const contributionMinor = this.kpis.computeClientGrossContributionMinor({
        invoicedSaasRevenueMinor: effectiveRevenue,
        allocatedStaffCostMinor: staffCostMinor,
        directExpensesMinor: directExpMinor,
      });
      totalMrrMinor += mrrMinor;
      totalAllocatedCostMinor += staffCostMinor;
      totalDirectExpensesMinor += directExpMinor;
      return {
        key: row.tenantId,
        label: `${row.tenantName} (${row.planName})`,
        count: assignedUsers.size,
        amountMinor: contributionMinor,
        ratePercent:
          effectiveRevenue > 0
            ? Math.round((contributionMinor / effectiveRevenue) * 1000) / 10
            : 0,
      };
    });

    const totalContributionMinor = this.kpis.computeClientGrossContributionMinor({
      invoicedSaasRevenueMinor: Math.max(
        totalMrrMinor,
        data.subRows.reduce((s, r) => s + (invMap.get(r.tenantId) ?? 0), 0),
      ),
      allocatedStaffCostMinor: totalAllocatedCostMinor,
      directExpensesMinor: totalDirectExpensesMinor,
    });

    return {
      reportKey: 'finance',
      dateFrom,
      dateTo,
      groupBy: ctx.groupBy,
      timezone,
      currency: DEFAULT_CURRENCY,
      scopeLabel: 'Operix Platform SaaS Revenue & Contribution (Strictly Excludes Seller COD GMV)',
      isPlatformInternal: true,
      kpis: [
        {
          key: 'operix_saas_mrr_minor',
          label: 'Operix Active SaaS MRR',
          value: totalMrrMinor,
          unit: 'currency_minor',
          formattedValue: formatBdtMinor(totalMrrMinor),
          subtitle: 'Platform subscription fees only (seller COD excluded)',
        },
        {
          key: 'allocated_staff_cost_minor',
          label: 'Allocated Staff Delivery Cost',
          value: totalAllocatedCostMinor,
          unit: 'currency_minor',
          formattedValue: formatBdtMinor(totalAllocatedCostMinor),
          subtitle: 'Based on active client staff assignments',
        },
        {
          key: 'client_gross_contribution_minor',
          label: 'Net Client Contribution',
          value: totalContributionMinor,
          unit: 'currency_minor',
          formattedValue: formatBdtMinor(totalContributionMinor),
          subtitle: 'SaaS Revenue − Staff Cost − Direct Expenses',
        },
      ],
      series: [],
      breakdown,
      secondaryBreakdown: [],
      alerts: [],
      dataCompleteness: {
        isComplete: true,
        unknownShipments: 0,
        pendingCourierSync: 0,
        warnings: [],
      },
    };
  }
}
