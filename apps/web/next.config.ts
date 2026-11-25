import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  transpilePackages: ['@operix/ui', '@operix/contracts', '@operix/config'],
  poweredByHeader: false,
};

export default withNextIntl(nextConfig);
