'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  StateBoundary,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@operix/ui';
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
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="text-sm">Showing {filtered.length} permission keys</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>ID</TableHead>
                  <TableHead>Permission Key</TableHead>
                  <TableHead>Module</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((perm) => (
                  <TableRow key={perm.id}>
                    <TableCell className="whitespace-nowrap font-mono text-[11px] font-medium">
                      {perm.permId}
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-[11px] text-primary">
                      {perm.key}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {perm.moduleCode}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{perm.description}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </StateBoundary>
    </div>
  );
}
