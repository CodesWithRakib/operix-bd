import {
  DEFAULT_CURRENCY,
  DEFAULT_TIMEZONE,
  REPORT_MAX_QUERY_DAYS,
} from '@operix/config';
import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import {
  ReportExportFormatSchema,
  ReportExportStatusSchema,
  ReportGroupBySchema,
  ReportKeySchema,
} from './enums.js';

const DateYmdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date');

export function isValidIanaTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function diffDaysInclusive(dateFrom: string, dateTo: string): number {
  const fromMs = Date.parse(`${dateFrom}T00:00:00.000Z`);
  const toMs = Date.parse(`${dateTo}T00:00:00.000Z`);
  return Math.floor((toMs - fromMs) / 86_400_000) + 1;
}

export const ReportQuerySchema = z
  .object({
    dateFrom: DateYmdSchema.optional(),
    dateTo: DateYmdSchema.optional(),
    groupBy: ReportGroupBySchema.default('day'),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(isValidIanaTimezone, 'Invalid IANA timezone')
      .optional(),
  })
  .refine(
    (val) => {
      if (!val.dateFrom || !val.dateTo) return true;
      return val.dateTo >= val.dateFrom;
    },
    { message: 'dateTo must be greater than or equal to dateFrom', path: ['dateTo'] },
  )
  .refine(
    (val) => {
      if (!val.dateFrom || !val.dateTo) return true;
      return diffDaysInclusive(val.dateFrom, val.dateTo) <= REPORT_MAX_QUERY_DAYS;
    },
    {
      message: `Date window cannot exceed ${REPORT_MAX_QUERY_DAYS} days; use async exports for larger archives.`,
      path: ['dateTo'],
    },
  );
export type ReportQueryDto = z.infer<typeof ReportQuerySchema>;

export const CreateReportExportSchema = z.object({
  reportKey: ReportKeySchema,
  format: ReportExportFormatSchema,
  filters: z
    .object({
      dateFrom: DateYmdSchema,
      dateTo: DateYmdSchema,
      groupBy: ReportGroupBySchema.default('day'),
      timezone: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .refine(isValidIanaTimezone, 'Invalid IANA timezone')
        .optional(),
    })
    .refine((val) => val.dateTo >= val.dateFrom, {
      message: 'dateTo must be greater than or equal to dateFrom',
      path: ['dateTo'],
    }),
});
export type CreateReportExportDto = z.infer<typeof CreateReportExportSchema>;

export const ReportExportsListQuerySchema = OffsetPaginationQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  reportKey: ReportKeySchema.optional(),
});
export type ReportExportsListQueryDto = z.infer<typeof ReportExportsListQuerySchema>;

export interface ReportKpiCardDto {
  key: string;
  label: string;
  value: number;
  unit: 'count' | 'currency_minor' | 'percent' | 'minutes';
  formattedValue: string;
  subtitle?: string;
  linkHref?: string;
}

export interface ReportTimeBucketDto {
  bucketDate: string;
  label: string;
  ordersCount: number;
  ordersGmvMinor: number;
  deliveredCount: number;
  returnedCount: number;
  codCollectedMinor: number;
  conversationsCount: number;
  avgFrtBusinessMinutes: number;
  slaMetCount: number;
  slaBreachedCount: number;
}

export interface ReportBreakdownItemDto {
  key: string;
  label: string;
  count: number;
  secondaryCount?: number;
  amountMinor?: number;
  ratePercent?: number;
}

export interface ReportAlertItemDto {
  severity: 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
  href: string;
}

export interface ReportDataCompletenessDto {
  isComplete: boolean;
  unknownShipments: number;
  pendingCourierSync: number;
  warnings: string[];
}

export interface ReportPayloadDto {
  reportKey: z.infer<typeof ReportKeySchema>;
  dateFrom: string;
  dateTo: string;
  groupBy: z.infer<typeof ReportGroupBySchema>;
  timezone: string;
  currency: typeof DEFAULT_CURRENCY;
  scopeLabel: string;
  isPlatformInternal: boolean;
  kpis: ReportKpiCardDto[];
  series: ReportTimeBucketDto[];
  breakdown: ReportBreakdownItemDto[];
  secondaryBreakdown: ReportBreakdownItemDto[];
  alerts: ReportAlertItemDto[];
  dataCompleteness: ReportDataCompletenessDto;
}

export interface ReportExportDto {
  id: string;
  tenantId: string | null;
  reportKey: z.infer<typeof ReportKeySchema>;
  format: z.infer<typeof ReportExportFormatSchema>;
  status: z.infer<typeof ReportExportStatusSchema>;
  filtersJson: Record<string, unknown>;
  rowCount: number;
  objectKey: string | null;
  downloadUrl: string | null;
  expiresAt: string | null;
  errorMessage: string | null;
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
}

function getTzParts(date: Date, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
    second: pick('second'),
  };
}

function localWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  timezone: string,
): Date {
  const wallUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const guess = new Date(wallUtc);
  const p1 = getTzParts(guess, timezone);
  const shown1 = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second, ms);
  const offset1 = shown1 - wallUtc;
  const candidate = new Date(wallUtc - offset1);
  const p2 = getTzParts(candidate, timezone);
  const shown2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second, ms);
  const offset2 = shown2 - (wallUtc - offset1);
  return new Date(wallUtc - offset2);
}

/**
 * Formats a UTC Date instant into a canonical YYYY-MM-DD date string inside `timezone` (default Asia/Dhaka).
 */
export function formatDateInTimezone(date: Date, timezone: string = DEFAULT_TIMEZONE): string {
  const p = getTzParts(date, timezone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Converts [dateFrom 00:00:00.000, dateTo 23:59:59.999] in tenant timezone into exact UTC Date bounds.
 */
export function resolveReportUtcWindow(input: {
  dateFrom?: string;
  dateTo?: string;
  timezone?: string;
  now?: Date;
}): {
  timezone: string;
  dateFrom: string;
  dateTo: string;
  startUtc: Date;
  endUtc: Date;
} {
  const timezone = input.timezone && isValidIanaTimezone(input.timezone) ? input.timezone : DEFAULT_TIMEZONE;
  const refNow = input.now ?? new Date();
  const defaultTo = formatDateInTimezone(refNow, timezone);
  const thirtyDaysAgo = new Date(refNow.getTime() - 29 * 86_400_000);
  const defaultFrom = formatDateInTimezone(thirtyDaysAgo, timezone);

  const dateFrom = input.dateFrom ?? defaultFrom;
  const dateTo = input.dateTo ?? (dateFrom > defaultTo ? dateFrom : defaultTo);

  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);

  const startUtc = localWallClockToUtc(fy ?? 2026, fm ?? 1, fd ?? 1, 0, 0, 0, 0, timezone);
  const endUtc = localWallClockToUtc(ty ?? 2026, tm ?? 1, td ?? 1, 23, 59, 59, 999, timezone);

  return { timezone, dateFrom, dateTo, startUtc, endUtc };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Canonical MOD-012 KPI: COD Confirmation Rate = (confirmed / totalCompleted) * 100
 */
export function computeCodConfirmationRate(confirmedCount: number, totalCompletedCount: number): number {
  if (totalCompletedCount <= 0) return 0;
  return round1((confirmedCount / totalCompletedCount) * 100);
}

/**
 * Canonical MOD-012 KPI: Delivery Success Rate = (delivered / (delivered + returned)) * 100.
 * Explicitly excludes IN_TRANSIT and UNKNOWN shipments from denominator.
 */
export function computeDeliverySuccessRate(input: {
  delivered: number;
  returned: number;
}): number {
  const denominator = Math.max(0, input.delivered) + Math.max(0, input.returned);
  if (denominator === 0) return 0;
  return round1((Math.max(0, input.delivered) / denominator) * 100);
}

/**
 * Canonical MOD-012 KPI: Repeat Customer Rate = (customers with >= 2 non-cancelled orders / total ordering customers) * 100.
 */
export function computeRepeatCustomerRate(
  repeatCustomersCount: number,
  totalOrderingCustomersCount: number,
): number {
  if (totalOrderingCustomersCount <= 0) return 0;
  return round1((repeatCustomersCount / totalOrderingCustomersCount) * 100);
}

/**
 * Canonical MOD-012 Internal Financial KPI: Client Gross Contribution = SaaS Revenue - Staff Cost - Direct Expenses.
 * Seller COD / GMV is intentionally never mixed into this calculation.
 */
export function computeClientGrossContributionMinor(input: {
  invoicedSaasRevenueMinor: number;
  allocatedStaffCostMinor: number;
  directExpensesMinor: number;
}): number {
  return (
    Math.round(input.invoicedSaasRevenueMinor) -
    Math.round(input.allocatedStaffCostMinor) -
    Math.round(input.directExpensesMinor)
  );
}

/**
 * Produces explicit MOD-012 data completeness warnings when shipments have UNKNOWN state or stale syncs.
 */
export function buildReportDataCompleteness(input: {
  unknownShipments: number;
  pendingCourierSync: number;
}): ReportDataCompletenessDto {
  const unknownShipments = Math.max(0, Math.round(input.unknownShipments));
  const pendingCourierSync = Math.max(0, Math.round(input.pendingCourierSync));
  const warnings: string[] = [];

  if (unknownShipments > 0) {
    warnings.push(
      `${unknownShipments} shipment${unknownShipments === 1 ? ' is' : 's are'} in UNKNOWN state awaiting manual reconciliation.`,
    );
  }
  if (pendingCourierSync > 0) {
    warnings.push(
      `${pendingCourierSync} active shipment${pendingCourierSync === 1 ? ' is' : 's are'} pending courier tracking sync.`,
    );
  }

  return {
    isComplete: warnings.length === 0,
    unknownShipments,
    pendingCourierSync,
    warnings,
  };
}
