import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isOriginAllowed, validateAllowedWidgetOrigin } from '@operix/contracts';
import { Badge, StatusBadge } from '@operix/ui';
import { describe, expect, it } from 'vitest';

describe('Phase 07 & 08 Channel, Widget & Webhook UI Primitives', () => {
  it('renders connection and webhook telemetry badges cleanly', () => {
    const expiredHtml = renderToStaticMarkup(createElement(StatusBadge, { status: 'EXPIRED' }));
    const disconnectedHtml = renderToStaticMarkup(
      createElement(StatusBadge, { status: 'DISCONNECTED' }),
    );
    const processedHtml = renderToStaticMarkup(createElement(StatusBadge, { status: 'PROCESSED' }));
    const sandboxBadge = renderToStaticMarkup(
      createElement(Badge, { tone: 'warning' }, 'Dev Sandbox Mode'),
    );

    expect(expiredHtml).toContain('EXPIRED');
    expect(disconnectedHtml).toContain('DISCONNECTED');
    expect(processedHtml).toContain('PROCESSED');
    expect(sandboxBadge).toContain('Dev Sandbox Mode');
  });

  it('validates allowed HTTPS storefront origins consistently for customizer UI', () => {
    expect(validateAllowedWidgetOrigin('https://store.example.com/', false)).toBe(
      'https://store.example.com',
    );
    expect(isOriginAllowed('https://store.example.com', ['https://store.example.com'])).toBe(true);
    expect(isOriginAllowed('https://evil.com', ['https://store.example.com'])).toBe(false);
  });
});
