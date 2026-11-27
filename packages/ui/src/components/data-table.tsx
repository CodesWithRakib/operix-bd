'use client';

import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Button } from './button';
import { Card, CardContent } from './card';
import { StateBoundary } from './state-boundary';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';
import { cn } from '../lib/utils';

export type DataTableSortOrder = 'asc' | 'desc';

export interface DataTableColumn<T> {
  key: string;
  header: ReactNode;
  className?: string;
  sortable?: boolean;
  sortKey?: string;
  defaultSortOrder?: DataTableSortOrder;
  render: (row: T) => ReactNode;
}

export interface DataTableSortingProps {
  sortBy?: string;
  sortOrder?: DataTableSortOrder;
  onSortChange: (sortBy: string, sortOrder: DataTableSortOrder) => void;
}

export interface DataTablePaginationProps {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}

export interface PaginationBarProps extends DataTablePaginationProps {
  standalone?: boolean;
  className?: string;
}

export function PaginationBar({
  page,
  totalPages,
  total,
  onPageChange,
  standalone = false,
  className,
}: PaginationBarProps) {
  if (totalPages <= 1) {
    return null;
  }

  return (
    <div
      className={cn(
        'flex items-center justify-between px-4 py-2.5 text-xs text-muted-foreground',
        standalone
          ? 'rounded-xl border border-border/40 bg-card'
          : 'border-t border-border/30 bg-muted/20',
        className,
      )}
    >
      <span className="tabular-nums">Total: {total}</span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          Prev
        </Button>
        <span className="tabular-nums font-medium text-foreground">
          {page} / {totalPages}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export interface DataTableProps<T> {
  data: readonly T[];
  columns: readonly DataTableColumn<T>[];
  getRowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  isLoading?: boolean;
  isForbidden?: boolean;
  errorMessage?: string | null;
  requestId?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  pagination?: DataTablePaginationProps | null;
  sorting?: DataTableSortingProps | null;
  className?: string;
}

export function DataTable<T>({
  data,
  columns,
  getRowKey,
  onRowClick,
  isLoading,
  isForbidden,
  errorMessage,
  requestId,
  onRetry,
  emptyTitle,
  emptyDescription,
  emptyAction,
  pagination,
  sorting,
  className,
}: DataTableProps<T>) {
  return (
    <StateBoundary
      isLoading={isLoading}
      isForbidden={isForbidden}
      errorMessage={errorMessage}
      requestId={requestId}
      onRetry={onRetry}
      isEmpty={!isLoading && data.length === 0}
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
      emptyAction={emptyAction}
    >
      <Card className={cn('overflow-hidden', className)}>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {columns.map((col) => {
                  const columnSortKey = col.sortKey ?? col.key;
                  const isSortable = Boolean(sorting && (col.sortable || col.sortKey));
                  const isActive = isSortable && sorting?.sortBy === columnSortKey;
                  const activeOrder: DataTableSortOrder | undefined = isActive
                    ? (sorting?.sortOrder ?? 'desc')
                    : undefined;
                  const nextOrder: DataTableSortOrder = isActive
                    ? activeOrder === 'asc'
                      ? 'desc'
                      : 'asc'
                    : (col.defaultSortOrder ?? 'asc');

                  return (
                    <TableHead
                      key={col.key}
                      className={col.className}
                      aria-sort={
                        isActive
                          ? activeOrder === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : isSortable
                            ? 'none'
                            : undefined
                      }
                    >
                      {isSortable ? (
                        <button
                          type="button"
                          onClick={() => sorting?.onSortChange(columnSortKey, nextOrder)}
                          className="inline-flex items-center gap-1.5 rounded font-medium text-inherit transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span>{col.header}</span>
                          {isActive ? (
                            activeOrder === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5 text-primary" aria-hidden />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5 text-primary" aria-hidden />
                            )
                          ) : (
                            <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground/60" aria-hidden />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow
                  key={getRowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={onRowClick ? 'cursor-pointer' : undefined}
                >
                  {columns.map((col) => (
                    <TableCell key={col.key} className={col.className}>
                      {col.render(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {pagination ? (
            <PaginationBar
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onPageChange={pagination.onPageChange}
            />
          ) : null}
        </CardContent>
      </Card>
    </StateBoundary>
  );
}
