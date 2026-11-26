import {
  DEFAULT_TIMEZONE,
  SLA_WARNING_THRESHOLD_PERCENT,
} from '@operix/config';
import type { SlaEventType } from './enums.js';

export interface BusinessHourRule {
  dayOfWeek: number; // 0 = Sunday .. 6 = Saturday
  isOpen: boolean;
  openTime: string; // HH:mm[:ss]
  closeTime: string; // HH:mm[:ss]
}

export interface SlaPauseInterval {
  pausedAt: Date;
  resumedAt: Date | null;
}

export interface CalculateBusinessMinutesInput {
  startedAt: Date;
  endAt: Date;
  pauses?: readonly SlaPauseInterval[];
  businessHours?: readonly BusinessHourRule[];
  holidays?: readonly string[]; // YYYY-MM-DD in target timezone
  timezone?: string;
  useBusinessHours?: boolean;
}

export interface SlaHistoryEventRecord {
  eventType: SlaEventType;
  occurredAt: Date;
  overrideReason?: string | null;
}

interface TimeSpan {
  start: number;
  end: number;
}

function parseTimeToMinutes(value: string): number {
  const [hhRaw, mmRaw] = value.split(':');
  const hh = Number(hhRaw ?? 0);
  const mm = Number(mmRaw ?? 0);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
  return hh * 60 + mm;
}

function getZonedDateParts(
  utcMs: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = Number(part.value);
    }
  }
  const hour = lookup['hour'] === 24 ? 0 : (lookup['hour'] ?? 0);
  return {
    year: lookup['year'] ?? 1970,
    month: lookup['month'] ?? 1,
    day: lookup['day'] ?? 1,
    hour,
    minute: lookup['minute'] ?? 0,
    second: lookup['second'] ?? 0,
  };
}

function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function zonedDateAndMinuteToUtcMs(
  year: number,
  month: number,
  day: number,
  minutesFromMidnight: number,
  timeZone: string,
): number {
  const hh = Math.floor(minutesFromMidnight / 60);
  const mm = minutesFromMidnight % 60;
  const targetAsUtc = Date.UTC(year, month - 1, day, hh, mm, 0, 0);
  let guess = targetAsUtc;
  for (let i = 0; i < 3; i += 1) {
    const actual = getZonedDateParts(guess, timeZone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0,
    );
    const diff = targetAsUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function mergeSpans(spans: readonly TimeSpan[]): TimeSpan[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const merged: TimeSpan[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (curr.start <= last.end) {
      last.end = Math.max(last.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function subtractSpans(baseStart: number, baseEnd: number, pauses: readonly TimeSpan[]): TimeSpan[] {
  let cursor = baseStart;
  const result: TimeSpan[] = [];
  for (const pause of pauses) {
    if (pause.end <= cursor) continue;
    if (pause.start >= baseEnd) break;
    if (pause.start > cursor) {
      result.push({ start: cursor, end: Math.min(baseEnd, pause.start) });
    }
    cursor = Math.max(cursor, Math.min(baseEnd, pause.end));
  }
  if (cursor < baseEnd) {
    result.push({ start: cursor, end: baseEnd });
  }
  return result;
}

/**
 * Pure deterministic business-minute calculator across DST-free Asia/Dhaka (or any IANA timezone),
 * subtracting pause intervals and excluding closed weekdays and BD holiday dates.
 */
export function calculateBusinessMinutes(input: CalculateBusinessMinutesInput): number {
  const startMs = input.startedAt.getTime();
  const endMs = input.endAt.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }

  const rawPauses: TimeSpan[] = [];
  for (const pause of input.pauses ?? []) {
    const ps = Math.max(startMs, pause.pausedAt.getTime());
    const pe = Math.min(endMs, (pause.resumedAt ?? input.endAt).getTime());
    if (pe > ps) {
      rawPauses.push({ start: ps, end: pe });
    }
  }
  const activeSpans = subtractSpans(startMs, endMs, mergeSpans(rawPauses));
  if (activeSpans.length === 0) {
    return 0;
  }

  const useHours = input.useBusinessHours ?? true;
  const hoursList = input.businessHours ?? [];
  if (!useHours || hoursList.length === 0) {
    const totalMs = activeSpans.reduce((acc, s) => acc + (s.end - s.start), 0);
    return Math.max(0, Math.floor(totalMs / 60_000));
  }

  const timeZone = input.timezone || DEFAULT_TIMEZONE;
  const holidaySet = new Set(input.holidays ?? []);
  const hoursByDay = new Map<number, { isOpen: boolean; openMin: number; closeMin: number }>();
  for (const rule of hoursList) {
    hoursByDay.set(rule.dayOfWeek, {
      isOpen: rule.isOpen,
      openMin: parseTimeToMinutes(rule.openTime),
      closeMin: parseTimeToMinutes(rule.closeTime),
    });
  }

  const startLocal = getZonedDateParts(startMs, timeZone);
  const endLocal = getZonedDateParts(endMs, timeZone);

  const cursorDateUtc = new Date(Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day - 1));
  const lastDateUtcMs = Date.UTC(endLocal.year, endLocal.month - 1, endLocal.day + 1);

  let totalBusinessMs = 0;
  while (cursorDateUtc.getTime() <= lastDateUtcMs) {
    const y = cursorDateUtc.getUTCFullYear();
    const m = cursorDateUtc.getUTCMonth() + 1;
    const d = cursorDateUtc.getUTCDate();
    const dayOfWeek = cursorDateUtc.getUTCDay();
    const dateKey = formatDateKey(y, m, d);

    const rule = hoursByDay.get(dayOfWeek);
    if (rule && rule.isOpen && rule.closeMin > rule.openMin && !holidaySet.has(dateKey)) {
      const winStart = zonedDateAndMinuteToUtcMs(y, m, d, rule.openMin, timeZone);
      const winEnd = zonedDateAndMinuteToUtcMs(y, m, d, rule.closeMin, timeZone);
      for (const span of activeSpans) {
        const overlapStart = Math.max(winStart, span.start);
        const overlapEnd = Math.min(winEnd, span.end);
        if (overlapEnd > overlapStart) {
          totalBusinessMs += overlapEnd - overlapStart;
        }
      }
    }

    cursorDateUtc.setUTCDate(cursorDateUtc.getUTCDate() + 1);
  }

  return Math.max(0, Math.floor(totalBusinessMs / 60_000));
}

export function reconstructSlaTimeline(input: {
  events: readonly SlaHistoryEventRecord[];
  targetMinutes: number;
  businessHours: readonly BusinessHourRule[];
  holidays: readonly string[];
  timezone: string;
  useBusinessHours: boolean;
  now?: Date;
}): {
  elapsedBusinessMinutes: number;
  remainingBusinessMinutes: number;
  percentUsed: number;
  currentState: SlaEventType;
  startedAt: Date;
  lastEventAt: Date;
  overrideReason: string | null;
} {
  const sorted = [...input.events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );
  const startedAt = sorted[0]!.occurredAt;
  const lastEvent = sorted[sorted.length - 1]!;
  const now = input.now ?? new Date();

  const pauses: SlaPauseInterval[] = [];
  let openPauseStart: Date | null = null;
  let terminalAt: Date | null = null;
  let terminalState: SlaEventType | null = null;
  let overrideReason: string | null = null;

  for (const ev of sorted) {
    if (ev.eventType === 'PAUSED' && !openPauseStart) {
      openPauseStart = ev.occurredAt;
    } else if (ev.eventType === 'RESUMED' && openPauseStart) {
      pauses.push({ pausedAt: openPauseStart, resumedAt: ev.occurredAt });
      openPauseStart = null;
    } else if (ev.eventType === 'MET' || ev.eventType === 'OVERRIDDEN') {
      terminalAt = ev.occurredAt;
      terminalState = ev.eventType;
      if (ev.overrideReason) {
        overrideReason = ev.overrideReason;
      }
    }
  }

  if (openPauseStart) {
    pauses.push({ pausedAt: openPauseStart, resumedAt: terminalAt ?? now });
  }

  const effectiveEnd = terminalAt ?? now;
  const elapsedBusinessMinutes = calculateBusinessMinutes({
    startedAt,
    endAt: effectiveEnd,
    pauses,
    businessHours: input.businessHours,
    holidays: input.holidays,
    timezone: input.timezone,
    useBusinessHours: input.useBusinessHours,
  });

  const target = Math.max(1, input.targetMinutes);
  const remainingBusinessMinutes = target - elapsedBusinessMinutes;
  const percentUsed = Math.round((elapsedBusinessMinutes / target) * 100);

  let currentState: SlaEventType;
  if (terminalState) {
    currentState = terminalState;
  } else if (openPauseStart) {
    currentState = 'PAUSED';
  } else if (elapsedBusinessMinutes >= target) {
    currentState = 'BREACHED';
  } else if (percentUsed >= SLA_WARNING_THRESHOLD_PERCENT) {
    currentState = 'WARNING';
  } else {
    currentState = 'STARTED';
  }

  return {
    elapsedBusinessMinutes,
    remainingBusinessMinutes,
    percentUsed,
    currentState,
    startedAt,
    lastEventAt: lastEvent.occurredAt,
    overrideReason: overrideReason ?? lastEvent.overrideReason ?? null,
  };
}
