import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '../messages/en.json';
import bnMessages from '../messages/bn.json';
import manifest from '../app/manifest';
import { AuthIllustration } from './auth-illustration';
import { AuthShell } from './auth-shell';
import { BrandIcon, BrandLogo } from './brand-logo';
import { DEV_SEEDED_ACCOUNTS, DevLoginCredentials } from './dev-login-credentials';
import { PasswordStrengthMeter } from './password-strength-meter';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

describe('Auth UI, Brand Assets, Dev Credentials, and Serwist PWA', () => {
  it('provides PNG icon, full SVG logo, favicons, PWA icons, and Serwist worker routes', () => {
    const webRoot = process.cwd();
    const requiredPublicFiles = [
      'public/brand/operix-icon.png',
      'public/brand/operix-icon-192.png',
      'public/brand/operix-icon.svg',
      'public/brand/operix-logo-full.svg',
      'public/brand/operix-logo-full-dark.svg',
      'public/icons/icon-192x192.png',
      'public/icons/icon-512x512.png',
      'public/icons/icon-maskable-512x512.png',
      'public/icons/apple-touch-icon.png',
      'public/favicon-16x16.png',
      'public/favicon-32x32.png',
      'public/favicon.ico',
      'src/app/sw.ts',
      'src/app/serwist/[path]/route.ts',
    ];
    for (const relPath of requiredPublicFiles) {
      expect(existsSync(resolve(webRoot, relPath)), `Missing ${relPath}`).toBe(true);
    }
  });

  it('generates valid PWA manifest metadata with icons and shortcuts', () => {
    const m = manifest();
    expect(m.name).toContain('Operix BD');
    expect(m.short_name).toBe('Operix BD');
    expect(m.display).toBe('standalone');
    expect(m.theme_color).toBe('#0f766e');
    expect(m.start_url).toBe('/login');
    expect(m.icons?.some((i) => i.purpose === 'maskable')).toBe(true);
    expect(m.shortcuts?.length).toBeGreaterThanOrEqual(2);
  });

  it('renders BrandIcon as PNG and BrandLogo as full SVG', () => {
    const iconHtml = renderToStaticMarkup(<BrandIcon size={32} />);
    const logoHtml = renderToStaticMarkup(<BrandLogo />);
    expect(iconHtml).toContain('/brand/operix-icon.png');
    expect(logoHtml).toContain('/brand/operix-logo-full.svg');
  });

  it('renders clean login illustration and AuthShell without header install clutter', () => {
    const enHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <AuthShell
          title={enMessages.auth.loginTitle}
          subtitle={enMessages.auth.loginSubtitle}
          illustration={<AuthIllustration />}
        >
          <div>Login Body</div>
        </AuthShell>
      </NextIntlClientProvider>,
    );
    expect(enHtml).toContain('/brand/operix-logo-full.svg');
    expect(enHtml).toContain('Sign in to Operix BD');
    expect(enHtml).not.toContain('Install App');
    expect(enHtml.match(/<h3\b/g)?.length).toBe(1);

    const bnHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="bn" timeZone="Asia/Dhaka" messages={bnMessages}>
        <AuthShell title={bnMessages.auth.loginTitle} subtitle={bnMessages.auth.loginSubtitle}>
          <div>Login Body</div>
        </AuthShell>
      </NextIntlClientProvider>,
    );
    expect(bnHtml).toContain('অপেরিক্স বিডিতে সাইন ইন করুন');
    expect(bnHtml.match(/<h3\b/g)?.length).toBe(1);
  });

  it('renders all 12 seeded dev user credentials in non-production environments', () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <DevLoginCredentials selectedEmail="" onSelect={vi.fn()} />
      </NextIntlClientProvider>,
    );
    expect(DEV_SEEDED_ACCOUNTS.length).toBe(12);
    for (const acc of DEV_SEEDED_ACCOUNTS) {
      expect(html).toContain(acc.email);
    }
  });

  it('evaluates password strength cleanly in PasswordStrengthMeter', () => {
    const weakHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <PasswordStrengthMeter password="short" />
      </NextIntlClientProvider>,
    );
    expect(weakHtml).toContain('Weak');

    const strongHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <PasswordStrengthMeter password="OperixStrong#2026" />
      </NextIntlClientProvider>,
    );
    expect(strongHtml).toContain('Strong');
  });
});
