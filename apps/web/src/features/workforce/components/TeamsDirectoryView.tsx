'use client';

import { useState, type FormEvent } from 'react';
import { Building2, Plus, UsersRound } from 'lucide-react';
import type { PermissionKey, TeamDetailDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useCreateTeamMutation,
  useGetEmployeesQuery,
  useGetEmployeeTenantOptionsQuery,
  useGetTeamsQuery,
  usePutTeamMembersMutation,
} from '../api/workforce.api';

export function TeamsDirectoryView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('workforce.employees.manage');

  const teamsQuery = useGetTeamsQuery({ page: 1, limit: 50 });
  const employeesQuery = useGetEmployeesQuery({ page: 1, limit: 100 });
  const tenantsQuery = useGetEmployeeTenantOptionsQuery();

  const [createTeam, createState] = useCreateTeamMutation();
  const [putTeamMembers, putState] = usePutTeamMembersMutation();

  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [leadUserId, setLeadUserId] = useState('');

  const [editTeam, setEditTeam] = useState<TeamDetailDto | null>(null);
  const [selectedEmpIds, setSelectedEmpIds] = useState<Set<string>>(new Set());
  const [selectedTenantIds, setSelectedTenantIds] = useState<Set<string>>(new Set());
  const [editLeadUserId, setEditLeadUserId] = useState('');

  const teams = teamsQuery.data?.data ?? [];
  const employees = employeesQuery.data?.data ?? [];
  const tenants = tenantsQuery.data?.data ?? [];

  async function handleCreateTeam(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await createTeam({
        name: teamName.trim(),
        leadUserId: leadUserId || null,
        isActive: true,
      }).unwrap();
      setBanner({ tone: 'ok', text: `Created team "${res.data.name}".` });
      setTeamName('');
      setLeadUserId('');
      setCreateOpen(false);
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to save team.' });
    }
  }

  function openManageModal(team: TeamDetailDto) {
    setEditTeam(team);
    setEditLeadUserId(team.leadUserId ?? '');
    setSelectedEmpIds(new Set(team.members.map((m) => m.employeeId)));
    setSelectedTenantIds(new Set(team.assignedTenants.filter((t) => t.isActive).map((t) => t.tenantId)));
  }

  async function handleSaveRoster(e: FormEvent) {
    e.preventDefault();
    if (!editTeam) return;
    setBanner(null);
    try {
      await putTeamMembers({
        teamId: editTeam.id,
        body: {
          leadUserId: editLeadUserId || null,
          employeeIds: Array.from(selectedEmpIds),
          tenantIds: Array.from(selectedTenantIds),
        },
      }).unwrap();
      setBanner({ tone: 'ok', text: `Updated members & client scope for "${editTeam.name}".` });
      setEditTeam(null);
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to save team.' });
    }
  }

  const parsedErr = parseRtkError(teamsQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operational Teams & Scope"
        description="Group operations executives under team leads and grant active team-wide client workspace assignments."
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Team
            </Button>
          ) : null
        }
      />

      {banner ? (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-sm ${
            banner.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-destructive/30 bg-destructive/10 text-destructive'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      <StateBoundary
        isLoading={teamsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        isEmpty={teams.length === 0}
        onRetry={() => teamsQuery.refetch()}
        emptyTitle="No teams configured"
        emptyDescription="Create an operational desk team to organize staff rosters and shared client assignments."
      >
        <div className="grid gap-3 md:grid-cols-2">
          {teams.map((team) => (
            <Card key={team.id} className="border-border/60 shadow-none">
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <UsersRound className="h-4 w-4 text-primary" />
                      <h3 className="font-semibold text-foreground">{team.name}</h3>
                      <StatusBadge status={team.isActive ? 'ACTIVE' : 'PAUSED'} />
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Lead: {team.leadName ?? 'Unassigned'} · {team.members.length} member(s)
                    </p>
                  </div>
                  {canManage ? (
                    <Button size="sm" variant="outline" onClick={() => openManageModal(team)}>
                      Manage Roster
                    </Button>
                  ) : null}
                </div>

                <div>
                  <div className="mb-1 text-[11px] font-medium text-muted-foreground">Members</div>
                  <div className="flex flex-wrap gap-1.5">
                    {team.members.length === 0 ? (
                      <span className="text-xs text-muted-foreground">No members assigned.</span>
                    ) : (
                      team.members.map((m) => (
                        <Badge key={m.employeeId} tone="neutral">
                          {m.fullName} ({m.employeeCode})
                        </Badge>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                    <Building2 className="h-3 w-3" />
                    Team Client Assignments
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {team.assignedTenants.length === 0 ? (
                      <span className="text-xs text-muted-foreground">No client orgs assigned.</span>
                    ) : (
                      team.assignedTenants.map((t) => (
                        <Badge key={t.tenantId} tone={t.isActive ? 'success' : 'neutral'}>
                          {t.tenantName}
                        </Badge>
                      ))
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </StateBoundary>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Operational Team</DialogTitle>
            <DialogDescription>
              Teams share workload visibility and grant client access via team_client_assignments.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTeam} className="space-y-3">
            <FormField label="Team Name">
              <Input
                required
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="Chattogram COD Desk"
              />
            </FormField>
            <FormField label="Team Lead">
              <NativeSelect value={leadUserId} onChange={(e) => setLeadUserId(e.target.value)}>
                <option value="">Select Lead (Optional)</option>
                {employees
                  .filter((e) => e.employmentStatus === 'ACTIVE')
                  .map((emp) => (
                    <option key={emp.userId} value={emp.userId}>
                      {emp.fullName} ({emp.employeeCode})
                    </option>
                  ))}
              </NativeSelect>
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Creating...' : 'Create Team'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editTeam)} onOpenChange={(o) => !o && setEditTeam(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Manage Team Roster · {editTeam?.name}</DialogTitle>
            <DialogDescription>
              Members of active teams inherit access to every assigned client organization.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveRoster} className="space-y-3">
            <FormField label="Team Lead">
              <NativeSelect value={editLeadUserId} onChange={(e) => setEditLeadUserId(e.target.value)}>
                <option value="">Unassigned</option>
                {employees.map((emp) => (
                  <option key={emp.userId} value={emp.userId}>
                    {emp.fullName} ({emp.employeeCode})
                  </option>
                ))}
              </NativeSelect>
            </FormField>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="text-xs font-medium">Staff Members ({selectedEmpIds.size})</div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-border/60 p-2">
                  {employees.map((emp) => (
                    <label
                      key={emp.id}
                      className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                    >
                      <Checkbox
                        checked={selectedEmpIds.has(emp.id)}
                        onCheckedChange={(checked) => {
                          setSelectedEmpIds((prev) => {
                            const next = new Set(prev);
                            if (checked === true) next.add(emp.id);
                            else next.delete(emp.id);
                            return next;
                          });
                        }}
                      />
                      <span>{emp.fullName}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium">Assigned Clients ({selectedTenantIds.size})</div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-border/60 p-2">
                  {tenants.map((t) => (
                    <label
                      key={t.id}
                      className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                    >
                      <Checkbox
                        checked={selectedTenantIds.has(t.id)}
                        onCheckedChange={(checked) => {
                          setSelectedTenantIds((prev) => {
                            const next = new Set(prev);
                            if (checked === true) next.add(t.id);
                            else next.delete(t.id);
                            return next;
                          });
                        }}
                      />
                      <span>{t.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditTeam(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={putState.isLoading}>
                {putState.isLoading ? 'Saving...' : 'Save Roster & Client Scope'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
