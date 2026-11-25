import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from '@operix/config';

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const rawLocale = cookieStore.get('operix_locale')?.value;
  const locale: SupportedLocale = SUPPORTED_LOCALES.includes(rawLocale as SupportedLocale)
    ? (rawLocale as SupportedLocale)
    : DEFAULT_LOCALE;

  const messages = (await import(`../messages/${locale}.json`)).default;

  return {
    locale,
    messages,
  };
});
