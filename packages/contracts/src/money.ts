import { z } from 'zod';
import { POYSHA_PER_BDT, type SupportedLocale } from '@operix/config';

export const MinorUnitSchema = z.number().int().nonnegative();
export type MinorUnit = z.infer<typeof MinorUnitSchema>;

export const CurrencyCodeSchema = z.literal('BDT');
export type CurrencyCode = z.infer<typeof CurrencyCodeSchema>;

/**
 * Parses a decimal BDT string (`"149.99"`, `"70"`, `"1,250.5"`) into integer poysha minor units
 * using string arithmetic to avoid IEEE-754 floating-point precision loss.
 */
export function parseBdtStringToMinor(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Invalid BDT amount string: "${raw}"`);
  }
  const [wholePart = '0', fracPart = ''] = cleaned.split('.');
  const paddedFrac = fracPart.padEnd(2, '0');
  const minor = Number(wholePart) * POYSHA_PER_BDT + Number(paddedFrac);
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new Error(`BDT amount out of safe integer bounds: "${raw}"`);
  }
  return minor;
}

/**
 * Formats integer BDT poysha (`7000` -> `৳ 70.00` or Bangla digits `৳ ৭০.০০`).
 */
export function formatBdtMinor(amountMinor: number, locale: SupportedLocale = 'en'): string {
  const major = amountMinor / POYSHA_PER_BDT;
  const intlLocale = locale === 'bn' ? 'bn-BD' : 'en-BD';
  const formatted = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(major);
  return `৳ ${formatted}`;
}
