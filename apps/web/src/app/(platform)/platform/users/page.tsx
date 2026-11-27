'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, RotateCcw, ShieldOff, UserCheck } from 'lucide-react';
import type { UserStatus } from '@operix/contracts';
import {
  Badge,
  Button,
  DataTable,
  Input,
  SelectField,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../../lib/datetime';
import { parseRtkError } from '../../../../lib/auth-routing';
import { useTableQueryState } from '../../../../lib/use-table-query-state';
import { useGetAdminUsersQuery, useUpdateAdminUserMutation } from '../../../../store/api-slice';

export default function PlatformUsersDirectoryPage() {
  const tWs = useTranslations('workspace');
  const [statusFilter, setStatusFilter] = useState<UserStatus | ''>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const query = useGetAdminUsersQuery({
    page,
    limit: 20,
    search: debouncedSearch.trim() || undefined,
    status: statusFilter || undefined,
    sortBy,
    sortOrder,
  });

  const [updateUser, { isLoading: isMutating }] = useUpdateAdminUserMutation();
  const parsedErr = parseRtkError(query.error);

  const usersList = query.data?.data ?? [];
  const pagination = query.data?.meta?.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;

  const handleToggleSuspend = async (userId: string, currentStatus: UserStatus) => {
    setActionError(null);
    const nextStatus: UserStatus = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      await updateUser({ userId, body: { status: nextStatus } }).unwrap();
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to update user status.');
    }
  };

  const handleResetMfa = async (userId: string) => {
    setActionError(null);
    try {
      await updateUser({ userId, body: { resetMfa: true } }).unwrap();
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to reset MFA.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{tWs('usersTitle')}</h1>
          <p className="text-xs text-muted-foreground">
            Manage platform and client accounts; suspending immediately revokes all active sessions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="platform-users-search"
            name="usersSearch"
            aria-label="Search users"
            placeholder="Search name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-52 text-xs"
          />
          <SelectField
            id="platform-users-status"
            name="statusFilter"
            size="sm"
            aria-label="Filter by status"
            value={statusFilter}
            onValueChange={(next) => {
              setStatusFilter((next || '') as UserStatus | '');
              setPage(1);
            }}
            options={[
              { value: '', label: 'All Statuses' },
              { value: 'ACTIVE', label: 'ACTIVE' },
              { value: 'INVITED', label: 'INVITED' },
              { value: 'SUSPENDED', label: 'SUSPENDED' },
              { value: 'TERMINATED', label: 'TERMINATED' },
            ]}
            className="w-44"
          />
        </div>
      </div>

      {actionError ? (
        <div className="flex items-center gap-2 rounded-xl bg-rose-50/80 px-3 py-2 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      ) : null}

      <DataTable
        data={usersList}
        getRowKey={(u) => u.id}
        sorting={sorting}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId ?? null}
        onRetry={() => void query.refetch()}
        emptyTitle="No users found"
        pagination={
          offsetMeta
            ? {
                page: offsetMeta.page,
                totalPages: offsetMeta.totalPages,
                total: offsetMeta.total,
                onPageChange: setPage,
              }
            : null
        }
        columns={
          [
            {
              key: 'fullName',
              header: 'User',
              sortable: true,
              sortKey: 'fullName',
              render: (u) => (
                <div>
                  <p className="font-medium text-foreground">{u.fullName}</p>
                  <p className="text-[11px] text-muted-foreground">{u.email}</p>
                </div>
              ),
            },
            {
              key: 'roles',
              header: 'Roles',
              render: (u) => (
                <div className="flex flex-wrap gap-1">
                  {u.roles.map((r) => (
                    <Badge
                      key={`${r.roleId}-${r.tenantId ?? 'g'}`}
                      tone="neutral"
                      className="px-2 py-0.5 text-[10px]"
                    >
                      {r.roleCode}
                    </Badge>
                  ))}
                </div>
              ),
            },
            {
              key: 'mfaEnabled',
              header: 'MFA',
              render: (u) => (
                <StatusBadge
                  status={u.mfaEnabled ? 'ACTIVE' : 'PENDING'}
                  label={u.mfaEnabled ? 'On' : 'Off'}
                />
              ),
            },
            {
              key: 'status',
              header: 'Status',
              sortable: true,
              sortKey: 'status',
              render: (u) => <StatusBadge status={u.status} />,
            },
            {
              key: 'lastLoginAt',
              header: 'Last Login',
              sortable: true,
              sortKey: 'lastLoginAt',
              render: (u) => (
                <span className="text-[11px] text-muted-foreground">
                  {u.lastLoginAt ? formatDhakaDateTime(u.lastLoginAt) : 'Never'}
                </span>
              ),
            },
            {
              key: 'actions',
              header: 'Actions',
              className: 'text-right',
              render: (u) => (
                <div className="inline-flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isMutating}
                    onClick={() => void handleToggleSuspend(u.id, u.status)}
                  >
                    {u.status === 'ACTIVE' ? (
                      <>
                        <ShieldOff className="h-3 w-3" aria-hidden="true" />
                        <span>Suspend</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-3 w-3" aria-hidden="true" />
                        <span>Activate</span>
                      </>
                    )}
                  </Button>
                  {u.mfaEnabled ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isMutating}
                      onClick={() => void handleResetMfa(u.id)}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Reset MFA</span>
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ] satisfies DataTableColumn<(typeof usersList)[number]>[]
        }
      />
    </div>
  );
}
