'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, KeyRound, Plus, RotateCcw, ShieldOff, Trash2, UserCheck } from 'lucide-react';
import type { AdminRoleAssignmentInputDto, AdminUserDto, PermissionKey, UserStatus } from '@operix/contracts';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Input,
  Label,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { formatDhakaDateTime } from '../../../../lib/datetime';
import { parseRtkError } from '../../../../lib/auth-routing';
import { useTableQueryState } from '../../../../lib/use-table-query-state';
import {
  useGetAdminUsersQuery,
  useGetMeQuery,
  useGetRoleMatrixQuery,
  useUpdateAdminUserMutation,
} from '../../../../store/api-slice';

export default function PlatformUsersDirectoryPage() {
  const tWs = useTranslations('workspace');
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = useMemo(
    () => new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key)),
    [me?.permissions],
  );
  const canManageUsers = permSet.has('platform.users.manage');
  const callerIsOwner = Boolean(me?.roles.some((r) => r.roleCode === 'PLATFORM_OWNER'));

  const [statusFilter, setStatusFilter] = useState<UserStatus | ''>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [roleDialogUser, setRoleDialogUser] = useState<AdminUserDto | null>(null);
  const [draftAssignments, setDraftAssignments] = useState<AdminRoleAssignmentInputDto[]>([]);
  const [addRoleId, setAddRoleId] = useState('');
  const [addTenantId, setAddTenantId] = useState('');
  const [statusConfirmTarget, setStatusConfirmTarget] = useState<AdminUserDto | null>(null);
  const [mfaConfirmTarget, setMfaConfirmTarget] = useState<AdminUserDto | null>(null);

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
  const rolesQuery = useGetRoleMatrixQuery(undefined, { skip: !canManageUsers });

  const [updateUser, { isLoading: isMutating }] = useUpdateAdminUserMutation();
  const parsedErr = parseRtkError(query.error);

  const usersList = query.data?.data ?? [];
  const rolesCatalog = rolesQuery.data?.data ?? [];
  const selectableRoles = rolesCatalog.filter(
    (r) => callerIsOwner || r.code !== 'PLATFORM_OWNER',
  );
  const tenantOptions = me?.tenants ?? [];
  const pagination = query.data?.meta?.pagination;
  const offsetMeta = pagination && pagination.type === 'offset' ? pagination : null;

  const openRoleDialog = (user: AdminUserDto) => {
    setActionError(null);
    setActionSuccess(null);
    setRoleDialogUser(user);
    setDraftAssignments(
      user.roles.map((r) => ({
        roleId: r.roleId,
        tenantId: r.tenantId,
      })),
    );
    const defaultRole = selectableRoles[0];
    setAddRoleId(defaultRole?.id ?? '');
    setAddTenantId('');
  };

  const handleAddDraftAssignment = () => {
    if (!addRoleId) return;
    const roleMeta = rolesCatalog.find((r) => r.id === addRoleId);
    const resolvedTenantId =
      roleMeta?.roleCategory === 'CLIENT'
        ? (addTenantId || tenantOptions[0]?.id || null)
        : (addTenantId || null);
    if (roleMeta?.roleCategory === 'CLIENT' && !resolvedTenantId) {
      setActionError('Select a client tenant for CLIENT_* roles.');
      return;
    }
    const exists = draftAssignments.some(
      (a) => a.roleId === addRoleId && (a.tenantId ?? null) === resolvedTenantId,
    );
    if (exists) return;
    setDraftAssignments((prev) => [...prev, { roleId: addRoleId, tenantId: resolvedTenantId }]);
  };

  const handleSaveRoleAssignments = async () => {
    if (!roleDialogUser) return;
    setActionError(null);
    setActionSuccess(null);
    try {
      await updateUser({
        userId: roleDialogUser.id,
        body: { roleAssignments: draftAssignments },
      }).unwrap();
      setActionSuccess(
        `Updated role assignments for ${roleDialogUser.fullName} — synced live.`,
      );
      setRoleDialogUser(null);
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to update role assignments.');
    }
  };

  const handleToggleSuspend = async (userId: string, currentStatus: UserStatus) => {
    setActionError(null);
    setActionSuccess(null);
    const nextStatus: UserStatus = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      await updateUser({ userId, body: { status: nextStatus } }).unwrap();
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Unable to update user status.');
    }
  };

  const handleResetMfa = async (userId: string) => {
    setActionError(null);
    setActionSuccess(null);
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

      {actionSuccess ? (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionSuccess}</span>
        </div>
      ) : null}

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
              render: (u) =>
                canManageUsers ? (
                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                    {(!u.roles.some((r) => r.roleCode === 'PLATFORM_OWNER') || callerIsOwner) &&
                    rolesCatalog.length > 0 ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isMutating}
                        onClick={() => openRoleDialog(u)}
                      >
                        <KeyRound className="h-3 w-3" aria-hidden="true" />
                        <span>Roles</span>
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isMutating}
                      onClick={() => setStatusConfirmTarget(u)}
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
                        onClick={() => setMfaConfirmTarget(u)}
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Reset MFA</span>
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-[11px] text-muted-foreground">View only</span>
                ),
            },
          ] satisfies DataTableColumn<(typeof usersList)[number]>[]
        }
      />

      <Sheet open={Boolean(roleDialogUser)} onOpenChange={(open) => !open && setRoleDialogUser(null)}>
        <SheetContent side="right" className="max-w-lg">
          <SheetHeader>
            <SheetTitle>Manage Roles — {roleDialogUser?.fullName}</SheetTitle>
            <SheetDescription>
              Assign or revoke platform/client roles. Connected sessions receive role updates in real time.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="text-xs">
            <div className="space-y-1.5">
              <Label>Current Role Bindings ({draftAssignments.length})</Label>
              {draftAssignments.length === 0 ? (
                <p className="rounded-lg bg-muted/40 px-3 py-2 text-muted-foreground">
                  No role bindings currently assigned.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {draftAssignments.map((assignment, idx) => {
                    const roleMeta = rolesCatalog.find((r) => r.id === assignment.roleId);
                    const tenantMeta = tenantOptions.find((t) => t.id === assignment.tenantId);
                    return (
                      <div
                        key={`${assignment.roleId}-${assignment.tenantId ?? 'global'}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/40 bg-muted/35 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {roleMeta?.name ?? assignment.roleId}{' '}
                            <span className="font-mono text-[10px] text-primary">
                              ({roleMeta?.code})
                            </span>
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {tenantMeta ? `Tenant: ${tenantMeta.name}` : 'Global Scope'}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${roleMeta?.name ?? 'role'}`}
                          onClick={() =>
                            setDraftAssignments((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2.5 rounded-xl border border-border/50 bg-muted/20 p-3">
              <Label>Add Role Binding</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="min-w-0">
                  <SelectField
                    size="sm"
                    aria-label="Select role"
                    value={addRoleId}
                    onValueChange={setAddRoleId}
                    options={selectableRoles.map((r) => ({
                      value: r.id,
                      label: `${r.name} (${r.code})`,
                    }))}
                  />
                </div>
                <div className="min-w-0">
                  <SelectField
                    size="sm"
                    aria-label="Select tenant scope"
                    value={addTenantId}
                    onValueChange={setAddTenantId}
                    options={[
                      { value: '', label: 'Global (No tenant)' },
                      ...tenantOptions.map((t) => ({ value: t.id, label: t.name })),
                    ]}
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="outline" onClick={handleAddDraftAssignment}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Binding</span>
                </Button>
              </div>
            </div>
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRoleDialogUser(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isMutating}
              onClick={() => void handleSaveRoleAssignments()}
            >
              {isMutating ? 'Saving...' : 'Save Role Assignments'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(statusConfirmTarget)}
        onOpenChange={(open) => !open && setStatusConfirmTarget(null)}
        title={
          statusConfirmTarget?.status === 'ACTIVE'
            ? `Suspend ${statusConfirmTarget.fullName}?`
            : `Activate ${statusConfirmTarget?.fullName ?? 'user'}?`
        }
        description={
          statusConfirmTarget?.status === 'ACTIVE'
            ? 'Suspending this account immediately revokes all active sessions and blocks workspace sign-in.'
            : 'Restores active workspace access for this user account.'
        }
        confirmLabel={statusConfirmTarget?.status === 'ACTIVE' ? 'Suspend User' : 'Activate User'}
        variant={statusConfirmTarget?.status === 'ACTIVE' ? 'destructive' : 'default'}
        isSubmitting={isMutating}
        onConfirm={async () => {
          if (!statusConfirmTarget) return;
          await handleToggleSuspend(statusConfirmTarget.id, statusConfirmTarget.status);
          setStatusConfirmTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(mfaConfirmTarget)}
        onOpenChange={(open) => !open && setMfaConfirmTarget(null)}
        title={`Reset MFA for ${mfaConfirmTarget?.fullName ?? 'user'}?`}
        description="Clears enrolled TOTP secret and backup codes, requiring fresh two-factor setup on next login."
        confirmLabel="Reset MFA"
        variant="destructive"
        isSubmitting={isMutating}
        onConfirm={async () => {
          if (!mfaConfirmTarget) return;
          await handleResetMfa(mfaConfirmTarget.id);
          setMfaConfirmTarget(null);
        }}
      />
    </div>
  );
}
