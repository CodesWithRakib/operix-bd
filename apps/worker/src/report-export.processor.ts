import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  DEFAULT_CURRENCY,
  DEFAULT_TIMEZONE,
  NOTIFICATIONS_QUEUE,
  parseWorkerEnv,
  REPORT_EXPORT_TTL_HOURS,
  REPORT_GENERATION_QUEUE,
  type WorkerEnv,
} from '@operix/config';
import {
  buildReportDataCompleteness,
  formatDateInTimezone,
  isValidIanaTimezone,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type ReportExportFormat,
  type ReportKey,
  resolveReportUtcWindow,
} from '@operix/contracts';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue, Worker, type Job } from 'bullmq';
import ExcelJS from 'exceljs';
import { Redis } from 'ioredis';
import PDFDocument from 'pdfkit';
import { Pool, type PoolClient } from 'pg';

export interface ReportExportJobData {
  exportId?: string;
  tenantId?: string | null;
  requestedBy?: string;
}

interface ExportRecordRow {
  id: string;
  tenant_id: string | null;
  report_key: ReportKey;
  format: ReportExportFormat;
  filters_json: {
    dateFrom?: string;
    dateTo?: string;
    groupBy?: string;
    timezone?: string;
  };
  status: string;
  requested_by: string;
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function resolveLocalStorageRoot(): string {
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

function formatBdtFromMinor(minor: unknown): string {
  const num = Number(minor ?? 0);
  if (!Number.isFinite(num)) return '0.00';
  return (num / 100).toFixed(2);
}

interface ExportDatasetDescriptor {
  title: string;
  columns: Array<{ header: string; key: string }>;
  sqlText: string;
  params: unknown[];
  mapRow: (row: Record<string, unknown>, timezone: string) => Record<string, unknown>;
}

export function formatTimestampInTz(val: unknown, timezone: string): string {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(String(val));
  if (Number.isNaN(d.getTime())) return String(val);
  const ymd = formatDateInTimezone(d, timezone);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
  return `${ymd} ${timePart}`;
}

export async function renderCsvBuffer(input: {
  title: string;
  timezone: string;
  scopeNote: string;
  completenessWarnings: string[];
  columns: Array<{ header: string; key: string }>;
  rows: Array<Record<string, unknown>>;
}): Promise<Buffer> {
  const lines: string[] = [
    `# Report: ${input.title}`,
    `# Timezone: ${input.timezone} | Currency: ${DEFAULT_CURRENCY}`,
    `# Scope: ${input.scopeNote}`,
    `# Data Completeness: ${input.completenessWarnings.length > 0 ? input.completenessWarnings.join(' ; ') : 'Complete (all provider syncs current)'}`,
    input.columns.map((c) => escapeCsvCell(c.header)).join(','),
  ];

  for (const row of input.rows) {
    lines.push(input.columns.map((c) => escapeCsvCell(row[c.key])).join(','));
  }

  // UTF-8 BOM preserves Bangla script when opened in desktop Microsoft Excel
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

export async function renderXlsxBuffer(input: {
  title: string;
  timezone: string;
  scopeNote: string;
  completenessWarnings: string[];
  columns: Array<{ header: string; key: string }>;
  rows: Array<Record<string, unknown>>;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Operix BD Analytics';
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [
    { header: 'Field', key: 'field', width: 26 },
    { header: 'Value', key: 'value', width: 64 },
  ];
  summarySheet.addRow({ field: 'Report Title', value: input.title });
  summarySheet.addRow({ field: 'Timezone', value: input.timezone });
  summarySheet.addRow({ field: 'Currency', value: DEFAULT_CURRENCY });
  summarySheet.addRow({ field: 'Scope Boundary', value: input.scopeNote });
  summarySheet.addRow({
    field: 'Data Completeness',
    value:
      input.completenessWarnings.length > 0
        ? input.completenessWarnings.join(' ; ')
        : 'Complete (all synced)',
  });
  summarySheet.addRow({ field: 'Total Exported Rows', value: input.rows.length });
  summarySheet.getRow(1).font = { bold: true };

  const dataSheet = workbook.addWorksheet('Data');
  dataSheet.columns = input.columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: Math.max(16, Math.min(34, c.header.length + 6)),
  }));
  dataSheet.views = [{ state: 'frozen', ySplit: 1 }];
  dataSheet.getRow(1).font = { bold: true };

  for (const row of input.rows) {
    dataSheet.addRow(row);
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

export async function renderPdfBuffer(input: {
  title: string;
  timezone: string;
  scopeNote: string;
  completenessWarnings: string[];
  columns: Array<{ header: string; key: string }>;
  rows: Array<Record<string, unknown>>;
}): Promise<Buffer> {
  return new Promise<Buffer>((resolvePdf, rejectPdf) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, layout: 'landscape' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolvePdf(Buffer.concat(chunks)));
    doc.on('error', rejectPdf);

    doc.fontSize(15).text(`Operix BD — ${input.title}`);
    doc.moveDown(0.3);
    doc
      .fontSize(9)
      .fillColor('#444444')
      .text(`Timezone: ${input.timezone}   |   Currency: ${DEFAULT_CURRENCY}   |   Rows: ${input.rows.length}`);
    doc.text(`Scope: ${input.scopeNote}`);

    if (input.completenessWarnings.length > 0) {
      doc.moveDown(0.3);
      doc
        .fontSize(9)
        .fillColor('#92400e')
        .text(`Data Completeness Warning: ${input.completenessWarnings.join(' ; ')}`);
    }

    doc.moveDown(0.7);
    doc.fillColor('#111827').fontSize(8);

    const previewCols = input.columns.slice(0, 8);
    doc.font('Helvetica-Bold').text(previewCols.map((c) => c.header).join('  |  '));
    doc.moveDown(0.2);
    doc.font('Helvetica');

    const cappedRows = input.rows.slice(0, 200);
    for (const row of cappedRows) {
      const line = previewCols
        .map((c) => {
          const val = row[c.key] ?? '';
          return String(val).slice(0, 26);
        })
        .join('  |  ');
      doc.text(line);
    }

    if (input.rows.length > cappedRows.length) {
      doc.moveDown(0.5);
      doc.text(`... ${input.rows.length - cappedRows.length} additional rows truncated in PDF preview (use CSV/XLSX for full row set).`);
    }

    doc.end();
  });
}

@Injectable()
export class ReportExportProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportExportProcessor.name);
  private readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly pool: Pool | null;
  private readonly s3Client: S3Client | null;
  private readonly bucket: string;
  private worker: Worker<ReportExportJobData> | null = null;
  private queue: Queue<ReportExportJobData> | null = null;
  private notifyQueue: Queue | null = null;
  private redisClient: Redis | null = null;
  public emitter: Emitter | null = null;

  constructor() {
    this.pool = this.env.DATABASE_URL
      ? new Pool({
          connectionString: this.env.DATABASE_URL,
          max: 4,
          connectionTimeoutMillis: 5000,
        })
      : null;

    this.bucket = this.env.S3_BUCKET;
    if (this.env.S3_ENDPOINT && this.env.S3_ACCESS_KEY_ID && this.env.S3_SECRET_ACCESS_KEY) {
      this.s3Client = new S3Client({
        region: this.env.S3_REGION,
        endpoint: this.env.S3_ENDPOINT,
        forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
        credentials: {
          accessKeyId: this.env.S3_ACCESS_KEY_ID,
          secretAccessKey: this.env.S3_SECRET_ACCESS_KEY,
        },
      });
    } else {
      this.s3Client = null;
    }
  }

  onModuleInit(): void {
    if (!this.pool || this.env.NODE_ENV === 'test') {
      return;
    }
    this.start();
  }

  start(): void {
    if (this.worker) return;

    this.queue = new Queue<ReportExportJobData>(REPORT_GENERATION_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.queue.on('error', () => undefined);

    this.notifyQueue = new Queue(NOTIFICATIONS_QUEUE, {
      connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
    });
    this.notifyQueue.on('error', () => undefined);

    this.worker = new Worker<ReportExportJobData>(
      REPORT_GENERATION_QUEUE,
      async (job: Job<ReportExportJobData>) => this.processJob(job),
      {
        connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null },
        concurrency: 2,
      },
    );
    this.worker.on('error', (err) => {
      this.logger.warn({ err: err.message }, 'Report export BullMQ worker warning');
    });

    void this.queue
      .upsertJobScheduler(
        'report-exports-expiry-cleanup',
        { every: 60 * 60 * 1000 },
        { name: 'report.cleanup_expired', data: {} },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Failed registering expired report export cleanup schedule',
        );
      });
  }

  private async ensureEmitter(): Promise<Emitter | null> {
    if (this.emitter) return this.emitter;
    try {
      const redis = new Redis(this.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times <= 1 ? 100 : null),
      });
      redis.on('error', () => undefined);
      await redis.connect();
      this.redisClient = redis;
      this.emitter = new Emitter(redis).of(REALTIME_NAMESPACE) as unknown as Emitter;
      return this.emitter;
    } catch {
      return null;
    }
  }

  async processJob(job: Job<ReportExportJobData>): Promise<{
    handled: boolean;
    exportId?: string;
    rowCount?: number;
    expiredCleaned?: number;
  }> {
    if (job.name === 'report.cleanup_expired') {
      const cleaned = await this.cleanupExpiredExports();
      return { handled: true, expiredCleaned: cleaned };
    }

    const exportId = job.data?.exportId;
    if (!exportId || !this.pool) {
      return { handled: false };
    }

    const result = await this.generateExportById(exportId);
    return { handled: true, exportId, rowCount: result.rowCount };
  }

  async generateExportById(exportId: string): Promise<{ rowCount: number; objectKey: string }> {
    if (!this.pool) {
      throw new Error('DATABASE_URL missing for ReportExportProcessor');
    }

    const client = await this.pool.connect();
    let exportRow: ExportRecordRow | null = null;
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

      const foundRes = await client.query<ExportRecordRow>(
        `SELECT id, tenant_id, report_key, format, filters_json, status, requested_by
         FROM report_exports
         WHERE id = $1
         LIMIT 1`,
        [exportId],
      );
      exportRow = foundRes.rows[0] ?? null;
      if (!exportRow) {
        await client.query('COMMIT');
        throw new Error(`Report export ${exportId} not found`);
      }

      await client.query(
        `UPDATE report_exports SET status = 'PROCESSING', updated_at = NOW() WHERE id = $1`,
        [exportId],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    try {
      const tzCandidate = exportRow.filters_json?.timezone;
      const timezone =
        tzCandidate && isValidIanaTimezone(tzCandidate) ? tzCandidate : DEFAULT_TIMEZONE;
      const window = resolveReportUtcWindow({
        dateFrom: exportRow.filters_json?.dateFrom,
        dateTo: exportRow.filters_json?.dateTo,
        timezone,
      });

      const { rows, descriptor, warnings } = await this.fetchRowsViaCursor({
        tenantId: exportRow.tenant_id,
        reportKey: exportRow.report_key,
        startUtc: window.startUtc,
        endUtc: window.endUtc,
        timezone,
      });

      const scopeNote =
        exportRow.report_key === 'finance'
          ? 'Operix Internal SaaS & Contribution (Seller COD Excluded)'
          : exportRow.report_key === 'staff'
            ? 'Operix Internal Staff Productivity (Restricted from Clients)'
            : 'Seller Merchandise & Operational Metrics (Separate from Operix SaaS Revenue)';

      const renderInput = {
        title: descriptor.title,
        timezone,
        scopeNote,
        completenessWarnings: warnings,
        columns: descriptor.columns,
        rows,
      };

      const ext = exportRow.format.toLowerCase();
      const mimeType =
        exportRow.format === 'CSV'
          ? 'text/csv; charset=utf-8'
          : exportRow.format === 'XLSX'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf';

      const buffer =
        exportRow.format === 'CSV'
          ? await renderCsvBuffer(renderInput)
          : exportRow.format === 'XLSX'
            ? await renderXlsxBuffer(renderInput)
            : await renderPdfBuffer(renderInput);

      const objectKey = `tenants/${exportRow.tenant_id ?? 'platform'}/exports/${exportRow.id}.${ext}`;
      await this.persistExportObject({ objectKey, mimeType, buffer });

      const expiresAt = new Date(Date.now() + REPORT_EXPORT_TTL_HOURS * 3600 * 1000);
      const updClient = await this.pool.connect();
      try {
        await updClient.query('BEGIN');
        await updClient.query("SELECT set_config('app.bypass_rls', 'true', true)");
        await updClient.query(
          `UPDATE report_exports
           SET status = 'READY',
               row_count = $2,
               object_key = $3,
               expires_at = $4,
               error_message = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [exportId, rows.length, objectKey, expiresAt],
        );
        await updClient.query('COMMIT');
      } catch (err) {
        await updClient.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        updClient.release();
      }

      if (this.notifyQueue) {
        await this.notifyQueue
          .add(
            'reports.export_ready',
            {
              eventName: 'reports.export_ready',
              exportId,
              tenantId: exportRow.tenant_id,
              recipientUserId: exportRow.requested_by,
              reportKey: exportRow.report_key,
              format: exportRow.format,
            },
            { removeOnComplete: true },
          )
          .catch(() => undefined);
      }

      const emitter = await this.ensureEmitter();
      if (emitter) {
        const room = exportRow.tenant_id
          ? `tenant:${exportRow.tenant_id}`
          : `user:${exportRow.requested_by}`;
        emitter.to(room).emit(REALTIME_EVENTS.REPORT_EXPORT_READY, {
          exportId,
          tenantId: exportRow.tenant_id,
          reportKey: exportRow.report_key,
          format: exportRow.format,
          status: 'READY',
        });
      }

      return { rowCount: rows.length, objectKey };
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 500) : 'Export generation failed';
      const errClient = await this.pool.connect();
      try {
        await errClient.query('BEGIN');
        await errClient.query("SELECT set_config('app.bypass_rls', 'true', true)");
        await errClient.query(
          `UPDATE report_exports
           SET status = 'FAILED', error_message = $2, updated_at = NOW()
           WHERE id = $1`,
          [exportId, msg],
        );
        await errClient.query('COMMIT');
      } finally {
        errClient.release();
      }
      throw err;
    }
  }

  private async fetchRowsViaCursor(input: {
    tenantId: string | null;
    reportKey: ReportKey;
    startUtc: Date;
    endUtc: Date;
    timezone: string;
  }): Promise<{
    rows: Array<Record<string, unknown>>;
    descriptor: ExportDatasetDescriptor;
    warnings: string[];
  }> {
    if (!this.pool) throw new Error('Pool missing');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (input.reportKey === 'staff' || input.reportKey === 'finance' || !input.tenantId) {
        await client.query("SELECT set_config('app.platform_scope', 'true', true)");
      }
      if (input.tenantId) {
        await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [
          input.tenantId,
        ]);
      }

      const staleThreshold = new Date(Date.now() - 6 * 3600 * 1000);
      let warnings: string[] = [];
      if (input.reportKey !== 'staff' && input.reportKey !== 'finance') {
        const compRes = await client.query<{ unknown_count: number; stale_count: number }>(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'UNKNOWN')::int AS unknown_count,
             COUNT(*) FILTER (
               WHERE status IN ('BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY')
                 AND (last_synced_at IS NULL OR last_synced_at < $1)
             )::int AS stale_count
           FROM shipments
           WHERE ($2::uuid IS NULL OR tenant_id = $2::uuid)`,
          [staleThreshold, input.tenantId],
        );
        const compRow = compRes.rows[0];
        warnings = buildReportDataCompleteness({
          unknownShipments: Number(compRow?.unknown_count ?? 0),
          pendingCourierSync: Number(compRow?.stale_count ?? 0),
        }).warnings;
      }

      const descriptor = this.buildExportDescriptor(input);
      const rows = await this.streamCursorBatches(client, descriptor);
      await client.query('COMMIT');
      return { rows, descriptor, warnings };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async streamCursorBatches(
    client: PoolClient,
    descriptor: ExportDatasetDescriptor,
  ): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = [];
    const cursorName = 'operix_report_export_cur';
    await client.query(`DECLARE ${cursorName} CURSOR FOR ${descriptor.sqlText}`, descriptor.params);

    const BATCH_SIZE = 500;
    const timezone = DEFAULT_TIMEZONE;
    while (true) {
      const batch = await client.query<Record<string, unknown>>(`FETCH ${BATCH_SIZE} FROM ${cursorName}`);
      if (batch.rows.length === 0) break;
      for (const row of batch.rows) {
        out.push(descriptor.mapRow(row, timezone));
      }
      if (batch.rows.length < BATCH_SIZE) break;
    }

    await client.query(`CLOSE ${cursorName}`);
    return out;
  }

  private buildExportDescriptor(input: {
    tenantId: string | null;
    reportKey: ReportKey;
    startUtc: Date;
    endUtc: Date;
    timezone: string;
  }): ExportDatasetDescriptor {
    if (input.reportKey === 'courier') {
      return {
        title: 'Courier Delivery & Settlement Report',
        columns: [
          { header: 'Created (Local)', key: 'createdAt' },
          { header: 'Order Number', key: 'orderNumber' },
          { header: 'Provider', key: 'providerName' },
          { header: 'Tracking #', key: 'trackingNumber' },
          { header: 'Status', key: 'status' },
          { header: 'COD Collectible (BDT)', key: 'codBdt' },
          { header: 'Last Synced (Local)', key: 'lastSyncedAt' },
        ],
        sqlText: `
          SELECT s.created_at, o.order_number, p.name AS provider_name, s.tracking_number,
                 s.status::text AS status, s.cod_amount_minor, s.last_synced_at
          FROM shipments s
          INNER JOIN orders o ON o.id = s.order_id
          INNER JOIN courier_providers p ON p.id = s.courier_provider_id
          WHERE ($1::uuid IS NULL OR s.tenant_id = $1::uuid)
            AND s.created_at >= $2
            AND s.created_at <= $3
          ORDER BY s.created_at DESC
        `,
        params: [input.tenantId, input.startUtc, input.endUtc],
        mapRow: (r) => ({
          createdAt: formatTimestampInTz(r.created_at, input.timezone),
          orderNumber: String(r.order_number ?? ''),
          providerName: String(r.provider_name ?? ''),
          trackingNumber: String(r.tracking_number ?? 'PENDING'),
          status: String(r.status ?? ''),
          codBdt: formatBdtFromMinor(r.cod_amount_minor),
          lastSyncedAt: formatTimestampInTz(r.last_synced_at, input.timezone) || 'Not synced',
        }),
      };
    }

    if (input.reportKey === 'staff') {
      return {
        title: 'Operix Staff Utilization & QA Pairing',
        columns: [
          { header: 'Employee Code', key: 'employeeCode' },
          { header: 'Full Name', key: 'fullName' },
          { header: 'Department', key: 'department' },
          { header: 'Job Title', key: 'jobTitle' },
          { header: 'Status', key: 'status' },
          { header: 'Joined On', key: 'joinedOn' },
        ],
        sqlText: `
          SELECT e.employee_code, u.full_name, e.department, e.job_title, e.employment_status, e.joined_on
          FROM employees e
          INNER JOIN users u ON u.id = e.user_id
          ORDER BY e.employee_code ASC
        `,
        params: [],
        mapRow: (r) => ({
          employeeCode: String(r.employee_code ?? ''),
          fullName: String(r.full_name ?? ''),
          department: String(r.department ?? ''),
          jobTitle: String(r.job_title ?? ''),
          status: String(r.employment_status ?? ''),
          joinedOn: String(r.joined_on ?? ''),
        }),
      };
    }

    if (input.reportKey === 'clients') {
      return {
        title: 'Client Subscriptions & Quota Adherence',
        columns: [
          { header: 'Client Name', key: 'tenantName' },
          { header: 'Slug', key: 'slug' },
          { header: 'Plan', key: 'planName' },
          { header: 'Sub Status', key: 'status' },
          { header: 'Included Orders Quota', key: 'ordersQuota' },
          { header: 'Included Conversations Quota', key: 'convsQuota' },
        ],
        sqlText: `
          SELECT t.name AS tenant_name, t.slug, pl.name AS plan_name, s.status::text AS status,
                 pl.included_orders_quota, pl.included_conversations_quota
          FROM subscriptions s
          INNER JOIN tenants t ON t.id = s.tenant_id
          INNER JOIN plans pl ON pl.id = s.plan_id
          WHERE ($1::uuid IS NULL OR s.tenant_id = $1::uuid)
          ORDER BY t.name ASC
        `,
        params: [input.tenantId],
        mapRow: (r) => ({
          tenantName: String(r.tenant_name ?? ''),
          slug: String(r.slug ?? ''),
          planName: String(r.plan_name ?? ''),
          status: String(r.status ?? ''),
          ordersQuota: Number(r.included_orders_quota ?? 0),
          convsQuota: Number(r.included_conversations_quota ?? 0),
        }),
      };
    }

    if (input.reportKey === 'finance') {
      return {
        title: 'Operix SaaS MRR & Client Contribution Report',
        columns: [
          { header: 'Client Name', key: 'tenantName' },
          { header: 'Plan', key: 'planName' },
          { header: 'Billing Cycle', key: 'billingCycle' },
          { header: 'Status', key: 'status' },
          { header: 'SaaS Monthly Fee (BDT)', key: 'mrrBdt' },
        ],
        sqlText: `
          SELECT t.name AS tenant_name, pl.name AS plan_name, s.billing_cycle,
                 s.status::text AS status, pl.monthly_price_minor
          FROM subscriptions s
          INNER JOIN tenants t ON t.id = s.tenant_id
          INNER JOIN plans pl ON pl.id = s.plan_id
          WHERE ($1::uuid IS NULL OR s.tenant_id = $1::uuid)
          ORDER BY t.name ASC
        `,
        params: [input.tenantId],
        mapRow: (r) => ({
          tenantName: String(r.tenant_name ?? ''),
          planName: String(r.plan_name ?? ''),
          billingCycle: String(r.billing_cycle ?? ''),
          status: String(r.status ?? ''),
          mrrBdt: formatBdtFromMinor(r.monthly_price_minor),
        }),
      };
    }

    // Default detailed order ledger for both 'orders' & 'operations' exports
    return {
      title:
        input.reportKey === 'orders'
          ? 'Seller Merchandise Orders Export'
          : 'Operations Orders & COD Verification Ledger',
      columns: [
        { header: 'Created (Local)', key: 'createdAt' },
        { header: 'Order Number', key: 'orderNumber' },
        { header: 'Customer Name', key: 'customerName' },
        { header: 'Channel', key: 'sourceChannel' },
        { header: 'Status', key: 'status' },
        { header: 'Payment Method', key: 'paymentMethod' },
        { header: 'Total Merchandise (BDT)', key: 'totalBdt' },
        { header: 'COD Collectible (BDT)', key: 'codBdt' },
      ],
      sqlText: `
        SELECT o.created_at, o.order_number,
               COALESCE(c.display_name, o.shipping_address_snapshot->>'recipientName', 'Customer') AS customer_name,
               COALESCE(o.source_channel::text, 'MANUAL') AS source_channel,
               o.status::text AS status,
               o.payment_method::text AS payment_method,
               o.total_minor,
               o.cod_collectible_minor
        FROM orders o
        LEFT JOIN customers c ON c.id = o.customer_id
        WHERE ($1::uuid IS NULL OR o.tenant_id = $1::uuid)
          AND o.created_at >= $2
          AND o.created_at <= $3
        ORDER BY o.created_at DESC
      `,
      params: [input.tenantId, input.startUtc, input.endUtc],
      mapRow: (r) => ({
        createdAt: formatTimestampInTz(r.created_at, input.timezone),
        orderNumber: String(r.order_number ?? ''),
        customerName: String(r.customer_name ?? ''),
        sourceChannel: String(r.source_channel ?? ''),
        status: String(r.status ?? ''),
        paymentMethod: String(r.payment_method ?? ''),
        totalBdt: formatBdtFromMinor(r.total_minor),
        codBdt: formatBdtFromMinor(r.cod_collectible_minor),
      }),
    };
  }

  async persistExportObject(input: {
    objectKey: string;
    mimeType: string;
    buffer: Buffer;
  }): Promise<void> {
    if (this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: input.objectKey,
          Body: input.buffer,
          ContentType: input.mimeType,
          ContentLength: input.buffer.byteLength,
        }),
      );
      return;
    }

    const rootDir = resolveLocalStorageRoot();
    const targetPath = path.resolve(rootDir, input.objectKey.replace(/^\/+/, ''));
    if (!targetPath.startsWith(`${path.resolve(rootDir)}${path.sep}`)) {
      throw new Error('Unsafe export objectKey path');
    }
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, input.buffer);
    await writeFile(
      `${targetPath}.meta.json`,
      JSON.stringify({ mimeType: input.mimeType, sizeBytes: input.buffer.byteLength }),
      'utf8',
    );
  }

  async deleteExportObject(objectKey: string): Promise<void> {
    if (this.s3Client) {
      await this.s3Client
        .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }))
        .catch(() => undefined);
      return;
    }
    try {
      const rootDir = resolveLocalStorageRoot();
      const targetPath = path.resolve(rootDir, objectKey.replace(/^\/+/, ''));
      if (targetPath.startsWith(`${path.resolve(rootDir)}${path.sep}`)) {
        await rm(targetPath, { force: true });
        await rm(`${targetPath}.meta.json`, { force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  async cleanupExpiredExports(): Promise<number> {
    if (!this.pool) return 0;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
      const expired = await client.query<{ id: string; object_key: string | null }>(
        `SELECT id, object_key
         FROM report_exports
         WHERE status = 'READY' AND expires_at IS NOT NULL AND expires_at < NOW()
         LIMIT 100`,
      );
      for (const row of expired.rows) {
        if (row.object_key) {
          await this.deleteExportObject(row.object_key);
        }
        await client.query(
          `UPDATE report_exports SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1`,
          [row.id],
        );
      }
      await client.query('COMMIT');
      if (expired.rows.length > 0) {
        this.logger.log({ count: expired.rows.length }, 'Cleaned expired report exports');
      }
      return expired.rows.length;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) await this.worker.close().catch(() => undefined);
    if (this.queue) await this.queue.close().catch(() => undefined);
    if (this.notifyQueue) await this.notifyQueue.close().catch(() => undefined);
    if (this.redisClient) await this.redisClient.quit().catch(() => undefined);
    if (this.pool) await this.pool.end().catch(() => undefined);
  }
}
