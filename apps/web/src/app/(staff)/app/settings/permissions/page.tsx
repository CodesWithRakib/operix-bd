'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle, Input, StateBoundary } from '@operix/ui';
import { parseRtkError } from '../../../../../lib/auth-routing';
import { useGetPermissionsCatalogQuery } from '../../../../../store/api-slice';

export default function PermissionsCatalogPage() {
  const tWs = useTranslations('workspace');
  const query = useGetPermissionsCatalogQuery();
  const [search, setSearch] = useState('');

  const items = query.data?.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = term
    ? items.filter(
        (p) =>
          p.permId.toLowerCase().includes(term) ||
          p.key.toLowerCase().includes(term) ||
          p.moduleCode.toLowerCase().includes(term) ||
          p.description.toLowerCase().includes(term),
      )
    : items;

  const parsedErr = parseRtkError(query.error);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{tWs('permissionsTitle')}</h1>
          <p className="text-xs text-muted-foreground">
            Server-side permission keys enforced by PermissionGuard across all modules.
          </p>
        </div>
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
      </div>

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        isEmpty={filtered.length === 0}
        emptyTitle="No matching permissions"
      >
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="text-sm">Showing {filtered.length} permission keys</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-border/60 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">ID</th>
                    <th className="px-4 py-2 font-medium">Permission Key</th>
                    <th className="px-4 py-2 font-medium">Module</th>
                    <th className="px-4 py-2 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {filtered.map((perm) => (
                    <tr key={perm.id}>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] font-medium">
                        {perm.permId}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-primary">
                        {perm.key}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">
                        {perm.moduleCode}
                      </td>
                      <td className="px-4 py-2 text-muted-foreground">{perm.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </StateBoundary>
    </div>
  );
}
