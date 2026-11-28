'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ALLOWED_AUTOMATION_ACTIONS,
  AUTOMATION_TRIGGER_EVENTS,
  type PermissionKey,
  type WorkflowConditionOperator,
} from '@operix/contracts';
import { GitBranch, Play, Plus, Power } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  FormField,
  Input,
  PageHeader,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useActivateWorkflowMutation,
  useCreateWorkflowMutation,
  useGetWorkflowsQuery,
  useToggleWorkflowMutation,
} from '../api/automation.api';

export function WorkflowsListView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  if (!activeTenantId && me?.tenants[0]?.id) {
    dispatch(setActiveTenantId(me.tenants[0].id));
  }

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('automation.workflows.manage');

  const workflowsQuery = useGetWorkflowsQuery(
    { tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const [createWorkflow, createState] = useCreateWorkflowMutation();
  const [activateWorkflow, activateState] = useActivateWorkflowMutation();
  const [toggleWorkflow, toggleState] = useToggleWorkflowMutation();

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [triggerEvent, setTriggerEvent] = useState<string>(AUTOMATION_TRIGGER_EVENTS[0]);
  const [condField, setCondField] = useState('messageText');
  const [condOp, setCondOp] = useState<WorkflowConditionOperator>('contains');
  const [condValue, setCondValue] = useState('delivery');
  const [actionType, setActionType] = useState<(typeof ALLOWED_AUTOMATION_ACTIONS)[number]>('ADD_TAG');
  const [actionTagOrNote, setActionTagOrNote] = useState('delivery-inquiry');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'activate'; id: string; name: string; version: number }
    | { type: 'toggle'; id: string; name: string; nextEnabled: boolean }
    | null
  >(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const actionConfig =
        actionType === 'ADD_TAG'
          ? { tag: actionTagOrNote.trim() || 'auto-tag' }
          : { note: actionTagOrNote.trim() || 'Follow up triggered by workflow' };
      const res = await createWorkflow({
        tenantId: resolvedTenantId,
        body: {
          name: name.trim(),
          triggerEvent,
          definitionJson: {
            matchMode: 'AND',
            conditions: condField.trim()
              ? [{ field: condField.trim(), operator: condOp, value: condValue.trim() }]
              : [],
            actions: [{ type: actionType, config: actionConfig }],
          },
        },
      }).unwrap();
      setBanner({ tone: 'ok', text: `Created workflow "${res.data.name}" (v1 DRAFT).` });
      setCreateOpen(false);
      setName('');
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Failed creating workflow.' });
    }
  };

  const workflows = workflowsQuery.data?.data ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Automation Workflows"
        description="Versioned Trigger → Condition → Action rules with immutable active snapshots and ADR-009 guardrails."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/app/automation/runs">
              <Button size="sm" variant="outline">
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Runs & DLQ</span>
              </Button>
            </Link>
            {canManage ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Workflow</span>
              </Button>
            ) : null}
          </div>
        }
      />

      {banner ? (
        <div
          className={`rounded-xl px-3 py-2 text-xs ${
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-rose-900'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      <StateBoundary
        isLoading={workflowsQuery.isLoading}
        isForbidden={parseRtkError(workflowsQuery.error)?.code === 'PERMISSION_DENIED'}
        errorMessage={
          workflowsQuery.isError
            ? (parseRtkError(workflowsQuery.error)?.message ?? 'Failed loading workflows.')
            : null
        }
      >
        <div className="space-y-2">
          {workflows.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-xs text-muted-foreground">
                No automation workflows configured for this seller yet.
              </CardContent>
            </Card>
          ) : (
            workflows.map((wf) => (
              <Card key={wf.id}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <GitBranch className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      <Link
                        href={`/app/automation/workflows/${wf.id}`}
                        className="text-sm font-semibold text-foreground hover:text-primary"
                      >
                        {wf.name}
                      </Link>
                      <StatusBadge status={wf.latestStatus} />
                      {wf.activeVersion ? (
                        <Badge tone="success">Active v{wf.activeVersion}</Badge>
                      ) : (
                        <Badge tone="neutral">No Active Version</Badge>
                      )}
                      <Badge tone={wf.isEnabled ? 'success' : 'neutral'}>
                        {wf.isEnabled ? 'Enabled' : 'Paused'}
                      </Badge>
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Trigger: {wf.triggerEvent} · Latest v{wf.latestVersion}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canManage && !wf.activeVersionId ? (
                      <Button
                        size="sm"
                        disabled={activateState.isLoading}
                        onClick={() =>
                          setConfirmAction({
                            type: 'activate',
                            id: wf.id,
                            name: wf.name,
                            version: wf.latestVersion,
                          })
                        }
                      >
                        Activate v{wf.latestVersion}
                      </Button>
                    ) : null}
                    {canManage && wf.activeVersionId ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={toggleState.isLoading}
                        onClick={() =>
                          setConfirmAction({
                            type: 'toggle',
                            id: wf.id,
                            name: wf.name,
                            nextEnabled: !wf.isEnabled,
                          })
                        }
                      >
                        <Power className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{wf.isEnabled ? 'Pause' : 'Enable'}</span>
                      </Button>
                    ) : null}
                    <Link href={`/app/automation/workflows/${wf.id}`}>
                      <Button size="sm" variant="outline">
                        Inspect Builder
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </StateBoundary>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle>Create Automation Workflow</SheetTitle>
            <SheetDescription>
              Autonomous financial actions (AUTO_REFUND, AUTO_CANCEL_ORDER, AUTO_SEND_OUTSIDE_24H)
              are blocked by policy.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreate} className="flex flex-1 flex-col text-xs">
            <SheetBody className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Workflow Name" htmlFor="wf-create-name">
                  <Input
                    id="wf-create-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Tag Return Policy Inquiries"
                    required
                  />
                </FormField>
                <FormField label="Trigger Event" htmlFor="wf-create-trigger">
                  <SelectField
                    id="wf-create-trigger"
                    value={triggerEvent}
                    onValueChange={setTriggerEvent}
                    options={AUTOMATION_TRIGGER_EVENTS.map((ev) => ({
                      value: ev,
                      label: ev,
                    }))}
                  />
                </FormField>
              </div>

              <div className="grid gap-2 rounded-xl bg-muted/45 p-3 sm:grid-cols-3">
                <FormField label="Condition Field" htmlFor="wf-cond-field">
                  <Input
                    id="wf-cond-field"
                    value={condField}
                    onChange={(e) => setCondField(e.target.value)}
                  />
                </FormField>
                <FormField label="Operator" htmlFor="wf-cond-op">
                  <SelectField
                    id="wf-cond-op"
                    value={condOp}
                    onValueChange={(v) => setCondOp(v as WorkflowConditionOperator)}
                    options={[
                      { value: 'contains', label: 'contains' },
                      { value: 'equals', label: 'equals' },
                      { value: 'not_equals', label: 'not_equals' },
                      { value: 'exists', label: 'exists' },
                    ]}
                  />
                </FormField>
                <FormField label="Value" htmlFor="wf-cond-val">
                  <Input
                    id="wf-cond-val"
                    value={condValue}
                    onChange={(e) => setCondValue(e.target.value)}
                  />
                </FormField>
              </div>

              <div className="grid gap-2 rounded-xl bg-muted/45 p-3 sm:grid-cols-2">
                <FormField label="Permitted Action" htmlFor="wf-create-action">
                  <SelectField
                    id="wf-create-action"
                    value={actionType}
                    onValueChange={(v) =>
                      setActionType(v as (typeof ALLOWED_AUTOMATION_ACTIONS)[number])
                    }
                    options={ALLOWED_AUTOMATION_ACTIONS.map((a) => ({
                      value: a,
                      label: a,
                    }))}
                  />
                </FormField>
                <FormField
                  label={actionType === 'ADD_TAG' ? 'Tag Key' : 'Task / Action Note'}
                  htmlFor="wf-create-action-note"
                >
                  <Input
                    id="wf-create-action-note"
                    value={actionTagOrNote}
                    onChange={(e) => setActionTagOrNote(e.target.value)}
                    required
                  />
                </FormField>
              </div>
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Creating...' : 'Save v1 DRAFT'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(o) => !o && setConfirmAction(null)}
        title={
          confirmAction?.type === 'activate'
            ? `Activate workflow "${confirmAction.name}" v${confirmAction.version}?`
            : confirmAction?.nextEnabled
              ? `Enable workflow "${confirmAction.name}"?`
              : `Pause workflow "${confirmAction?.name ?? ''}"?`
        }
        description={
          confirmAction?.type === 'activate'
            ? 'Activates the latest draft version to run automatically on matching trigger events.'
            : confirmAction?.nextEnabled
              ? 'Resumes automated rule execution for incoming events.'
              : 'Stops automated rule execution until re-enabled.'
        }
        confirmLabel={
          confirmAction?.type === 'activate'
            ? 'Activate Workflow'
            : confirmAction?.nextEnabled
              ? 'Enable Workflow'
              : 'Pause Workflow'
        }
        variant={
          confirmAction?.type === 'toggle' && !confirmAction.nextEnabled
            ? 'destructive'
            : 'default'
        }
        isSubmitting={activateState.isLoading || toggleState.isLoading}
        onConfirm={async () => {
          if (!confirmAction) return;
          setBanner(null);
          try {
            if (confirmAction.type === 'activate') {
              await activateWorkflow({
                workflowId: confirmAction.id,
                tenantId: resolvedTenantId,
              }).unwrap();
              setBanner({ tone: 'ok', text: `Activated workflow "${confirmAction.name}".` });
            } else {
              await toggleWorkflow({
                workflowId: confirmAction.id,
                tenantId: resolvedTenantId,
                body: { isEnabled: confirmAction.nextEnabled },
              }).unwrap();
              setBanner({
                tone: 'ok',
                text: `${confirmAction.nextEnabled ? 'Enabled' : 'Paused'} workflow "${confirmAction.name}".`,
              });
            }
          } catch (err) {
            setBanner({
              tone: 'err',
              text: parseRtkError(err)?.message ?? 'Action failed.',
            });
          } finally {
            setConfirmAction(null);
          }
        }}
      />
    </div>
  );
}
