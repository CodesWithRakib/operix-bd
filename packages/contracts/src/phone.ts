import { z } from 'zod';

const BD_PHONE_CANONICAL_REGEX = /^\+8801[3-9]\d{8}$/;

/**
 * Normalizes Bangladesh mobile inputs (`017...`, `88017...`, `+88017...`, with spaces/dashes)
 * to strict E.164 `+8801XXXXXXXXX`. Throws if invalid.
 */
export function normalizeBdPhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '');

  if (BD_PHONE_CANONICAL_REGEX.test(cleaned)) {
    return cleaned;
  }
  if (/^8801[3-9]\d{8}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^01[3-9]\d{8}$/.test(cleaned)) {
    return `+88${cleaned}`;
  }

  throw new Error('Must be a valid Bangladesh mobile number (013-019, 11 local digits).');
}

export function tryNormalizeBdPhone(raw: string): string | null {
  try {
    return normalizeBdPhone(raw);
  } catch {
    return null;
  }
}

export const BdPhoneSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const normalized = tryNormalizeBdPhone(val);
    if (!normalized) {
      ctx.addIssue({
        code: 'custom',
        message: 'Must be a valid Bangladesh mobile number (013-019, 11 digits).',
      });
      return z.NEVER;
    }
    return normalized;
  });

/**
 * Masks normalized `+8801712345678` -> `+88017****5678` for non-privileged views.
 */
export function maskBdPhone(normalizedOrRaw: string): string {
  const normalized = tryNormalizeBdPhone(normalizedOrRaw);
  if (!normalized) {
    return '****';
  }
  return `${normalized.slice(0, 6)}****${normalized.slice(-4)}`;
}
