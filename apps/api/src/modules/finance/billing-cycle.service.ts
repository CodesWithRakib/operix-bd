import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_CURRENCY,
  INVOICE_NUMBER_PREFIX,
  INVOICE_RENEWAL_LEAD_DAYS,
  NOTIFICATIONS_QUEUE,
  SUBSCRIPTION_GRACE_DAYS,
} from '@operix/config';
import {
  computeInvoiceTotals,
  computeOverageChargeMinor,
  computeSubscriptionCycleMultiplier,
  type BillingCycle,
} from '@operix/contracts';
import { and, eq, gte, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  invoiceItems,
  invoices,
  plans,
  subscriptionItems,
  subscriptions,
  tenants,
  usageRecords,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import { InvoicePdfGenerator } from './invoice-pdf.generator.js';

function addBillingPeriod(start: Date, cycle: BillingCycle): Date {
  const days = cycle === 'YEARLY' ? 365 : cycle === 'QUARTERLY' ? 90 : 30;
  return new Date(start.getTime() + days * 86400 * 1000);
}

function generateSystemInvoiceNumber(now: Date): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `${INVOICE_NUMBER_PREFIX}-${ym}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

@Injectable()
export class BillingCycleService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(InvoicePdfGenerator) private readonly pdfGenerator: InvoicePdfGenerator,
  ) {}

  async runBillingCycle(params?: {
    now?: Date;
    leadDays?: number;
    actorUserId?: string;
    onlyTenantId?: string;
  }): Promise<{
    generatedInvoices: number;
    markedOverdueInvoices: number;
    movedToGraceSubscriptions: number;
    suspendedSubscriptions: number;
  }> {
    const now = params?.now ?? new Date();
    const leadDays = params?.leadDays ?? INVOICE_RENEWAL_LEAD_DAYS;
    const dueCutoff = new Date(now.getTime() + leadDays * 86400 * 1000);

    const outboxToDispatch: string[] = [];
    let generatedInvoices = 0;
    let markedOverdueInvoices = 0;
    let movedToGraceSubscriptions = 0;
    let suspendedSubscriptions = 0;

    const candidates = await this.tenantDb.withSystemBypass(async (tx) =>
      tx
        .select({
          sub: subscriptions,
          plan: plans,
          tenantName: tenants.name,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
        .where(
          and(
            inArray(subscriptions.status, ['ACTIVE', 'TRIAL']),
            eq(subscriptions.autoRenew, true),
            lte(subscriptions.currentPeriodEnd, dueCutoff),
            params?.onlyTenantId ? eq(subscriptions.tenantId, params.onlyTenantId) : sql`TRUE`,
          ),
        ),
    );

    for (const row of candidates) {
      const periodStart = row.sub.currentPeriodEnd;
      const cycle = row.sub.billingCycle as BillingCycle;
      const periodEnd = addBillingPeriod(periodStart, cycle);

      const alreadyExists = await this.tenantDb.withSystemBypass(async (tx) => {
        const [dup] = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              eq(invoices.subscriptionId, row.sub.id),
              eq(invoices.billingPeriodStart, periodStart),
              eq(invoices.billingPeriodEnd, periodEnd),
              ne(invoices.status, 'VOIDED'),
            ),
          )
          .limit(1);
        return Boolean(dup);
      });
      if (alreadyExists) continue;

      const itemsInput = await this.tenantDb.withSystemBypass(async (tx) => {
        const subItems = await tx
          .select()
          .from(subscriptionItems)
          .where(eq(subscriptionItems.subscriptionId, row.sub.id));

        const [usageAgg] = await tx
          .select({
            ordersUsed: sql<number>`COALESCE(SUM(${usageRecords.quantity}), 0)::int`,
          })
          .from(usageRecords)
          .where(
            and(
              eq(usageRecords.tenantId, row.sub.tenantId),
              eq(usageRecords.metricKey, 'ORDERS'),
              gte(usageRecords.recordedAt, row.sub.currentPeriodStart),
              lte(usageRecords.recordedAt, row.sub.currentPeriodEnd),
            ),
          );

        const multiplier = computeSubscriptionCycleMultiplier(cycle);
        const list = [
          {
            description: `${row.plan.name} (${cycle} subscription renewal)`,
            quantity: multiplier,
            unitPriceMinor: Number(row.plan.monthlyPriceMinor),
          },
        ];

        for (const extra of subItems) {
          if (extra.itemType !== 'BASE_PLAN') {
            list.push({
              description: extra.name,
              quantity: extra.quantity,
              unitPriceMinor: Number(extra.unitPriceMinor),
            });
          }
        }

        const overage = computeOverageChargeMinor({
          ordersUsed: Number(usageAgg?.ordersUsed ?? 0),
          includedOrdersQuota: row.plan.includedOrdersQuota,
          overagePerOrderMinor: Number(row.plan.overagePerOrderMinor),
        });
        if (overage.overageOrders > 0 && overage.overageAmountMinor > 0) {
          list.push({
            description: `Order quota overage (${overage.overageOrders} extra orders)`,
            quantity: overage.overageOrders,
            unitPriceMinor: Number(row.plan.overagePerOrderMinor),
          });
        }

        return list;
      });

      const totals = computeInvoiceTotals({ items: itemsInput, discountMinor: 0, taxMinor: 0 });
      const invoiceNumber = generateSystemInvoiceNumber(now);
      const dueAt = new Date(periodStart.getTime());

      const pdfBuffer = await this.pdfGenerator.generate({
        invoiceNumber,
        tenantName: row.tenantName,
        status: 'ISSUED',
        currency: DEFAULT_CURRENCY,
        issuedAt: now,
        dueAt,
        billingPeriodStart: periodStart,
        billingPeriodEnd: periodEnd,
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountMinor,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
        amountPaidMinor: 0,
        items: itemsInput.map((item, idx) => ({
          description: item.description,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          lineTotalMinor: totals.lineTotalsMinor[idx] ?? item.quantity * item.unitPriceMinor,
        })),
      });

      const storedPdf = await this.storageService.storeGeneratedObject({
        tenantId: row.sub.tenantId,
        folder: 'invoices',
        fileName: `${invoiceNumber}.pdf`,
        mimeType: 'application/pdf',
        buffer: pdfBuffer,
      });

      const outboxId = await this.tenantDb.withSystemBypass(async (tx) => {
        const [inv] = await tx
          .insert(invoices)
          .values({
            tenantId: row.sub.tenantId,
            subscriptionId: row.sub.id,
            invoiceNumber,
            status: 'ISSUED',
            currency: DEFAULT_CURRENCY,
            subtotalMinor: totals.subtotalMinor,
            taxMinor: totals.taxMinor,
            discountMinor: totals.discountMinor,
            totalMinor: totals.totalMinor,
            amountPaidMinor: 0,
            billingPeriodStart: periodStart,
            billingPeriodEnd: periodEnd,
            issuedAt: now,
            dueAt,
            pdfObjectKey: storedPdf.objectKey,
            createdBy: params?.actorUserId ?? null,
          })
          .returning({ id: invoices.id });
        if (!inv) throw new Error('Failed inserting renewal invoice');

        await tx.insert(invoiceItems).values(
          itemsInput.map((item, idx) => ({
            tenantId: row.sub.tenantId,
            invoiceId: inv.id,
            description: item.description,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            lineTotalMinor: totals.lineTotalsMinor[idx] ?? item.quantity * item.unitPriceMinor,
          })),
        );

        await this.auditService.record(tx, {
          tenantId: row.sub.tenantId,
          actorUserId: params?.actorUserId ?? null,
          actorType: 'SYSTEM_WORKER',
          action: 'finance.invoice_issued',
          entityType: 'invoice',
          entityId: inv.id,
          afterData: {
            invoiceNumber,
            subscriptionId: row.sub.id,
            totalMinor: totals.totalMinor,
            generatedBy: 'subscription-billing',
          },
          ipAddress: null,
        });

        return this.outboxService.writeInTx(tx, {
          tenantId: row.sub.tenantId,
          aggregateType: 'invoice',
          aggregateId: inv.id,
          eventName: 'billing.invoice_issued',
          queueName: NOTIFICATIONS_QUEUE,
          payload: {
            invoiceId: inv.id,
            invoiceNumber,
            tenantId: row.sub.tenantId,
            totalMinor: totals.totalMinor,
          },
        });
      });

      outboxToDispatch.push(outboxId);
      generatedInvoices += 1;
    }

    await this.tenantDb.withSystemBypass(async (tx) => {
      const overdueInvs = await tx
        .update(invoices)
        .set({ status: 'OVERDUE', updatedAt: now })
        .where(
          and(
            inArray(invoices.status, ['ISSUED', 'PARTIALLY_PAID']),
            lt(invoices.dueAt, now),
            params?.onlyTenantId ? eq(invoices.tenantId, params.onlyTenantId) : sql`TRUE`,
          ),
        )
        .returning({ id: invoices.id, subscriptionId: invoices.subscriptionId, tenantId: invoices.tenantId });

      markedOverdueInvoices = overdueInvs.length;
      const graceEndsAt = new Date(now.getTime() + SUBSCRIPTION_GRACE_DAYS * 86400 * 1000);

      for (const ov of overdueInvs) {
        if (!ov.subscriptionId) continue;
        const moved = await tx
          .update(subscriptions)
          .set({ status: 'GRACE', graceEndsAt, updatedAt: now })
          .where(
            and(
              eq(subscriptions.id, ov.subscriptionId),
              inArray(subscriptions.status, ['ACTIVE', 'PAST_DUE']),
            ),
          )
          .returning({ id: subscriptions.id });
        if (moved.length > 0) {
          movedToGraceSubscriptions += 1;
          await tx
            .update(tenants)
            .set({ status: 'GRACE', updatedAt: now })
            .where(and(eq(tenants.id, ov.tenantId), eq(tenants.status, 'ACTIVE')));
          const id = await this.outboxService.writeInTx(tx, {
            tenantId: ov.tenantId,
            aggregateType: 'subscription',
            aggregateId: ov.subscriptionId,
            eventName: 'billing.invoice_overdue',
            queueName: NOTIFICATIONS_QUEUE,
            payload: { invoiceId: ov.id, subscriptionId: ov.subscriptionId, graceEndsAt },
          });
          outboxToDispatch.push(id);
        }
      }

      const expiredGraceSubs = await tx
        .update(subscriptions)
        .set({ status: 'SUSPENDED', updatedAt: now })
        .where(
          and(
            eq(subscriptions.status, 'GRACE'),
            lt(subscriptions.graceEndsAt, now),
            params?.onlyTenantId ? eq(subscriptions.tenantId, params.onlyTenantId) : sql`TRUE`,
          ),
        )
        .returning({ id: subscriptions.id, tenantId: subscriptions.tenantId });

      suspendedSubscriptions = expiredGraceSubs.length;
      for (const s of expiredGraceSubs) {
        await tx
          .update(tenants)
          .set({ status: 'SUSPENDED', updatedAt: now })
          .where(and(eq(tenants.id, s.tenantId), inArray(tenants.status, ['ACTIVE', 'GRACE'])));
        const id = await this.outboxService.writeInTx(tx, {
          tenantId: s.tenantId,
          aggregateType: 'subscription',
          aggregateId: s.id,
          eventName: 'billing.grace_ending',
          queueName: NOTIFICATIONS_QUEUE,
          payload: { subscriptionId: s.id, status: 'SUSPENDED' },
        });
        outboxToDispatch.push(id);
      }
    });

    for (const outboxId of outboxToDispatch) {
      await this.outboxService.notifyRelayBestEffort(outboxId);
    }

    return {
      generatedInvoices,
      markedOverdueInvoices,
      movedToGraceSubscriptions,
      suspendedSubscriptions,
    };
  }
}
