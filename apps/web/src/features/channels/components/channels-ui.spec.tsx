import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Badge, StatusBadge } from '@operix/ui';
import { describe, expect, it } from 'vitest';

describe('Phase 07 Channel & Webhook UI Primitives', () => {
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
});
