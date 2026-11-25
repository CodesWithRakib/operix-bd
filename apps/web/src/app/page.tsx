import { getLocale } from 'next-intl/server';
import type { SupportedLocale } from '@operix/config';
import { FoundationShell } from '../components/foundation-shell';

export default async function HomePage() {
  const locale = (await getLocale()) as SupportedLocale;
  return <FoundationShell locale={locale} renderedAtIso={new Date().toISOString()} />;
}
