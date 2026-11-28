'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { Trash2, UserPlus } from 'lucide-react';
import {
  CLIENT_ROLE_CODES,
  InvitePortalMemberSchema,
  type InvitePortalMemberDto,
  type TenantMemberDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  type DataTableColumn,
  Input,
  Label,
  PageHeader,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetPortalMembersQuery,
  useInvitePortalMemberMutation,
  useRemovePortalMemberMutation,
  useUpdatePortalMemberRoleMutation,
} from '../api/clients.api';

export function PortalTeamView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';

  const [page, setPage] = useState(1);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<TenantMemberDto | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const query = useGetPortalMembersQuery({ tenantId, page, limit: 20 }, { skip: !tenantId });
  const [inviteMember, { isLoading: isInviting }] = useInvitePortalMemberMutation();
  const [updateMemberRole, { isLoading: isUpdatingRole }] = useUpdatePortalMemberRoleMutation();
  const [removeMember, { isLoading: isRemoving }] = useRemovePortalMemberMutation();
  const [roleBanner, setRoleBanner] = useState<string | null>(null);

  const form = useForm<InvitePortalMemberDto>({
    resolver: zodResolver(InvitePortalMemberSchema) as never,
    defaultValues: { email: '', roleCode: 'CLIENT_MANAGER' },
  });

  const handleInvite = async (values: InvitePortalMemberDto) => {
    setErrorMsg(null);
    try {
      await inviteMember({ tenantId, body: values }).unwrap();
      setInviteOpen(false);
      form.reset();
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Unable to send portal team invitation.');
    }
  };

  const parsedErr = parseRtkError(query.error);
  const items = query.data?.data ?? [];
  const meta = query.data?.meta.pagination;
  const offsetMeta = meta && meta.type === 'offset' ? meta : null;

  const columns: DataTableColumn<TenantMemberDto>[] = [
    {
      key: 'member',
      header: 'Team Member',
      render: (row) => (
        <div>
          <div className="flex items-center gap-2">
            <p className="font-medium text-foreground">{row.fullName}</p>
            {row.isPrimaryOwner ? <Badge tone="info">Primary Owner</Badge> : null}
          </div>
          <p className="text-[11px] text-muted-foreground">{row.email}</p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Client Role',
      render: (row) =>
        !row.isPrimaryOwner && row.status === 'ACTIVE' ? (
          <SelectField
            size="sm"
            aria-label={`Change role for ${row.fullName}`}
            disabled={isUpdatingRole}
            value={row.roleCode ?? 'CLIENT_STAFF'}
            onValueChange={async (nextRole) => {
              setRoleBanner(null);
              try {
                await updateMemberRole({
                  tenantId,
                  memberId: row.id,
                  body: { roleCode: nextRole as (typeof CLIENT_ROLE_CODES)[number] },
                }).unwrap();
                setRoleBanner(`Updated ${row.fullName}'s role to ${nextRole} — synced live.`);
              } catch (err) {
                setErrorMsg(parseRtkError(err)?.message ?? 'Unable to update member role.');
              }
            }}
            options={CLIENT_ROLE_CODES.map((rc) => ({ value: rc, label: rc }))}
            className="w-48"
          />
        ) : (
          <span className="font-mono text-[11px]">{row.roleCode ?? '—'}</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'joined',
      header: 'Joined',
      render: (row) => (
        <span className="text-[11px] text-muted-foreground">{formatDhakaDateTime(row.joinedAt)}</span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (row) =>
        !row.isPrimaryOwner && row.status === 'ACTIVE' ? (
          <Button variant="outline" size="sm" onClick={() => setRemoveTarget(row)}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Remove</span>
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Portal Team & Role Invitations"
        description="Invite organization managers, staff, or finance viewers scoped exclusively to this seller tenant."
        actions={
          <Sheet open={inviteOpen} onOpenChange={setInviteOpen}>
            <SheetTrigger asChild>
              <Button size="sm" disabled={!tenantId}>
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Invite Member</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>Invite Client Team Member</SheetTitle>
                <SheetDescription>
                  Invitations are restricted to CLIENT_* roles and scoped strictly to your organization.
                </SheetDescription>
              </SheetHeader>
              <form onSubmit={form.handleSubmit(handleInvite)} className="flex flex-1 flex-col">
                <SheetBody className="space-y-3">
                  {errorMsg ? (
                    <div className="rounded-xl border-0 bg-rose-50/80 px-3 py-2 text-xs text-rose-700">
                      {errorMsg}
                    </div>
                  ) : null}
                  <div className="space-y-1">
                    <Label htmlFor="pm-email">Work Email</Label>
                    <Input id="pm-email" type="email" {...form.register('email')} placeholder="manager@brand.com" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="pm-role">Organization Role</Label>
                    <Controller
                      control={form.control}
                      name="roleCode"
                      render={({ field }) => (
                        <SelectField
                          id="pm-role"
                          value={field.value ?? ''}
                          onValueChange={field.onChange}
                          options={CLIENT_ROLE_CODES.map((rc) => ({
                            value: rc,
                            label: rc,
                          }))}
                        />
                      )}
                    />
                  </div>
                </SheetBody>
                <SheetFooter>
                  <Button type="button" variant="outline" size="sm" onClick={() => setInviteOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={isInviting}>
                    {isInviting ? 'Sending Invite...' : 'Send Invite'}
                  </Button>
                </SheetFooter>
              </form>
            </SheetContent>
          </Sheet>
        }
      />

      {roleBanner ? (
        <div className="rounded-xl border-0 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
          {roleBanner}
        </div>
      ) : null}

      <DataTable
        data={items}
        columns={columns}
        getRowKey={(r) => r.id}
        isLoading={query.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void query.refetch()}
        emptyTitle="No tenant members found"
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
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title={`Remove ${removeTarget?.fullName ?? 'member'}?`}
        description="Removing a portal member immediately revokes their active sessions."
        confirmLabel="Remove Member"
        variant="destructive"
        isSubmitting={isRemoving}
        onConfirm={async () => {
          if (!removeTarget || !tenantId) return;
          await removeMember({ tenantId, memberId: removeTarget.id }).unwrap();
          setRemoveTarget(null);
        }}
      />
    </div>
  );
}
