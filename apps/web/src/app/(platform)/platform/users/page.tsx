'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, RotateCcw, ShieldOff, UserCheck } from 'lucide-react';
import type { UserStatus } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  SelectField,
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../../lib/datetime';
import { parseRtkError } from '../../../../lib/auth-routing';
import { useGetAdminUsersQuery, useUpdateAdminUserMutation } from '../../../../store/api-slice';

export default function PlatformUsersDirectoryPage() {
  const tWs = useTranslations('workspace');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<UserStatus | ''>('');
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);

  const query = useGetAdminUsersQuery({
    page,
    limit: 20,
    search: search.trim() || undefined,
    status: statusFilter || undefined,
  });

  const [updateUser, { isLoading: isMutating }] = useUpdateAdminUserMutation();
  const parsedErr = parseRtkError(query.error);

  const usersList = query.data?.data ?? [];
  const pagination = query.data?.meta.pagination;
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
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-52"
          />
          <SelectField
            id="platform-users-status"
            name="statusFilter"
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

      <StateBoundary
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        isEmpty={usersList.length === 0}
        emptyTitle="No users found"
      >
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm">
              <span>Users ({offsetMeta?.total ?? usersList.length})</span>
              {offsetMeta && offsetMeta.totalPages > 1 ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Prev
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {page} / {offsetMeta.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= offsetMeta.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>User</TableHead>
                  <TableHead>Roles</TableHead>
                  <TableHead>MFA</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last Login</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usersList.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell>
                      <p className="font-medium text-foreground">{u.fullName}</p>
                      <p className="text-[11px] text-muted-foreground">{u.email}</p>
                    </TableCell>
                    <TableCell>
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
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={u.mfaEnabled ? 'ACTIVE' : 'PENDING'}
                        label={u.mfaEnabled ? 'On' : 'Off'}
                      />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={u.status} />
                    </TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">
                      {u.lastLoginAt ? formatDhakaDateTime(u.lastLoginAt) : 'Never'}
                    </TableCell>
                    <TableCell className="text-right">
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
                    </TableCell>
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
