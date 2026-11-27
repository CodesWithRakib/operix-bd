import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DataTable, PaginationBar } from './data-table';

describe('DataTable sorting & PaginationBar', () => {
  it('renders sortable headers with aria-sort and interactive sort buttons', () => {
    const html = renderToStaticMarkup(
      <DataTable
        data={[{ id: '1', name: 'Amina', total: 2500 }]}
        getRowKey={(r) => r.id}
        sorting={{
          sortBy: 'total',
          sortOrder: 'desc',
          onSortChange: vi.fn(),
        }}
        columns={[
          {
            key: 'name',
            header: 'Customer',
            sortable: true,
            render: (r) => r.name,
          },
          {
            key: 'total',
            header: 'Total',
            sortable: true,
            render: (r) => r.total,
          },
          {
            key: 'actions',
            header: 'Actions',
            render: () => 'Edit',
          },
        ]}
      />,
    );

    expect(html).toContain('aria-sort="none"');
    expect(html).toContain('aria-sort="descending"');
    expect(html).toContain('<button type="button"');
    expect(html).toContain('Actions</th>');
  });

  it('renders PaginationBar only when totalPages > 1 and supports standalone mode', () => {
    expect(
      renderToStaticMarkup(
        <PaginationBar page={1} totalPages={1} total={8} onPageChange={vi.fn()} />,
      ),
    ).toBe('');

    const html = renderToStaticMarkup(
      <PaginationBar
        standalone
        page={2}
        totalPages={5}
        total={120}
        onPageChange={vi.fn()}
      />,
    );
    expect(html).toContain('Total: 120');
    expect(html).toContain('2 / 5');
    expect(html).toContain('rounded-xl');
  });
});
