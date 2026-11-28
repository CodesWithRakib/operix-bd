'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ALLOWED_AUTOMATION_ACTIONS, type PermissionKey } from '@operix/contracts';
import { ArrowLeft, CheckCircle2, Play, Plus } from 'lucide-react';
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
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useActivateWorkflowMutation,
  useEvaluateWorkflowTriggerMutation,
  useGetWorkflowDetailQuery,
  useUpdateWorkflowCloneDraftMutation,
} from '../api/automation.api';

interface WorkflowDetailViewProps {
  workflowId: string;
}

export function WorkflowDetailView({ workflowId }: WorkflowDetailViewProps) {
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

  const detailQuery = useGetWorkflowDetailQuery(
    { workflowId, tenantId: resolvedTenantId },
    { skip: !resolvedTenantId },
  );
  const [cloneDraft, cloneState] = useUpdateWorkflowCloneDraftMutation();
  const [activateWorkflow, activateState] = useActivateWorkflowMutation();
  const [evaluateTrigger, evalState] = useEvaluateWorkflowTriggerMutation();

  const detail = detailQuery.data?.data;

  const [newActionType, setNewActionType] =
    useState<(typeof ALLOWED_AUTOMATION_ACTIONS)[number]>('CREATE_FOLLOWUP');
  const [newActionNote, setNewActionNote] = useState('Escalate delivery question to lead');
  const [testPayloadText, setTestPayloadText] = useState('Bhai Dhaka delivery charge koto?');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [confirmVersion, setConfirmVersion] = useState<{ id: string; version: number } | null>(
    null,
  );

  const latestVersion = detail?.versions[0] ?? null;

  const handleCloneDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !latestVersion) return;
    setBanner(null);
    try {
      const nextActions = [
        ...latestVersion.definitionJson.actions,
        {
          type: newActionType,
          config:
            newActionType === 'ADD_TAG'
              ? { tag: newActionNote.trim().toLowerCase() || 'followup' }
              : { note: newActionNote.trim() || 'Automated follow-up' },
        },
      ];
      const res = await cloneDraft({
        workflowId: detail.id,
        tenantId: resolvedTenantId,
        body: {
          definitionJson: {
            matchMode: latestVersion.definitionJson.matchMode,
            conditions: latestVersion.definitionJson.conditions,
            actions: nextActions,
          },
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Saved editable DRAFT v${res.data.latestVersion} (existing active version untouched).`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Failed cloning draft.' });
    }
  };

  const handleTestTrigger = async () => {
    if (!detail) return;
    setBanner(null);
    try {
      const res = await evaluateTrigger({
        tenantId: resolvedTenantId,
        triggerEvent: detail.triggerEvent,
        depth: 1,
        payload: {
          messageText: testPayloadText,
          isUnassigned: true,
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text:
          res.data.executedRunIds.length > 0
            ? `Triggered ${res.data.executedRunIds.length} workflow run cleanly.`
            : 'Conditions did not match test payload (0 runs executed).',
      });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Test execution failed.' });
    }
  };

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parseRtkError(detailQuery.error)?.code === 'PERMISSION_DENIED'}
      errorMessage={
        detailQuery.isError
          ? (parseRtkError(detailQuery.error)?.message ?? 'Failed loading workflow.')
          : null
      }
    >
      {detail ? (
        <div className="space-y-4">
          <PageHeader
            title={detail.name}
            description={`Trigger: ${detail.triggerEvent} · Loop guard maxDepth=5`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Link href="/app/automation/workflows">
                  <Button size="sm" variant="outline">
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>All Workflows</span>
                  </Button>
                </Link>
                <Link href="/app/automation/runs">
                  <Button size="sm" variant="outline">
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>View Runs</span>
                  </Button>
                </Link>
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

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Card>
              <CardContent className="space-y-3 p-4 text-xs">
                <h3 className="text-sm font-semibold text-foreground">
                  Immutable Versions ({detail.versions.length})
                </h3>
                <div className="space-y-2">
                  {detail.versions.map((ver) => (
                    <div
                      key={ver.id}
                      className="space-y-2 rounded-xl bg-muted/45 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-foreground">
                            v{ver.version}
                          </span>
                          <StatusBadge status={ver.status} />
                          <span className="text-[11px] text-muted-foreground">
                            {ver.definitionJson.conditions.length} condition(s) →{' '}
                            {ver.definitionJson.actions.length} action(s)
                          </span>
                        </div>
                        {canManage && ver.status === 'DRAFT' ? (
                          <Button
                            size="sm"
                            disabled={activateState.isLoading}
                            onClick={() => setConfirmVersion({ id: ver.id, version: ver.version })}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Activate v{ver.version}</span>
                          </Button>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {ver.definitionJson.conditions.map((c, idx) => (
                          <Badge key={`c-${idx}`} tone="neutral">
                            IF {c.field} {c.operator} {String(c.value ?? '')}
                          </Badge>
                        ))}
                        {ver.definitionJson.actions.map((a, idx) => (
                          <Badge key={`a-${idx}`} tone="info">
                            THEN {a.type}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <div className="space-y-3">
              {canManage ? (
                <Card>
                  <CardContent className="space-y-3 p-3.5 text-xs">
                    <h3 className="font-semibold text-foreground">
                      Clone / Append Draft Step
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Active versions stay immutable; appending spawns a new DRAFT version.
                    </p>
                    <form onSubmit={handleCloneDraft} className="space-y-2.5">
                      <FormField label="Next Step Action" htmlFor="wf-next-action">
                        <SelectField
                          id="wf-next-action"
                          value={newActionType}
                          onValueChange={(v) =>
                            setNewActionType(v as (typeof ALLOWED_AUTOMATION_ACTIONS)[number])
                          }
                          options={ALLOWED_AUTOMATION_ACTIONS.map((a) => ({
                            value: a,
                            label: a,
                          }))}
                        />
                      </FormField>
                      <FormField label="Tag / Action Note" htmlFor="wf-action-note">
                        <Input
                          id="wf-action-note"
                          value={newActionNote}
                          onChange={(e) => setNewActionNote(e.target.value)}
                          required
                        />
                      </FormField>
                      <Button
                        type="submit"
                        size="sm"
                        className="w-full"
                        disabled={cloneState.isLoading}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{cloneState.isLoading ? 'Cloning...' : 'Save as New Draft Version'}</span>
                      </Button>
                    </form>
                  </CardContent>
                </Card>
              ) : null}

              {canManage ? (
                <Card>
                  <CardContent className="space-y-2.5 p-3.5 text-xs">
                    <h3 className="font-semibold text-foreground">Trigger Dry-Run</h3>
                    <FormField label="Sample Message Payload" htmlFor="wf-dry-run-payload">
                      <Input
                        id="wf-dry-run-payload"
                        value={testPayloadText}
                        onChange={(e) => setTestPayloadText(e.target.value)}
                      />
                    </FormField>
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full"
                      disabled={evalState.isLoading || !detail.isEnabled}
                      onClick={() => void handleTestTrigger()}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{evalState.isLoading ? 'Running...' : 'Evaluate Active Trigger'}</span>
                    </Button>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={Boolean(confirmVersion)}
        onOpenChange={(o) => !o && setConfirmVersion(null)}
        title={`Activate workflow version v${confirmVersion?.version ?? ''}?`}
        description="Promotes this draft to live execution and archives any currently active version."
        confirmLabel={`Activate v${confirmVersion?.version ?? ''}`}
        isSubmitting={activateState.isLoading}
        onConfirm={async () => {
          if (!detail || !confirmVersion) return;
          setBanner(null);
          try {
            await activateWorkflow({
              workflowId: detail.id,
              versionId: confirmVersion.id,
              tenantId: resolvedTenantId,
            }).unwrap();
            setBanner({
              tone: 'ok',
              text: `Activated v${confirmVersion.version} cleanly; previous active version archived.`,
            });
          } catch (err) {
            setBanner({
              tone: 'err',
              text: parseRtkError(err)?.message ?? 'Activation failed.',
            });
          } finally {
            setConfirmVersion(null);
          }
        }}
      />
    </StateBoundary>
  );
}
