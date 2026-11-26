import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  DEFAULT_CURRENCY,
  INVOICE_NUMBER_PREFIX,
  INVOICE_RENEWAL_LEAD_DAYS,
  NOTIFICATIONS_QUEUE,
  parseWorkerEnv,
  SUBSCRIPTION_BILLING_QUEUE,
  SUBSCRIPTION_GRACE_DAYS,
  type WorkerEnv,
} from '@operix/config';
import {
  computeInvoiceTotals,
  computeOverageChargeMinor,
  computeSubscriptionCycleMultiplier,
  type BillingCycle,
} from '@operix/contracts';
import { Queue, Worker, type Job } from 'bullmq';
import PDFDocument from 'pdfkit';
import { Pool, type PoolClient } from 'pg';

export interface BillingSchedulerJobData {
  task?: 'daily_sweep' | 'billing.generate_renewals' | 'billing.check_grace' | 'payment.reconcile';
  paymentId?: string;
  onlyTenantId?: string;
}

export type WorkerPaymentHttpFetch = (
  url: string,
  init: RequestInit & { timeoutMs?: number },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

function resolveWorkerLocalStorageRootDir(): string {
  if (process.env.LOCAL_STORAGE_DIR) {
    return path.resolve(process.env.LOCAL_STORAGE_DIR);
  }
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      return path.join(dir, '.operix-storage');
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.join(process.cwd(), '.operix-storage');
}

function addBillingPeriod(start: Date, cycle: BillingCycle): Date {
  const days = cycle === 'YEARLY' ? 365 : cycle === 'QUARTERLY' ? 90 : 30;
  return new Date(start.getTime() + days * 86400 * 1000);
}

async function buildMinimalInvoicePdfBuffer(input: {
  invoiceNumber: string;
  tenantName: string;
  totalMinor: number;
  currency: string;
}): Promise<Buffer> {
  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.fontSize(16).text(`OPERIX BD — RENEWAL INVOICE ${input.invoiceNumber}`);
  doc.moveDown(0.5);
  doc.fontSize(11).text(`Tenant: ${input.tenantName}`);
  doc.text(`Total: ${input.currency} ${(input.totalMinor / 100).toFixed(2)}`);
  doc.end();
  return done;
}

@Injectable()
export class BillingSchedulerProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingSchedulerProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private readonly s3Client: S3Client | null;
  private worker: Worker<BillingSchedulerJobData> | null = null;
  private queue: Queue<BillingSchedulerJobData> | null = null;
  private notifyQueue: Queue | null = null;
  private customHttpFetch: WorkerPaymentHttpFetch | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 4,
          connectionTimeoutMillis: 5000,
        })
      : null;

    this.s3Client =
      this.env.S3_ENDPOINT && this.env.S3_ACCESS_KEY_ID && this.env.S3_SECRET_ACCESS_KEY
        ? new S3Client({
            region: this.env.S3_REGION,
            endpoint: this.env.S3_ENDPOINT,
            forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
            credentials: {
              accessKeyId: this.env.S3_ACCESS_KEY_ID,
              secretAccessKey: this.env.S3_SECRET_ACCESS_KEY,
            },
          })
        : null;
  }

  configureHttpFetch(httpFetch: WorkerPaymentHttpFetch): void {
    this.customHttpFetch = httpFetch;
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.start();
  }

  start(): void {
    if (this.worker) return;

    this.queue = new Queue<BillingSchedulerJobData>(SUBSCRIPTION_BILLING_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.notifyQueue = new Queue(NOTIFICATIONS_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.notifyQueue.on('error', () => undefined);

    this.worker = new Worker<BillingSchedulerJobData>(
      SUBSCRIPTION_BILLING_QUEUE,
      async (job: Job<BillingSchedulerJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 2,
      },
    );
    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Billing scheduler BullMQ worker warning');
    });

    void this.queue
      .upsertJobScheduler(
        'subscription-billing-daily',
        { every: 24 * 60 * 60 * 1000 },
        {
          name: 'billing.daily_cycle',
          data: { task: 'daily_sweep' },
        },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed registering subscription-billing scheduler',
        );
      });
  }

  async processJob(job: Job<BillingSchedulerJobData>): Promise<{
    generatedInvoices: number;
    graceMoved: number;
    suspendedCount: number;
    reconciledUnknownPayments: number;
  }> {
    if (!this.pool) {
      return {
        generatedInvoices: 0,
        graceMoved: 0,
        suspendedCount: 0,
        reconciledUnknownPayments: 0,
      };
    }

    if (job.name === 'payment.reconcile' || job.data.task === 'payment.reconcile') {
      const reconciledUnknownPayments = await this.reconcileUnknownPayments(job.data.paymentId);
      return {
        generatedInvoices: 0,
        graceMoved: 0,
        suspendedCount: 0,
        reconciledUnknownPayments,
      };
    }

    const cycleRes = await this.runDailyBillingSweep(new Date(), job.data.onlyTenantId);
    const reconciledUnknownPayments = await this.reconcileUnknownPayments();
    return {
      ...cycleRes,
      reconciledUnknownPayments,
    };
  }

  private async storeInvoicePdf(objectKey: string, pdfBuf: Buffer): Promise<void> {
    if (this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.env.S3_BUCKET,
          Key: objectKey,
          Body: pdfBuf,
          ContentType: 'application/pdf',
          ContentLength: pdfBuf.byteLength,
        }),
      );
      return;
    }

    const fullPath = path.resolve(resolveWorkerLocalStorageRootDir(), objectKey);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, pdfBuf);
    await writeFile(
      `${fullPath}.meta.json`,
      JSON.stringify({ mimeType: 'application/pdf', sizeBytes: pdfBuf.byteLength }),
      'utf8',
    );
  }

  async runDailyBillingSweep(
    now = new Date(),
    onlyTenantId?: string,
  ): Promise<{ generatedInvoices: number; graceMoved: number; suspendedCount: number }> {
    if (!this.pool) {
      return { generatedInvoices: 0, graceMoved: 0, suspendedCount: 0 };
    }

    const client = await this.pool.connect();
    let generatedInvoices = 0;
    let graceMoved = 0;
    let suspendedCount = 0;
    const notifyPayloads: Array<{ eventName: string; payload: Record<string, unknown> }> = [];

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const dueCutoff = new Date(now.getTime() + INVOICE_RENEWAL_LEAD_DAYS * 86400 * 1000);
      const subRes = await client.query<{
        id: string;
        tenant_id: string;
        tenant_name: string;
        plan_name: string;
        billing_cycle: string;
        current_period_start: Date;
        current_period_end: Date;
        monthly_price_minor: string | number;
        included_orders_quota: number;
        overage_per_order_minor: string | number;
      }>(
        `SELECT s.id, s.tenant_id, t.name AS tenant_name, p.name AS plan_name,
                s.billing_cycle, s.current_period_start, s.current_period_end,
                p.monthly_price_minor, p.included_orders_quota, p.overage_per_order_minor
         FROM subscriptions s
         JOIN tenants t ON t.id = s.tenant_id
         JOIN plans p ON p.id = s.plan_id
         WHERE s.status IN ('ACTIVE', 'TRIAL')
           AND s.auto_renew = true
           AND s.current_period_end <= $1
           AND ($2::uuid IS NULL OR s.tenant_id = $2::uuid)`,
        [dueCutoff, onlyTenantId ?? null],
      );

      for (const sub of subRes.rows) {
        const periodStart = new Date(sub.current_period_end);
        const cycle = sub.billing_cycle as BillingCycle;
        const periodEnd = addBillingPeriod(periodStart, cycle);

        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM invoices
           WHERE subscription_id = $1
             AND billing_period_start = $2
             AND billing_period_end = $3
             AND status <> 'VOIDED'
           LIMIT 1`,
          [sub.id, periodStart, periodEnd],
        );
        if (dupRes.rows.length > 0) continue;

        const usageRes = await client.query<{ used: string | number }>(
          `SELECT COALESCE(SUM(quantity), 0)::int AS used
           FROM usage_records
           WHERE tenant_id = $1
             AND metric_key = 'ORDERS'
             AND recorded_at >= $2
             AND recorded_at <= $3`,
          [sub.tenant_id, sub.current_period_start, sub.current_period_end],
        );

        const items = [
          {
            description: `${sub.plan_name} (${cycle} renewal)`,
            quantity: computeSubscriptionCycleMultiplier(cycle),
            unitPriceMinor: Number(sub.monthly_price_minor),
          },
        ];

        const overage = computeOverageChargeMinor({
          ordersUsed: Number(usageRes.rows[0]?.used ?? 0),
          includedOrdersQuota: Number(sub.included_orders_quota),
          overagePerOrderMinor: Number(sub.overage_per_order_minor),
        });
        if (overage.overageOrders > 0 && overage.overageAmountMinor > 0) {
          items.push({
            description: `Order quota overage (${overage.overageOrders} extra orders)`,
            quantity: overage.overageOrders,
            unitPriceMinor: Number(sub.overage_per_order_minor),
          });
        }

        const totals = computeInvoiceTotals({ items, discountMinor: 0, taxMinor: 0 });
        const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
        const invoiceNumber = `${INVOICE_NUMBER_PREFIX}-${ym}-${randomBytes(3).toString('hex').toUpperCase()}`;
        const pdfKey = `tenants/${sub.tenant_id}/invoices/${randomUUID()}-${invoiceNumber}.pdf`;
        const pdfBuf = await buildMinimalInvoicePdfBuffer({
          invoiceNumber,
          tenantName: sub.tenant_name,
          totalMinor: totals.totalMinor,
          currency: DEFAULT_CURRENCY,
        });
        await this.storeInvoicePdf(pdfKey, pdfBuf);

        const invInsert = await client.query<{ id: string }>(
          `INSERT INTO invoices (
             tenant_id, subscription_id, invoice_number, status, currency,
             subtotal_minor, tax_minor, discount_minor, total_minor, amount_paid_minor,
             billing_period_start, billing_period_end, issued_at, due_at, pdf_object_key
           ) VALUES ($1,$2,$3,'ISSUED',$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13)
           RETURNING id`,
          [
            sub.tenant_id,
            sub.id,
            invoiceNumber,
            DEFAULT_CURRENCY,
            totals.subtotalMinor,
            totals.taxMinor,
            totals.discountMinor,
            totals.totalMinor,
            periodStart,
            periodEnd,
            now,
            periodStart,
            pdfKey,
          ],
        );
        const invId = invInsert.rows[0]?.id;
        if (invId) {
          for (let i = 0; i < items.length; i += 1) {
            const item = items[i];
            if (!item) continue;
            await client.query(
              `INSERT INTO invoice_items (tenant_id, invoice_id, description, quantity, unit_price_minor, line_total_minor)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                sub.tenant_id,
                invId,
                item.description,
                item.quantity,
                item.unitPriceMinor,
                totals.lineTotalsMinor[i] ?? item.quantity * item.unitPriceMinor,
              ],
            );
          }
          generatedInvoices += 1;
          notifyPayloads.push({
            eventName: 'billing.invoice_issued',
            payload: { invoiceId: invId, invoiceNumber, tenantId: sub.tenant_id },
          });
        }
      }

      const overdueRes = await client.query<{
        id: string;
        subscription_id: string | null;
        tenant_id: string;
      }>(
        `UPDATE invoices
         SET status = 'OVERDUE', updated_at = $1
         WHERE status IN ('ISSUED', 'PARTIALLY_PAID')
           AND due_at < $1
           AND ($2::uuid IS NULL OR tenant_id = $2::uuid)
         RETURNING id, subscription_id, tenant_id`,
        [now, onlyTenantId ?? null],
      );

      const graceEndsAt = new Date(now.getTime() + SUBSCRIPTION_GRACE_DAYS * 86400 * 1000);
      for (const ov of overdueRes.rows) {
        if (!ov.subscription_id) continue;
        const gRes = await client.query<{ id: string }>(
          `UPDATE subscriptions
           SET status = 'GRACE', grace_ends_at = $1, updated_at = $2
           WHERE id = $3 AND status IN ('ACTIVE', 'PAST_DUE')
           RETURNING id`,
          [graceEndsAt, now, ov.subscription_id],
        );
        if (gRes.rows.length > 0) {
          graceMoved += 1;
          await client.query(
            `UPDATE tenants SET status = 'GRACE', updated_at = $1 WHERE id = $2 AND status = 'ACTIVE'`,
            [now, ov.tenant_id],
          );
          notifyPayloads.push({
            eventName: 'billing.invoice_overdue',
            payload: { invoiceId: ov.id, subscriptionId: ov.subscription_id, tenantId: ov.tenant_id },
          });
        }
      }

      const suspRes = await client.query<{ id: string; tenant_id: string }>(
        `UPDATE subscriptions
         SET status = 'SUSPENDED', updated_at = $1
         WHERE status = 'GRACE'
           AND grace_ends_at IS NOT NULL
           AND grace_ends_at < $1
           AND ($2::uuid IS NULL OR tenant_id = $2::uuid)
         RETURNING id, tenant_id`,
        [now, onlyTenantId ?? null],
      );
      suspendedCount = suspRes.rows.length;
      for (const s of suspRes.rows) {
        await client.query(
          `UPDATE tenants SET status = 'SUSPENDED', updated_at = $1 WHERE id = $2 AND status IN ('ACTIVE', 'GRACE')`,
          [now, s.tenant_id],
        );
        notifyPayloads.push({
          eventName: 'billing.grace_ending',
          payload: { subscriptionId: s.id, tenantId: s.tenant_id },
        });
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    if (this.notifyQueue && notifyPayloads.length > 0) {
      for (const n of notifyPayloads) {
        await this.notifyQueue.add(n.eventName, n.payload, { removeOnComplete: true }).catch(() => undefined);
      }
    }

    return { generatedInvoices, graceMoved, suspendedCount };
  }

  async reconcileUnknownPayments(onlyPaymentId?: string): Promise<number> {
    if (!this.pool) return 0;
    const httpFetch: WorkerPaymentHttpFetch =
      this.customHttpFetch ??
      (async (url, init) => {
        const timeoutMs = init.timeoutMs ?? 10_000;
        const { timeoutMs: _t, ...rest } = init;
        void _t;
        return fetch(url, { ...rest, signal: rest.signal ?? AbortSignal.timeout(timeoutMs) });
      });

    const client = await this.pool.connect();
    let reconciled = 0;

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const unknownRes = await client.query<{
        id: string;
        tenant_id: string;
        invoice_id: string;
        provider: string;
        provider_reference: string;
        amount_minor: string | number;
        currency: string;
        raw_metadata: Record<string, unknown> | null;
      }>(
        `SELECT id, tenant_id, invoice_id, provider, provider_reference, amount_minor, currency, raw_metadata
         FROM payments
         WHERE status = 'UNKNOWN'
           AND ($1::uuid IS NULL OR id = $1::uuid)
         ORDER BY created_at ASC
         LIMIT 20`,
        [onlyPaymentId ?? null],
      );

      for (const p of unknownRes.rows) {
        if (p.provider !== 'SSLCOMMERZ') continue;
        const valId = typeof p.raw_metadata?.valId === 'string' ? p.raw_metadata.valId : '';
        if (!valId) continue;

        const baseUrl = (this.env.SSLCOMMERZ_BASE_URL || 'https://sandbox.sslcommerz.com').replace(
          /\/+$/,
          '',
        );
        const qs = new URLSearchParams({
          val_id: valId,
          store_id: this.env.SSLCOMMERZ_STORE_ID ?? 'operix_sandbox',
          store_passwd: this.env.SSLCOMMERZ_STORE_PASSWD ?? 'operix_sandbox_pass',
          v: '1',
          format: 'json',
        });

        try {
          const res = await httpFetch(
            `${baseUrl}/validator/api/validationserverAPI.php?${qs.toString()}`,
            { method: 'GET', timeoutMs: 10_000 },
          );
          if (!res.ok) continue;
          const parsed = JSON.parse(await res.text()) as Record<string, unknown>;
          const st = String(parsed.status ?? '').toUpperCase();
          const cur = String(parsed.currency_type ?? parsed.currency ?? '').toUpperCase();
          const amt = Math.round(Number(parsed.currency_amount ?? parsed.amount ?? 0) * 100);
          if (
            (st === 'VALID' || st === 'VALIDATED') &&
            cur === p.currency.toUpperCase() &&
            amt === Number(p.amount_minor)
          ) {
            await this.applyValidatedReconcile(client, p.id, p.invoice_id, Number(p.amount_minor), parsed);
            reconciled += 1;
          }
        } catch {
          // Leave UNKNOWN for next retry cycle
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    return reconciled;
  }

  private async applyValidatedReconcile(
    client: PoolClient,
    paymentId: string,
    invoiceId: string,
    amountMinor: number,
    validatorResponse: Record<string, unknown>,
  ): Promise<void> {
    const invRes = await client.query<{
      id: string;
      tenant_id: string;
      subscription_id: string | null;
      total_minor: string | number;
      amount_paid_minor: string | number;
    }>(
      `SELECT id, tenant_id, subscription_id, total_minor, amount_paid_minor
       FROM invoices WHERE id = $1 FOR UPDATE`,
      [invoiceId],
    );
    const inv = invRes.rows[0];
    if (!inv) return;

    const now = new Date();
    const nextPaid = Number(inv.amount_paid_minor) + amountMinor;
    const nextStatus = nextPaid >= Number(inv.total_minor) ? 'PAID' : 'PARTIALLY_PAID';

    await client.query(
      `UPDATE payments
       SET status = 'VALIDATED', paid_at = $1,
           raw_metadata = COALESCE(raw_metadata, '{}'::jsonb) || $2::jsonb,
           updated_at = $1
       WHERE id = $3`,
      [now, JSON.stringify({ reconciledByWorker: true, validatorResponse }), paymentId],
    );
    await client.query(
      `UPDATE invoices SET amount_paid_minor = $1, status = $2, updated_at = $3 WHERE id = $4`,
      [nextPaid, nextStatus, now, invoiceId],
    );
    if (nextStatus === 'PAID' && inv.subscription_id) {
      await client.query(
        `UPDATE subscriptions SET status = 'ACTIVE', grace_ends_at = NULL, updated_at = $1
         WHERE id = $2 AND status IN ('PENDING_PAYMENT', 'PAST_DUE', 'GRACE', 'SUSPENDED')`,
        [now, inv.subscription_id],
      );
      await client.query(
        `UPDATE tenants SET status = 'ACTIVE', updated_at = $1 WHERE id = $2 AND status IN ('GRACE', 'SUSPENDED')`,
        [now, inv.tenant_id],
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) await this.worker.close().catch(() => undefined);
    if (this.queue) await this.queue.close().catch(() => undefined);
    if (this.notifyQueue) await this.notifyQueue.close().catch(() => undefined);
    if (this.pool) await this.pool.end().catch(() => undefined);
  }
}
