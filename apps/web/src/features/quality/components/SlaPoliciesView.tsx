'use client';

import { useState, type FormEvent } from 'react';
import { Clock, PauseCircle, Save, ShieldAlert } from 'lucide-react';
import type {
  PriorityLevel,
  SlaMonitorItemDto,
  SlaOverrideAction,
  SlaTargetType,
} from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import {
  useGetSlaEventsQuery,
  useGetSlaMonitorQuery,
  useGetSlaPoliciesQuery,
  useOverrideSlaEventMutation,
  useQualityTenantContext,
  useUpsertSlaPolicyMutation,
} from '../api/quality.api';

export function SlaPolicyForm({
  isSaving,
  onSave,
}: {
  isSaving: boolean;
  onSave: (payload: {
    targetType: SlaTargetType;
    priority: PriorityLevel;
    firstResponseMinutes: number;
    resolutionMinutes: number;
    useBusinessHours: boolean;
    isActive: boolean;
  }) => Promise<void>;
}) {
  const [targetType, setTargetType] = useState<SlaTargetType>('INBOX_FRT');
  const [priority, setPriority] = useState<PriorityLevel>('NORMAL');
  const [frt, setFrt] = useState('15');
  const [rt, setRt] = useState('120');
  const [useBusinessHours, setUseBusinessHours] = useState(true);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await onSave({
      targetType,
      priority,
      firstResponseMinutes: Math.max(1, Number(frt) || 15),
      resolutionMinutes: Math.max(1, Number(rt) || 120),
      useBusinessHours,
      isActive: true,
    });
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-3 md:grid-cols-6">
      <FormField label="Target Type" htmlFor="sla-target-type">
        <SelectField
          id="sla-target-type"
          aria-label="Target Type"
          value={targetType}
          onValueChange={(v) => setTargetType(v as SlaTargetType)}
          options={[
            { value: 'INBOX_FRT', label: 'INBOX_FRT' },
            { value: 'INBOX_RT', label: 'INBOX_RT' },
            { value: 'COD_VERIFY', label: 'COD_VERIFY' },
            { value: 'SUPPORT_TICKET', label: 'SUPPORT_TICKET' },
          ]}
        />
      </FormField>

      <FormField label="Priority" htmlFor="sla-priority">
        <SelectField
          id="sla-priority"
          aria-label="Priority"
          value={priority}
          onValueChange={(v) => setPriority(v as PriorityLevel)}
          options={[
            { value: 'LOW', label: 'LOW' },
            { value: 'NORMAL', label: 'NORMAL' },
            { value: 'HIGH', label: 'HIGH' },
            { value: 'URGENT', label: 'URGENT' },
          ]}
        />
      </FormField>

      <FormField label="First Response (min)" htmlFor="sla-frt">
        <Input
          id="sla-frt"
          type="number"
          min={1}
          value={frt}
          onChange={(e) => setFrt(e.target.value)}
          required
        />
      </FormField>

      <FormField label="Resolution (min)" htmlFor="sla-rt">
        <Input
          id="sla-rt"
          type="number"
          min={1}
          value={rt}
          onChange={(e) => setRt(e.target.value)}
          required
        />
      </FormField>

      <div className="flex items-end pb-2">
        <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal text-foreground">
          <Checkbox
            checked={useBusinessHours}
            onCheckedChange={(checked) => setUseBusinessHours(checked === true)}
          />
          <span>BD Business Hours</span>
        </Label>
      </div>

      <div className="flex items-end justify-end">
        <Button type="submit" size="sm" disabled={isSaving}>
          <Save className="mr-1.5 h-3.5 w-3.5" />
          {isSaving ? 'Saving...' : 'Save Policy'}
        </Button>
      </div>
    </form>
  );
}

function formatCountdown(item: SlaMonitorItemDto): string {
  if (item.currentState === 'MET') return `Met (${item.elapsedBusinessMinutes}m)`;
  if (item.currentState === 'OVERRIDDEN') return `Overridden (${item.elapsedBusinessMinutes}m)`;
  if (item.remainingBusinessMinutes <= 0) {
    return `Breached +${Math.abs(item.remainingBusinessMinutes)}m`;
  }
  return `${item.remainingBusinessMinutes}m left`;
}

export function SlaPoliciesView() {
  const { meLoading, tenantId } = useQualityTenantContext();
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'occurredAt',
      initialSortOrder: 'desc',
    });
  const policiesQuery = useGetSlaPoliciesQuery({ tenantId }, { skip: !tenantId });
  const monitorQuery = useGetSlaMonitorQuery({ tenantId }, { skip: !tenantId });
  const eventsQuery = useGetSlaEventsQuery(
    {
      tenantId,
      page,
      limit: 25,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
    },
    { skip: !tenantId },
  );

  const [upsertPolicy, { isLoading: isSaving }] = useUpsertSlaPolicyMutation();
  const [overrideSla, { isLoading: isOverriding }] = useOverrideSlaEventMutation();

  const [banner, setBanner] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<SlaMonitorItemDto | null>(null);
  const [overrideAction, setOverrideAction] = useState<SlaOverrideAction>('OVERRIDE');
  const [overrideReason, setOverrideReason] = useState('');

  const policies = policiesQuery.data?.data ?? [];
  const monitors = monitorQuery.data?.data ?? [];
  const events = eventsQuery.data?.data ?? [];
  const eventsPagination = eventsQuery.data?.meta?.pagination;
  type SlaEventRow = (typeof events)[number];
  const eventColumns: DataTableColumn<SlaEventRow>[] = [
    {
      key: 'occurredAt',
      header: 'Occurred At',
      sortable: true,
      sortKey: 'occurredAt',
      render: (ev) => (
        <span className="text-muted-foreground">
          <Clock className="mr-1 inline h-3 w-3" />
          {new Date(ev.occurredAt).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'eventType',
      header: 'Event',
      sortable: true,
      sortKey: 'eventType',
      render: (ev) => <StatusBadge status={ev.eventType} />,
    },
    {
      key: 'entityType',
      header: 'Entity',
      sortable: true,
      sortKey: 'entityType',
      render: (ev) => (
        <span className="font-mono text-[11px]">
          {ev.entityType}:{ev.entityId.slice(0, 8)}
        </span>
      ),
    },
    {
      key: 'elapsedBusinessMinutes',
      header: 'Elapsed',
      sortable: true,
      sortKey: 'elapsedBusinessMinutes',
      render: (ev) => `${ev.elapsedBusinessMinutes}m`,
    },
    {
      key: 'reason',
      header: 'Reason / Actor',
      render: (ev) => (
        <span className="text-muted-foreground">
          {ev.overrideReason ?? ev.actorUserName ?? 'System'}
        </span>
      ),
    },
  ];

  const errInfo = policiesQuery.error ? parseRtkError(policiesQuery.error) : null;
  const isForbidden = errInfo?.status === 403 || errInfo?.code === 'PERMISSION_DENIED';

  async function handleOverrideSubmit(e: FormEvent) {
    e.preventDefault();
    if (!overrideTarget) return;
    setErrMsg(null);
    try {
      await overrideSla({
        tenantId,
        entityType: overrideTarget.entityType,
        entityId: overrideTarget.entityId,
        action: overrideAction,
        reason: overrideReason.trim(),
      }).unwrap();
      setBanner(
        `Recorded audited SLA ${overrideAction} on ${overrideTarget.entityLabel}.`,
      );
      setOverrideTarget(null);
      setOverrideReason('');
    } catch (err) {
      setErrMsg(parseRtkError(err)?.message ?? 'Request failed');
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="SLA Policies & Business-Hours Monitor"
        description="Deterministic Asia/Dhaka business-hours + BD holiday SLA tracking with reason-audited overrides."
      />

      {banner ? (
        <div className="rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
          {banner}
        </div>
      ) : null}
      {errMsg ? (
        <div className="rounded-xl bg-rose-50/80 px-3 py-2 text-xs text-destructive">
          {errMsg}
        </div>
      ) : null}

      <StateBoundary
        isLoading={meLoading || policiesQuery.isLoading}
        isForbidden={isForbidden}
        errorMessage={!isForbidden ? (errInfo?.message ?? null) : null}
        requestId={errInfo?.requestId}
        onRetry={() => void policiesQuery.refetch()}
      >
        <Card>
          <CardHeader className="border-b border-border/35 pb-3">
            <CardTitle className="text-sm font-semibold">Configure SLA Policy Target</CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <SlaPolicyForm
              isSaving={isSaving}
              onSave={async (payload) => {
                setErrMsg(null);
                try {
                  const res = await upsertPolicy({ ...payload, tenantId }).unwrap();
                  setBanner(
                    `Saved ${res.data.targetType} (${res.data.priority}): FRT ${res.data.firstResponseMinutes}m / RT ${res.data.resolutionMinutes}m.`,
                  );
                } catch (err) {
                  setErrMsg(parseRtkError(err)?.message ?? 'Request failed');
                }
              }}
            />

            {policies.length > 0 ? (
              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {policies.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl bg-muted/45 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <strong className="font-semibold">{p.targetType}</strong>
                      <StatusBadge status={p.priority} />
                    </div>
                    <div className="mt-1 text-muted-foreground">
                      FRT: {p.firstResponseMinutes}m · RT: {p.resolutionMinutes}m
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {p.useBusinessHours ? 'Asia/Dhaka Business Hours' : '24/7 Calendar'}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Tabs defaultValue="monitor">
          <TabsList>
            <TabsTrigger value="monitor">Live SLA Clocks ({monitors.length})</TabsTrigger>
            <TabsTrigger value="events">
              Append-Only Event Ledger ({eventsPagination && eventsPagination.type === 'offset' ? eventsPagination.total : events.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="monitor" className="pt-3">
            <StateBoundary
              isLoading={monitorQuery.isLoading}
              isEmpty={monitors.length === 0}
              emptyTitle="No SLA clocks tracked yet"
              emptyDescription="SLA timers automatically start when customer conversations or verification tickets arrive under an active policy."
            >
              <Card className="overflow-hidden">
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Entity</TableHead>
                        <TableHead>Policy</TableHead>
                        <TableHead>Elapsed / Target</TableHead>
                        <TableHead>Countdown & State</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {monitors.map((item) => (
                        <TableRow key={`${item.entityType}:${item.entityId}`}>
                          <TableCell className="font-medium text-foreground">
                            {item.entityLabel}
                            {item.overrideReason ? (
                              <div className="text-[11px] font-normal text-muted-foreground">
                                Note: {item.overrideReason}
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            {item.targetType} · {item.priority}
                          </TableCell>
                          <TableCell>
                            {item.elapsedBusinessMinutes}m / {item.targetMinutes}m ({item.percentUsed}%)
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <StatusBadge status={item.currentState} />
                              <span className="font-medium">{formatCountdown(item)}</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setOverrideTarget(item);
                                setOverrideAction(
                                  item.currentState === 'PAUSED' ? 'RESUME' : 'OVERRIDE',
                                );
                              }}
                            >
                              <PauseCircle className="mr-1 h-3.5 w-3.5" />
                              Pause / Override
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </StateBoundary>
          </TabsContent>

          <TabsContent value="events" className="space-y-3 pt-3">
            <div className="flex items-center justify-end">
              <Input
                aria-label="Search SLA events"
                placeholder="Search entity, event, reason..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-64 text-xs"
              />
            </div>
            <DataTable
              columns={eventColumns}
              data={events}
              getRowKey={(ev) => ev.id}
              sorting={sorting}
              pagination={
                eventsPagination && eventsPagination.type === 'offset'
                  ? {
                      page: eventsPagination.page,
                      totalPages: eventsPagination.totalPages,
                      total: eventsPagination.total,
                      onPageChange: setPage,
                    }
                  : undefined
              }
              emptyTitle="No SLA events recorded yet."
              isLoading={eventsQuery.isLoading}
            />
          </TabsContent>
        </Tabs>
      </StateBoundary>

      <Dialog
        open={Boolean(overrideTarget)}
        onOpenChange={(isOpen) => (!isOpen ? setOverrideTarget(null) : undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-600" />
              SLA Pause / Override (Audit Logged)
            </DialogTitle>
            <DialogDescription>
              Appends an immutable SLA event. Requires a justification of at least 10 characters.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleOverrideSubmit(e)} className="space-y-3">
            <FormField label="SLA Action" htmlFor="sla-override-action">
              <SelectField
                id="sla-override-action"
                aria-label="SLA Action"
                value={overrideAction}
                onValueChange={(v) => setOverrideAction(v as SlaOverrideAction)}
                options={[
                  { value: 'PAUSE', label: 'PAUSE (Freeze clock)' },
                  { value: 'RESUME', label: 'RESUME (Restart paused clock)' },
                  { value: 'OVERRIDE', label: 'OVERRIDE (Exception close)' },
                ]}
              />
            </FormField>
            <FormField label="Reason (min 10 chars)">
              <Textarea
                rows={3}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Customer asked to postpone callback after Friday holiday..."
                required
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOverrideTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isOverriding || overrideReason.trim().length < 10}
              >
                {isOverriding ? 'Recording...' : 'Confirm SLA Event'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
