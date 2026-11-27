import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SelectField } from './select';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
} from './sidebar';
import { StateBoundary } from './state-boundary';
import { StatusBadge } from './status-badge';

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

  it('renders customized shadcn Sidebar with SidebarRail and SidebarInset', () => {
    const html = renderToStaticMarkup(
      <SidebarProvider>
        <Sidebar>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Operations</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive>Leads</SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarRail />
        </Sidebar>
        <SidebarInset>Main Content</SidebarInset>
      </SidebarProvider>,
    );

    expect(html).toContain('data-slot="sidebar-wrapper"');
    expect(html).toContain('data-slot="sidebar-rail"');
    expect(html).toContain('data-slot="sidebar-inset"');
    expect(html).toContain('Leads');
    expect(html).toContain('Main Content');
  });

  it('renders SelectField cleanly with empty-string filter option using Radix Select primitives', () => {
    const html = renderToStaticMarkup(
      <SelectField
        aria-label="Filter status"
        value=""
        onValueChange={() => {}}
        options={[
          { value: '', label: 'All Statuses' },
          { value: 'ACTIVE', label: 'Active' },
        ]}
      />,
    );

    expect(html).toContain('data-slot="select-trigger"');
    expect(html).toContain('All Statuses');
  });
});
