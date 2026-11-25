import type { SupportedLocale } from '@operix/config';
import { formatBdtMinor, parseBdtStringToMinor } from '@operix/contracts';

export function formatMoney(amountMinor: number, locale: SupportedLocale = 'en'): string {
  return formatBdtMinor(amountMinor, locale);
}

export function tryParseBdtToMinor(raw: string): number | null {
  try {
    return parseBdtStringToMinor(raw);
  } catch {
    return null;
  }
}
