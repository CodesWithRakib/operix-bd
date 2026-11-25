import { DEFAULT_TIMEZONE, type SupportedLocale } from '@operix/config';

export function formatDhakaDateTime(isoUtc: string | Date, locale: SupportedLocale = 'en'): string {
  const date = typeof isoUtc === 'string' ? new Date(isoUtc) : isoUtc;
  const intlLocale = locale === 'bn' ? 'bn-BD' : 'en-GB';
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}
