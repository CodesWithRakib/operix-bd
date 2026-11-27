'use client';

import { useTranslations } from 'next-intl';
import type { PermissionCatalogDto } from '@operix/contracts';
import { DataTable, Input, PageHeader, type DataTableColumn } from '@operix/ui';
import { parseRtkError } from '../../../../../lib/auth-routing';
import { useTableQueryState } from '../../../../../lib/use-table-query-state';
import { useGetPermissionsCatalogQuery } from '../../../../../store/api-slice';

export default function PermissionsCatalogPage() {
  const tWs = useTranslations('workspace');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'permId',
      initialSortOrder: 'asc',
    });

  const query = useGetPermissionsCatalogQuery({
    page,
    limit: 50,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });

  const items = query.data?.data ?? [];
  const pagination = query.data?.meta?.pagination;
  const totalCount = pagination && 'total' in pagination ? pagination.total : items.length;
  const parsedErr = parseRtkError(query.error);

  const columns: DataTableColumn<PermissionCatalogDto>[] = [
    {
      key: 'permId',
      header: 'ID',
      sortable: true,
      className: 'whitespace-nowrap font-mono text-[11px] font-medium',
      render: (perm) => perm.permId,
    },
    {
      key: 'key',
      header: 'Permission Key',
      sortable: true,
      className: 'whitespace-nowrap font-mono text-[11px] text-primary',
      render: (perm) => perm.key,
    },
    {
      key: 'moduleCode',
      header: 'Module',
      sortable: true,
      className: 'whitespace-nowrap text-muted-foreground',
      render: (perm) => perm.moduleCode,
    },
    {
      key: 'description',
      header: 'Description',
      sortable: true,
      className: 'text-muted-foreground',
      render: (perm) => perm.description,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={tWs('permissionsTitle')}
        description={`Server-side permission keys enforced by PermissionGuard across all modules (${totalCount} keys).`}
        actions={
          <div className="w-full sm:w-64">
            <Input
              id="permissions-search"
              name="permissionsSearch"
              aria-label="Filter permissions"
              placeholder="Search key, PERM ID, or module..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        }
      />

      <DataTable
        columns={columns}
        data={items}
        getRowKey={(perm) => perm.id}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        emptyTitle="No matching permissions"
        sorting={sorting}
        pagination={
          pagination && pagination.type === 'offset'
            ? {
                page: pagination.page,
                totalPages: pagination.totalPages,
                total: pagination.total,
                onPageChange: setPage,
              }
            : null
        }
      />
    </div>
  );
}
