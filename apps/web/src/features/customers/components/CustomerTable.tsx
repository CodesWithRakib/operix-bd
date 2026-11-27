'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { Eye, EyeOff, Lock } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import type { CustomerSummaryDto } from '@operix/contracts';
import {
  Badge,
  Button,
  DataTable,
  type DataTableColumn,
  type DataTablePaginationProps,
  type DataTableSortingProps,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useLazyGetCustomerDetailQuery } from '../api/customers.api';

interface CustomerTableProps {
  tenantId: string;
  customers: readonly CustomerSummaryDto[];
  isLoading: boolean;
  isForbidden: boolean;
  errorMessage: string | null;
  requestId: string | null;
  onRetry: () => void;
  onSelectCustomer: (customer: CustomerSummaryDto) => void;
  pagination: DataTablePaginationProps | null;
  sorting?: DataTableSortingProps | null;
  emptyAction?: React.ReactNode;
}

export function CustomerTable({
  tenantId,
  customers,
  isLoading,
  isForbidden,
  errorMessage,
  requestId,
  onRetry,
  onSelectCustomer,
  pagination,
  sorting,
  emptyAction,
}: CustomerTableProps) {
  const locale = useLocale() as SupportedLocale;
  const [revealedMap, setRevealedMap] = useState<
    Record<string, { phone: string | null; email: string | null }>
  >({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [triggerReveal] = useLazyGetCustomerDetailQuery();

  const handleToggleReveal = async (
    event: React.MouseEvent,
    customer: CustomerSummaryDto,
  ) => {
    event.stopPropagation();
    if (!customer.canRevealPii) return;

    if (revealedMap[customer.id]) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[customer.id];
        return next;
      });
      return;
    }

    setRevealingId(customer.id);
    try {
      const res = await triggerReveal({
        tenantId,
        customerId: customer.id,
        revealPii: true,
      }).unwrap();
      setRevealedMap((prev) => ({
        ...prev,
        [customer.id]: {
          phone: res.data.phone,
          email: res.data.email,
        },
      }));
    } finally {
      setRevealingId(null);
    }
  };

  const columns: DataTableColumn<CustomerSummaryDto>[] = [
    {
      key: 'displayName',
      header: 'Customer',
      sortable: true,
      sortKey: 'displayName',
      render: (row) => (
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{row.displayName}</p>
          <p className="text-[11px] text-muted-foreground">
            {[row.defaultArea, row.defaultDistrict].filter(Boolean).join(', ') || 'Location unset'}
          </p>
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Phone & Contact',
      render: (row) => {
        const revealed = revealedMap[row.id];
        const phoneDisplay = revealed?.phone ?? row.phoneMasked ?? '—';
        const emailDisplay = revealed?.email ?? row.emailMasked ?? 'No email';

        return (
          <div className="flex items-center gap-2">
            <div className="space-y-0.5">
              <p className="font-mono text-xs text-foreground">{phoneDisplay}</p>
              <p className="text-[11px] text-muted-foreground">{emailDisplay}</p>
            </div>
            {row.canRevealPii && row.phoneMasked ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={revealed ? 'Hide unmasked PII' : 'Reveal unmasked PII'}
                disabled={revealingId === row.id}
                onClick={(e) => void handleToggleReveal(e, row)}
              >
                {revealed ? (
                  <EyeOff className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                )}
              </Button>
            ) : !row.canRevealPii ? (
              <Lock className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-label="PII masked" />
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'channels',
      header: 'Channels',
      render: (row) => (
        <div className="flex flex-wrap gap-1">
          {row.channels.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">Manual / Direct</span>
          ) : (
            row.channels.map((ch) => (
              <Badge key={ch} tone="info" className="text-[10px]">
                {ch}
              </Badge>
            ))
          )}
        </div>
      ),
    },
    {
      key: 'orders',
      header: 'Orders / RTO',
      sortable: true,
      sortKey: 'totalOrdersCount',
      render: (row) => (
        <div className="flex items-center gap-1.5 text-xs tabular-nums">
          <Badge tone="neutral">{row.totalOrdersCount} orders</Badge>
          {row.rtoCount > 0 ? (
            <Badge tone="warning">{row.rtoCount} RTO</Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: 'created',
      header: 'Created',
      sortable: true,
      sortKey: 'createdAt',
      render: (row) => (
        <span className="text-xs text-muted-foreground">
          {formatDhakaDateTime(row.createdAt, locale)}
        </span>
      ),
    },
  ];

  return (
    <DataTable
      data={customers}
      columns={columns}
      getRowKey={(row) => row.id}
      onRowClick={onSelectCustomer}
      sorting={sorting}
      isLoading={isLoading}
      isForbidden={isForbidden}
      errorMessage={errorMessage}
      requestId={requestId}
      onRetry={onRetry}
      emptyTitle="No customers matched"
      emptyDescription="Create a customer profile or search by exact Bangladesh mobile number (e.g. 01715223344)."
      emptyAction={emptyAction}
      pagination={pagination}
    />
  );
}
