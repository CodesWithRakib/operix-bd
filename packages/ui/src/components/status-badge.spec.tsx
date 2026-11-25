import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusBadge } from './status-badge';
import { StateBoundary } from './state-boundary';

describe('@operix/ui components', () => {
  it('renders semantic purple styling for UNKNOWN outcomes so operators never confuse with success', () => {
    const html = renderToStaticMarkup(<StatusBadge status="UNKNOWN" />);
    expect(html).toContain('bg-purple-50');
    expect(html).toContain('UNKNOWN');
  });

  it('renders loading, forbidden, error (with requestId), and empty UI states cleanly', () => {
    expect(renderToStaticMarkup(<StateBoundary isLoading>ok</StateBoundary>)).toContain('state-loading');
    expect(renderToStaticMarkup(<StateBoundary isForbidden>ok</StateBoundary>)).toContain('state-forbidden');
    expect(
      renderToStaticMarkup(
        <StateBoundary errorMessage="Timeout" requestId="req-99">
          ok
        </StateBoundary>,
      ),
    ).toContain('req-99');
    expect(renderToStaticMarkup(<StateBoundary isEmpty emptyTitle="No orders">ok</StateBoundary>)).toContain('No orders');
  });
});
