import { DomainException } from '../../common/errors/domain.exception.js';
import {
  CourierAmbiguousError,
  CourierAuthError,
  type CourierHttpFetch,
  CourierRejectedError,
} from './courier-provider.interface.js';

const DEFAULT_COURIER_TIMEOUT_MS = 12_000;

export const defaultCourierHttpFetch: CourierHttpFetch = async (url, init) => {
  const timeoutMs = init.timeoutMs ?? DEFAULT_COURIER_TIMEOUT_MS;
  const { timeoutMs: _omitted, ...rest } = init;
  void _omitted;
  return fetch(url, {
    ...rest,
    signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
  });
};

export async function requestCourierJson(
  url: string,
  init: RequestInit & { timeoutMs?: number },
  httpFetch: CourierHttpFetch = defaultCourierHttpFetch,
  providerLabel = 'Courier API',
): Promise<Record<string, unknown>> {
  let response: Awaited<ReturnType<CourierHttpFetch>>;
  try {
    response = await httpFetch(url, {
      timeoutMs: init.timeoutMs ?? DEFAULT_COURIER_TIMEOUT_MS,
      ...init,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new CourierAmbiguousError(
      `${providerLabel} network/timeout error (${msg}); reconciliation required before retry.`,
      'NETWORK_OR_TIMEOUT',
    );
  }

  let parsedBody: Record<string, unknown> = {};
  try {
    const rawText = await response.text();
    if (rawText.trim().length > 0) {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedBody = parsed as Record<string, unknown>;
      } else {
        parsedBody = { data: parsed };
      }
    }
  } catch {
    if (response.status >= 500) {
      throw new CourierAmbiguousError(
        `${providerLabel} returned unreadable 5xx response (${response.status}).`,
        `HTTP_${response.status}`,
      );
    }
  }

  if (response.status === 401 || response.status === 403) {
    throw new CourierAuthError(`${providerLabel} authentication failed (HTTP ${response.status}).`);
  }

  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    throw new CourierAmbiguousError(
      `${providerLabel} transient/ambiguous failure (HTTP ${response.status}).`,
      `HTTP_${response.status}`,
    );
  }

  if (!response.ok) {
    const msg =
      typeof parsedBody.message === 'string'
        ? parsedBody.message
        : `${providerLabel} rejected shipment request (HTTP ${response.status}).`;
    throw new CourierRejectedError(msg, parsedBody);
  }

  return parsedBody;
}

export function assertNonProductionOrConfigured(flag: boolean, message: string): void {
  if (!flag) {
    throw new DomainException('CHANNEL_NOT_CONNECTED', message);
  }
}

export function pickString(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

export function pickNumber(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const num = Number(val);
      if (Number.isFinite(num)) {
        return num;
      }
    }
  }
  return null;
}

export function safeEqualString(expected: string, supplied: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  return a.length > 0 && a.length === b.length && a.equals(b);
}
