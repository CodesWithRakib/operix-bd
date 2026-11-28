'use client';

import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  KeyRound,
  Plus,
  Search,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import type {
  EmployeeDto,
  EmploymentStatus,
  OffboardingImpactDto,
  PermissionKey,
  PlatformRoleCode,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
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
  StatusBadge,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useCreateEmployeeMutation,
  useGetEmployeeClientAssignmentsQuery,
  useGetEmployeesQuery,
  useGetEmployeeTenantOptionsQuery,
  usePutEmployeeClientAssignmentsMutation,
  useUpdateEmployeeMutation,
} from '../api/workforce.api';

const STAFF_ROLES: PlatformRoleCode[] = [
  'OPERATIONS_EXECUTIVE',
  'TEAM_LEAD',
  'OPERATIONS_MANAGER',
  'QA_REVIEWER',
  'SALES_AGENT',
  'SUPPORT_AGENT',
  'FINANCE_MANAGER',
  'PLATFORM_ADMIN',
];

export function EmployeesDirectoryView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('workforce.employees.manage');

  const [statusFilter, setStatusFilter] = useState<'' | EmploymentStatus>('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'employeeCode',
      initialSortOrder: 'asc',
    });
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const employeesQuery = useGetEmployeesQuery({
    page,
    limit: 25,
    search: debouncedSearch.trim() || undefined,
    employmentStatus: statusFilter || undefined,
    sortBy,
    sortOrder,
  });
  const tenantOptionsQuery = useGetEmployeeTenantOptionsQuery();

  const [createEmployee, createState] = useCreateEmployeeMutation();
  const [updateEmployee, updateState] = useUpdateEmployeeMutation();
  const [putAssignments, assignState] = usePutEmployeeClientAssignmentsMutation();

  // Invite modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [department, setDepartment] = useState('Operations');
  const [jobTitle, setJobTitle] = useState('Operations Executive');
  const [roleCode, setRoleCode] = useState<PlatformRoleCode>('OPERATIONS_EXECUTIVE');
  const [joinedOn, setJoinedOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [issuedInviteToken, setIssuedInviteToken] = useState<string | null>(null);

  // Client Assignments modal state
  const [assignTarget, setAssignTarget] = useState<EmployeeDto | null>(null);
  const [selectedTenants, setSelectedTenants] = useState<
    Record<string, { enabled: boolean; role: PlatformRoleCode; endsAt: string }>
  >({});

  const currentAssignQuery = useGetEmployeeClientAssignmentsQuery(assignTarget?.id ?? '', {
    skip: !assignTarget,
  });

  // Offboarding / status modal state
  const [statusTarget, setStatusTarget] = useState<EmployeeDto | null>(null);
  const [nextStatus, setNextStatus] = useState<EmploymentStatus>('TERMINATED');
  const [offboardImpact, setOffboardImpact] = useState<OffboardingImpactDto | null>(null);

  const rows = employeesQuery.data?.data ?? [];
  const tenants = tenantOptionsQuery.data?.data ?? [];

  async function handleInviteSubmit(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    setIssuedInviteToken(null);
    try {
      const res = await createEmployee({
        email: email.trim(),
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        employeeCode: employeeCode.trim(),
        department: department.trim(),
        jobTitle: jobTitle.trim(),
        roleCode,
        joinedOn,
      }).unwrap();

      setIssuedInviteToken(res.data.invitationToken);
      setBanner({
        tone: 'ok',
        text: `Invited ${res.data.employee.fullName} (${res.data.employee.employeeCode}).`,
      });
      setInviteOpen(false);
      setEmail('');
      setFullName('');
      setPhone('');
      setEmployeeCode('');
    } catch (err) {
      const errMsg = parseRtkError(err)?.message ?? 'Unable to invite employee.';
      setBanner({ tone: 'err', text: errMsg });
    }
  }

  function openAssignmentsModal(emp: EmployeeDto) {
    setAssignTarget(emp);
    const seedMap: Record<string, { enabled: boolean; role: PlatformRoleCode; endsAt: string }> = {};
    for (const t of tenants) {
      seedMap[t.id] = {
        enabled: false,
        role: 'OPERATIONS_EXECUTIVE',
        endsAt: '',
      };
    }
    setSelectedTenants(seedMap);
  }

  const hydratedAssignments = currentAssignQuery.data?.data;
  function getEffectiveTenantRow(tenantId: string) {
    const local = selectedTenants[tenantId];
    if (local && local.enabled !== undefined) {
      const existing = hydratedAssignments?.find((a) => a.tenantId === tenantId);
      if (existing && !local.enabled && Object.values(selectedTenants).every((v) => !v.enabled)) {
        return {
          enabled: true,
          role: (existing.assignmentRole as PlatformRoleCode) ?? 'OPERATIONS_EXECUTIVE',
          endsAt: existing.endsAt ? existing.endsAt.slice(0, 10) : '',
        };
      }
      return local;
    }
    const existing = hydratedAssignments?.find((a) => a.tenantId === tenantId);
    return {
      enabled: Boolean(existing),
      role: (existing?.assignmentRole as PlatformRoleCode) ?? 'OPERATIONS_EXECUTIVE',
      endsAt: existing?.endsAt ? existing.endsAt.slice(0, 10) : '',
    };
  }

  async function handleSaveAssignments(e: FormEvent) {
    e.preventDefault();
    if (!assignTarget) return;
    setBanner(null);
    try {
      const payload = tenants
        .map((t) => ({ tenantId: t.id, cfg: getEffectiveTenantRow(t.id) }))
        .filter((item) => item.cfg.enabled)
        .map((item) => ({
          tenantId: item.tenantId,
          assignmentRole: item.cfg.role,
          endsAt: item.cfg.endsAt ? new Date(`${item.cfg.endsAt}T23:59:59Z`).toISOString() : null,
        }));

      await putAssignments({
        employeeId: assignTarget.id,
        body: { assignments: payload },
      }).unwrap();

      setBanner({
        tone: 'ok',
        text: `Updated client assignments (${payload.length}) for ${assignTarget.fullName}.`,
      });
      setAssignTarget(null);
    } catch (err) {
      const errMsg = parseRtkError(err)?.message ?? 'Unable to invite employee.';
      setBanner({ tone: 'err', text: errMsg });
    }
  }

  async function handleStatusSubmit(e: FormEvent) {
    e.preventDefault();
    if (!statusTarget) return;
    setBanner(null);
    try {
      const res = await updateEmployee({
        employeeId: statusTarget.id,
        body: { employmentStatus: nextStatus },
      }).unwrap();

      setOffboardImpact(res.data.openTasksToReassign);
      setBanner({
        tone: 'ok',
        text:
          nextStatus === 'TERMINATED' || nextStatus === 'SUSPENDED'
            ? `${statusTarget.fullName} marked ${nextStatus}. Revoked ${res.data.openTasksToReassign.sessionsRevokedCount} active session(s).`
            : `Updated status to ${nextStatus} for ${statusTarget.fullName}.`,
      });
      if (nextStatus !== 'TERMINATED' && nextStatus !== 'SUSPENDED') {
        setStatusTarget(null);
      }
    } catch (err) {
      const errMsg = parseRtkError(err)?.message ?? 'Unable to invite employee.';
      setBanner({ tone: 'err', text: errMsg });
    }
  }

    const parsedErr = parseRtkError(employeesQuery.error);
    const pagination = employeesQuery.data?.meta?.pagination;

    const columns: DataTableColumn<EmployeeDto>[] = [
      {
        key: 'fullName',
        header: 'Employee',
        sortable: true,
        defaultSortOrder: 'asc',
        render: (emp) => (
          <div>
            <div className="font-medium text-foreground">{emp.fullName}</div>
            <div className="text-xs text-muted-foreground">
              {emp.employeeCode} · {emp.email}
            </div>
          </div>
        ),
      },
      {
        key: 'department',
        header: 'Department / Role',
        sortable: true,
        defaultSortOrder: 'asc',
        render: (emp) => (
          <div>
            <div className="text-foreground">{emp.jobTitle}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              <Badge tone="neutral">{emp.department}</Badge>
              {emp.roles.map((r) => (
                <Badge key={r} tone="info">
                  {r}
                </Badge>
              ))}
            </div>
          </div>
        ),
      },
      {
        key: 'employmentStatus',
        header: 'Status',
        sortable: true,
        defaultSortOrder: 'asc',
        render: (emp) => (
          <div className="flex flex-col items-start gap-1">
            <StatusBadge status={emp.employmentStatus} />
            {emp.userStatus !== 'ACTIVE' ? (
              <StatusBadge status={emp.userStatus} />
            ) : null}
          </div>
        ),
      },
      {
        key: 'teams',
        header: 'Teams & Scope',
        render: (emp) => (
          <div className="flex flex-wrap gap-1">
            {emp.teams.map((t) => (
              <Badge key={t.teamId} tone="neutral">
                {t.teamName}
              </Badge>
            ))}
            <Badge tone={emp.assignedTenantCount > 0 ? 'success' : 'neutral'}>
              {emp.assignedTenantCount} Direct Client(s)
            </Badge>
          </div>
        ),
      },
      {
        key: 'joinedOn',
        header: 'Joined',
        sortable: true,
        defaultSortOrder: 'desc',
        className: 'text-xs text-muted-foreground',
        render: (emp) => (
          <div>
            <div>{emp.joinedOn}</div>
            {emp.terminatedOn ? (
              <div className="text-destructive">Left {emp.terminatedOn}</div>
            ) : null}
          </div>
        ),
      },
      ...(canManage
        ? [
            {
              key: 'actions',
              header: 'Actions',
              className: 'text-right',
              render: (emp: EmployeeDto) => (
                <div className="flex justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      emp.employmentStatus === 'TERMINATED' ||
                      emp.employmentStatus === 'SUSPENDED'
                    }
                    onClick={() => openAssignmentsModal(emp)}
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Clients
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={emp.employmentStatus === 'TERMINATED'}
                    onClick={() => {
                      setStatusTarget(emp);
                      setNextStatus(
                        emp.employmentStatus === 'ACTIVE' ? 'TERMINATED' : 'ACTIVE',
                      );
                      setOffboardImpact(null);
                    }}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Offboard
                  </Button>
                </div>
              ),
            } satisfies DataTableColumn<EmployeeDto>,
          ]
        : []),
    ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operix Staff Directory"
        description="Manage internal employees, effective-dated client tenant access, and instant offboarding session revocation."
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Invite Employee
            </Button>
          ) : null
        }
      />

      {banner ? (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-sm ${
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-destructive'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      {issuedInviteToken ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-0 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-700" />
            <span>
              Dev invite acceptance link:{' '}
              <code className="rounded-lg bg-card px-1.5 py-0.5 font-mono">
                /invite/accept?token={issuedInviteToken}
              </code>
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={() => setIssuedInviteToken(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search employees"
            placeholder="Search name, email, OPX-EMP code, title..."
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <SelectField
          aria-label="Filter employment status"
          className="w-48"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter((v || '') as '' | EmploymentStatus);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'ACTIVE', label: 'ACTIVE' },
            { value: 'ON_LEAVE', label: 'ON LEAVE' },
            { value: 'SUSPENDED', label: 'SUSPENDED' },
            { value: 'TERMINATED', label: 'TERMINATED' },
          ]}
        />
      </div>

      <DataTable
        columns={columns}
        data={rows}
        getRowKey={(emp) => emp.id}
        isLoading={employeesQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void employeesQuery.refetch()}
        emptyTitle="No employees match filters"
        emptyDescription="Invite operational staff or adjust search criteria."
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

      {/* Invite Employee Drawer */}
      <Sheet open={inviteOpen} onOpenChange={setInviteOpen}>
        <SheetContent side="right" className="max-w-lg">
          <SheetHeader>
            <SheetTitle>Invite Operix Staff Member</SheetTitle>
            <SheetDescription>
              Creates an INVITED user account, binds their global platform role, and initializes their HR record.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleInviteSubmit} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Full Name">
                  <Input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nadia Rahman"
                  />
                </FormField>
                <FormField label="Employee Code">
                  <Input
                    required
                    value={employeeCode}
                    onChange={(e) => setEmployeeCode(e.target.value)}
                    placeholder="OPX-EMP-010"
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Work Email">
                  <Input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nadia@operixbd.com"
                  />
                </FormField>
                <FormField label="BD Mobile (Optional)">
                  <Input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01711002233"
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Department">
                  <Input
                    required
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                  />
                </FormField>
                <FormField label="Job Title">
                  <Input
                    required
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Platform Role" htmlFor="invite-platform-role">
                  <SelectField
                    id="invite-platform-role"
                    aria-label="Platform Role"
                    value={roleCode}
                    onValueChange={(v) => setRoleCode(v as PlatformRoleCode)}
                    options={STAFF_ROLES.map((rc) => ({ value: rc, label: rc }))}
                  />
                </FormField>
                <FormField label="Joined On">
                  <Input
                    type="date"
                    required
                    value={joinedOn}
                    onChange={(e) => setJoinedOn(e.target.value)}
                  />
                </FormField>
              </div>
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                <Plus className="h-3.5 w-3.5" />
                {createState.isLoading ? 'Inviting...' : 'Create & Send Invite'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Client Assignments Drawer */}
      <Sheet open={Boolean(assignTarget)} onOpenChange={(o) => !o && setAssignTarget(null)}>
        <SheetContent side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle>Client Workspace Whitelist · {assignTarget?.fullName}</SheetTitle>
            <SheetDescription>
              Direct effective-dated assignments combine with team assignments to grant least-privilege access.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleSaveAssignments} className="flex flex-1 flex-col">
            <SheetBody className="space-y-2.5">
              {tenants.map((t) => {
                const cfg = getEffectiveTenantRow(t.id);
                return (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/35 bg-muted/35 p-2.5"
                  >
                    <Label className="flex min-w-0 cursor-pointer items-center gap-2 text-xs font-medium">
                      <Checkbox
                        checked={cfg.enabled}
                        onCheckedChange={(checked) =>
                          setSelectedTenants((prev) => ({
                            ...prev,
                            [t.id]: { ...cfg, enabled: checked === true },
                          }))
                        }
                      />
                      <span className="truncate">{t.name}</span>
                      <StatusBadge status={t.status} />
                    </Label>
                    {cfg.enabled ? (
                      <div className="flex items-center gap-2">
                        <Input
                          type="date"
                          aria-label={`Expiry date for ${t.name}`}
                          className="h-8 w-36 text-xs"
                          value={cfg.endsAt}
                          onChange={(e) =>
                            setSelectedTenants((prev) => ({
                              ...prev,
                              [t.id]: { ...cfg, endsAt: e.target.value },
                            }))
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setAssignTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={assignState.isLoading}>
                {assignState.isLoading ? 'Saving...' : 'Save Client Assignments'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Offboarding / Status Modal */}
      <Dialog open={Boolean(statusTarget)} onOpenChange={(o) => !o && setStatusTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Update Status & Offboard · {statusTarget?.fullName}</DialogTitle>
            <DialogDescription>
              Marking SUSPENDED or TERMINATED immediately revokes active JWT sessions, refresh tokens, and direct client assignments.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleStatusSubmit} className="space-y-3">
            <FormField label="Target Employment Status" htmlFor="offboard-target-status">
              <SelectField
                id="offboard-target-status"
                aria-label="Target Employment Status"
                value={nextStatus}
                onValueChange={(v) => setNextStatus(v as EmploymentStatus)}
                options={[
                  { value: 'ACTIVE', label: 'ACTIVE' },
                  { value: 'ON_LEAVE', label: 'ON_LEAVE' },
                  { value: 'SUSPENDED', label: 'SUSPENDED' },
                  { value: 'TERMINATED', label: 'TERMINATED' },
                ]}
              />
            </FormField>

            {offboardImpact ? (
              <div className="space-y-2 rounded-xl border-0 bg-amber-50/80 p-3.5 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  Offboarding Impact Summary
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>Sessions Revoked: {offboardImpact.sessionsRevokedCount}</div>
                  <div>Open Tasks: {offboardImpact.openTasksCount}</div>
                  <div>Open Chats: {offboardImpact.openConversationsCount}</div>
                  <div>Open COD Queue: {offboardImpact.openVerificationCount}</div>
                </div>
                {offboardImpact.openTasks.length > 0 ? (
                  <div className="space-y-1 pt-1">
                    <div className="font-medium">Tasks requiring immediate reassignment:</div>
                    {offboardImpact.openTasks.map((t) => (
                      <div key={t.id} className="rounded-lg bg-card/90 px-2.5 py-1">
                        {t.label} ({t.status})
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStatusTarget(null)}>
                Close
              </Button>
              <Button
                type="submit"
                variant={nextStatus === 'TERMINATED' ? 'destructive' : 'default'}
                disabled={updateState.isLoading}
              >
                {updateState.isLoading ? 'Updating...' : `Confirm ${nextStatus}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
