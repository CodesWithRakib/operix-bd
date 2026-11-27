/**
 * BulkSMSBD (https://bulksmsbd.net) HTTP client shared by the API and the worker.
 *
 * The gateway answers HTTP 200 even for rejected requests; success is signalled only by
 * `response_code === 202` in the JSON body, so the body must always be inspected.
 */

export interface SmsGatewayConfig {
  url: string;
  apiKey: string;
  senderId: string;
  timeoutMs: number;
  /** When true, only numbers listed in `trapNumbers` are actually sent to. */
  safeMode: boolean;
  trapNumbers: readonly string[];
}

export interface SmsGatewayResult {
  outcome: 'SENT' | 'SKIPPED' | 'FAILED';
  providerMessageId: string | null;
  errorMessage: string | null;
}

export const SMS_GATEWAY_PROVIDER = 'BULKSMSBD';

const BULKSMSBD_SUCCESS_CODE = 202;

const BULKSMSBD_ERROR_MESSAGES: Record<number, string> = {
  1001: 'Invalid number',
  1002: 'Sender ID not correct or disabled',
  1003: 'Required fields missing',
  1005: 'Provider internal error',
  1006: 'Balance validity not available',
  1007: 'Insufficient balance',
  1011: 'User ID not found',
  1012: 'Masking SMS must be sent in Bengali',
  1013: 'Sender ID not found for this API key',
  1031: 'Provider account not verified',
  1032: 'Server IP not whitelisted in provider panel',
};

/**
 * Normalizes a Bangladeshi mobile number to the `8801XXXXXXXXX` form the gateway expects.
 * Returns null when the input is not a valid BD mobile number.
 */
export function normalizeBdMsisdn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  let local: string;
  if (digits.startsWith('880')) local = digits.slice(3);
  else if (digits.startsWith('0')) local = digits.slice(1);
  else local = digits;
  return /^1[3-9]\d{8}$/.test(local) ? `880${local}` : null;
}

export function parseSmsTrapNumbers(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((n) => normalizeBdMsisdn(n.trim()))
    .filter((n): n is string => n !== null);
}

export async function sendBulkSmsBd(
  config: SmsGatewayConfig,
  input: { to: string | null | undefined; message: string },
  fetchImpl: typeof fetch = fetch,
): Promise<SmsGatewayResult> {
  const number = normalizeBdMsisdn(input.to);
  if (!number) {
    return { outcome: 'FAILED', providerMessageId: null, errorMessage: 'Invalid Bangladeshi mobile number' };
  }

  if (config.safeMode && !config.trapNumbers.includes(number)) {
    return {
      outcome: 'SKIPPED',
      providerMessageId: null,
      errorMessage: 'SKIPPED: SMS_DEV_SAFE_MODE active and recipient is not a trap number',
    };
  }

  const body = new URLSearchParams({
    api_key: config.apiKey,
    type: 'text',
    number,
    senderid: config.senderId,
    message: input.message,
  });

  try {
    const res = await fetchImpl(config.url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(config.timeoutMs),
    });

    if (!res.ok) {
      return { outcome: 'FAILED', providerMessageId: null, errorMessage: `SMS gateway HTTP ${res.status}` };
    }

    const json = (await res.json().catch(() => null)) as {
      response_code?: number | string;
      message_id?: number | string;
      error_message?: string;
    } | null;
    const code = Number(json?.response_code);

    if (code !== BULKSMSBD_SUCCESS_CODE) {
      const reason = BULKSMSBD_ERROR_MESSAGES[code] ?? json?.error_message ?? 'Unrecognized gateway response';
      return {
        outcome: 'FAILED',
        providerMessageId: null,
        errorMessage: `SMS gateway code ${Number.isNaN(code) ? 'unknown' : code}: ${reason}`.slice(0, 500),
      };
    }

    return {
      outcome: 'SENT',
      providerMessageId: json?.message_id != null ? String(json.message_id) : `bulksmsbd-${Date.now()}`,
      errorMessage: null,
    };
  } catch (err) {
    return {
      outcome: 'FAILED',
      providerMessageId: null,
      errorMessage: (err instanceof Error ? err.message : String(err)).slice(0, 500),
    };
  }
}
