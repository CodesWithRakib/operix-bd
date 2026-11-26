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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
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
      <FormField label="Target Type">
        <NativeSelect
          value={targetType}
          onChange={(e) => setTargetType(e.target.value as SlaTargetType)}
        >
          <option value="INBOX_FRT">INBOX_FRT</option>
          <option value="INBOX_RT">INBOX_RT</option>
          <option value="COD_VERIFY">COD_VERIFY</option>
          <option value="SUPPORT_TICKET">SUPPORT_TICKET</option>
        </NativeSelect>
      </FormField>

      <FormField label="Priority">
        <NativeSelect
          value={priority}
          onChange={(e) => setPriority(e.target.value as PriorityLevel)}
        >
          <option value="LOW">LOW</option>
          <option value="NORMAL">NORMAL</option>
          <option value="HIGH">HIGH</option>
          <option value="URGENT">URGENT</option>
        </NativeSelect>
      </FormField>

      <FormField label="First Response (min)">
        <Input
          type="number"
          min={1}
          value={frt}
          onChange={(e) => setFrt(e.target.value)}
          required
        />
      </FormField>

      <FormField label="Resolution (min)">
        <Input
          type="number"
          min={1}
          value={rt}
          onChange={(e) => setRt(e.target.value)}
          required
        />
      </FormField>

      <div className="flex items-end pb-2">
        <label className="flex items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            checked={useBusinessHours}
            onChange={(e) => setUseBusinessHours(e.target.checked)}
          />
          BD Business Hours
        </label>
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
  const policiesQuery = useGetSlaPoliciesQuery({ tenantId }, { skip: !tenantId });
  const monitorQuery = useGetSlaMonitorQuery({ tenantId }, { skip: !tenantId });
  const eventsQuery = useGetSlaEventsQuery({ tenantId, limit: 50 }, { skip: !tenantId });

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
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
          {banner}
        </div>
      ) : null}
      {errMsg ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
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
        <Card className="border-border/60 shadow-none">
          <CardHeader className="border-b border-border/50 pb-3">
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
                    className="rounded-lg border border-border/60 bg-muted/20 p-2.5 text-xs"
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
            <TabsTrigger value="events">Append-Only Event Ledger ({events.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="monitor" className="pt-3">
            <StateBoundary
              isLoading={monitorQuery.isLoading}
              isEmpty={monitors.length === 0}
              emptyTitle="No SLA clocks tracked yet"
              emptyDescription="SLA timers automatically start when customer conversations or verification tickets arrive under an active policy."
            >
              <Card className="border-border/60 shadow-none">
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border/60 bg-muted/30 text-[11px] uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Entity</th>
                          <th className="px-4 py-2.5 font-medium">Policy</th>
                          <th className="px-4 py-2.5 font-medium">Elapsed / Target</th>
                          <th className="px-4 py-2.5 font-medium">Countdown & State</th>
                          <th className="px-4 py-2.5 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {monitors.map((item) => (
                          <tr key={`${item.entityType}:${item.entityId}`} className="hover:bg-muted/20">
                            <td className="px-4 py-2.5 font-medium text-foreground">
                              {item.entityLabel}
                              {item.overrideReason ? (
                                <div className="text-[11px] font-normal text-muted-foreground">
                                  Note: {item.overrideReason}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-4 py-2.5">
                              {item.targetType} · {item.priority}
                            </td>
                            <td className="px-4 py-2.5">
                              {item.elapsedBusinessMinutes}m / {item.targetMinutes}m ({item.percentUsed}%)
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2">
                                <StatusBadge status={item.currentState} />
                                <span className="font-medium">{formatCountdown(item)}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right">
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
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </StateBoundary>
          </TabsContent>

          <TabsContent value="events" className="pt-3">
            <Card className="border-border/60 shadow-none">
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border/60 bg-muted/30 text-[11px] uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Occurred At</th>
                        <th className="px-4 py-2.5 font-medium">Event</th>
                        <th className="px-4 py-2.5 font-medium">Entity</th>
                        <th className="px-4 py-2.5 font-medium">Elapsed</th>
                        <th className="px-4 py-2.5 font-medium">Reason / Actor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {events.map((ev) => (
                        <tr key={ev.id}>
                          <td className="px-4 py-2.5 text-muted-foreground">
                            <Clock className="mr-1 inline h-3 w-3" />
                            {new Date(ev.occurredAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={ev.eventType} />
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">
                            {ev.entityType}:{ev.entityId.slice(0, 8)}
                          </td>
                          <td className="px-4 py-2.5">{ev.elapsedBusinessMinutes}m</td>
                          <td className="px-4 py-2.5 text-muted-foreground">
                            {ev.overrideReason ?? ev.actorUserName ?? 'System'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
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
            <FormField label="SLA Action">
              <NativeSelect
                value={overrideAction}
                onChange={(e) => setOverrideAction(e.target.value as SlaOverrideAction)}
              >
                <option value="PAUSE">PAUSE (Freeze clock)</option>
                <option value="RESUME">RESUME (Restart paused clock)</option>
                <option value="OVERRIDE">OVERRIDE (Exception close)</option>
              </NativeSelect>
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
