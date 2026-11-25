import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChannelBadge } from './ChannelIcon';
import { DeliveryStatusIndicator } from './DeliveryStatusIndicator';

describe('Phase 06 Inbox UI Components (TEST-017)', () => {
  it('renders distinct delivery states and retry actions for FAILED and UNKNOWN', () => {
    const queued = renderToStaticMarkup(createElement(DeliveryStatusIndicator, { status: 'QUEUED' }));
    const sending = renderToStaticMarkup(createElement(DeliveryStatusIndicator, { status: 'SENDING' }));
    const sent = renderToStaticMarkup(createElement(DeliveryStatusIndicator, { status: 'SENT' }));
    const delivered = renderToStaticMarkup(
      createElement(DeliveryStatusIndicator, { status: 'DELIVERED' }),
    );
    const read = renderToStaticMarkup(createElement(DeliveryStatusIndicator, { status: 'READ' }));
    const failed = renderToStaticMarkup(
      createElement(DeliveryStatusIndicator, {
        status: 'FAILED',
        errorMessage: 'Meta rate limit',
        onRetry: () => undefined,
      }),
    );
    const unknown = renderToStaticMarkup(
      createElement(DeliveryStatusIndicator, {
        status: 'UNKNOWN',
        errorMessage: 'Provider timeout',
        onRetry: () => undefined,
      }),
    );

    expect(queued).toContain('Queued');
    expect(sending).toContain('Sending');
    expect(sent).toContain('Sent');
    expect(delivered).toContain('Delivered');
    expect(read).toContain('Read');
    expect(failed).toContain('Failed: Meta rate limit');
    expect(failed).toContain('Retry');
    expect(unknown).toContain('Outcome unknown (timeout)');
    expect(unknown).toContain('Retry');
  });

  it('renders distinct badges for all 4 channels', () => {
    expect(renderToStaticMarkup(createElement(ChannelBadge, { channel: 'MESSENGER' }))).toContain(
      'Messenger',
    );
    expect(renderToStaticMarkup(createElement(ChannelBadge, { channel: 'INSTAGRAM' }))).toContain(
      'Instagram',
    );
    expect(renderToStaticMarkup(createElement(ChannelBadge, { channel: 'WHATSAPP' }))).toContain(
      'WhatsApp',
    );
    expect(renderToStaticMarkup(createElement(ChannelBadge, { channel: 'WEBSITE_CHAT' }))).toContain(
      'Web Chat',
    );
  });
});
