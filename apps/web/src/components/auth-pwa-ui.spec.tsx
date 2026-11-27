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
import { PasswordStrengthMeter } from './password-strength-meter';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

describe('Auth UI, Brand Assets, and PWA Configuration', () => {
  it('provides required PNG icon, full SVG logo, favicons, PWA icons, and service worker files', () => {
    const publicRoot = resolve(process.cwd(), 'public');
    const requiredFiles = [
      'brand/operix-icon.png',
      'brand/operix-icon-192.png',
      'brand/operix-icon.svg',
      'brand/operix-logo-full.svg',
      'brand/operix-logo-full-dark.svg',
      'icons/icon-192x192.png',
      'icons/icon-512x512.png',
      'icons/icon-maskable-512x512.png',
      'icons/apple-touch-icon.png',
      'favicon-16x16.png',
      'favicon-32x32.png',
      'favicon.ico',
      'sw.js',
    ];
    for (const relPath of requiredFiles) {
      expect(existsSync(resolve(publicRoot, relPath)), `Missing ${relPath}`).toBe(true);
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

  it('renders all AuthIllustration variants cleanly', () => {
    for (const variant of ['login', 'recovery', 'mfa', 'invite'] as const) {
      const html = renderToStaticMarkup(<AuthIllustration variant={variant} />);
      expect(html).toContain('<svg');
      expect(html).toContain('aria-hidden="true"');
    }
  });

  it('renders AuthShell with full SVG logo, illustration, and single level-3 heading in EN and BN', () => {
    const enHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <AuthShell title={enMessages.auth.loginTitle} subtitle={enMessages.auth.loginSubtitle}>
          <div>Login Body</div>
        </AuthShell>
      </NextIntlClientProvider>,
    );
    expect(enHtml).toContain('/brand/operix-logo-full.svg');
    expect(enHtml).toContain('/brand/operix-icon.png');
    expect(enHtml).toContain('Sign in to Operix BD');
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

  it('evaluates password strength and requirement rules in PasswordStrengthMeter', () => {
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
