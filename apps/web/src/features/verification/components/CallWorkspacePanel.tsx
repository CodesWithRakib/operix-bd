'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  XCircle,
} from 'lucide-react';
import {
  formatBdtMinor,
  type AssignableAgentDto,
  type VerificationOutcome,
  type VerificationTaskDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  FormField,
  Input,
  NativeSelect,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { KbQuickSearchDrawer } from '../../knowledge/components/KbQuickSearchDrawer';
import {
  useAssignVerificationTaskMutation,
  useLogVerificationAttemptMutation,
} from '../api/verification.api';
import { AdvisoryRiskBanner } from './AdvisoryRiskBanner';
import { CallbackDatetimeModal } from './CallbackDatetimeModal';
import { ClientScriptCard } from './ClientScriptCard';

interface CallWorkspacePanelProps {
  task: VerificationTaskDto;
  tenantId: string;
  agents: readonly AssignableAgentDto[];
  canAssign: boolean;
  canLogAttempt: boolean;
}

export function CallWorkspacePanel({
  task,
  tenantId,
  agents,
  canAssign,
  canLogAttempt,
}: CallWorkspacePanelProps) {
  const [notes, setNotes] = useState('');
  const [durationSeconds, setDurationSeconds] = useState('');
  const [callbackOpen, setCallbackOpen] = useState(false);
  const [kbOpen, setKbOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [assignTask, assignState] = useAssignVerificationTaskMutation();
  const [logAttempt, attemptState] = useLogVerificationAttemptMutation();

  const isTerminal = task.status === 'CONFIRMED' || task.status === 'CANCELLED';

  async function submitOutcome(outcome: VerificationOutcome, callbackAt?: string, cbNotes?: string) {
    setActionError(null);
    setActionMessage(null);
    const parsedDuration =
      durationSeconds.trim().length > 0 ? Number.parseInt(durationSeconds.trim(), 10) : null;
    if (parsedDuration !== null && (!Number.isInteger(parsedDuration) || parsedDuration < 0)) {
      setActionError('Call duration must be a non-negative integer (seconds).');
      return;
    }

    try {
      const mergedNotes = cbNotes || notes.trim() || null;
      const res = await logAttempt({
        tenantId,
        taskId: task.id,
        body: {
          outcome,
          notes: mergedNotes,
          durationSeconds: parsedDuration,
          ...(callbackAt ? { callbackAt } : {}),
        },
      }).unwrap();
      setNotes('');
      setDurationSeconds('');
      setCallbackOpen(false);
      setActionMessage(
        `Logged ${outcome} · Order ${res.data.task.orderNumber} is now ${res.data.orderStatus}`,
      );
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Failed to record verification attempt.');
    }
  }

  async function handleAssigneeChange(userId: string) {
    setActionError(null);
    setActionMessage(null);
    try {
      await assignTask({
        tenantId,
        taskId: task.id,
        body: { assignedUserId: userId || null },
      }).unwrap();
      setActionMessage('Updated verification task assignee.');
    } catch (err) {
      setActionError(parseRtkError(err)?.message ?? 'Failed to assign verification task.');
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/app/operations/orders/${task.orderId}`}
                className="font-mono text-sm font-semibold text-primary hover:underline"
              >
                {task.orderNumber}
              </Link>
              <StatusBadge status={task.status} />
              <StatusBadge status={task.orderStatus} />
              {task.isCallbackDue ? (
                <Badge tone="warning">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>Callback Due</span>
                </Badge>
              ) : null}
            </div>
            <p className="text-sm font-semibold text-foreground">{task.customerDisplayName}</p>
            <p className="font-mono text-xs text-foreground">
              {task.phone ?? task.phoneMasked}{' '}
              <span className="font-sans text-[11px] text-muted-foreground">
                · {task.area}, {task.district}
              </span>
            </p>
            <p className="text-[11px] text-muted-foreground">
              {task.addressLine ?? 'Full street address masked (requires PERM-031)'}
            </p>
          </div>

          <div className="space-y-1.5 text-right">
            <p className="text-[11px] text-muted-foreground">COD Collectible</p>
            <p className="text-base font-semibold tabular-nums text-foreground">
              {formatBdtMinor(task.codCollectibleMinor, 'en')}
            </p>
            <p className="text-[11px] text-muted-foreground">
              Attempts: {task.attemptCount} / {task.maxAttempts}
            </p>
          </div>
        </div>

        {canAssign ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
            <span className="font-medium text-foreground">Assigned Agent</span>
            <NativeSelect
              aria-label="Assign verification task"
              disabled={assignState.isLoading || isTerminal}
              value={task.assignedUserId ?? ''}
              onChange={(e) => void handleAssigneeChange(e.target.value)}
              className="w-60"
            >
              <option value="">Unassigned Queue</option>
              {agents.map((a) => (
                <option key={a.userId} value={a.userId}>
                  {a.fullName}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}

        <AdvisoryRiskBanner flags={task.advisoryRiskFlags} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <ClientScriptCard task={task} />
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setKbOpen(true)}>
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>SOP / KB Lookup</span>
          </Button>
        </div>

        <div className="rounded-xl border border-border/60 overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border/60 bg-muted/35 text-[11px] text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5">Line Item</th>
                <th className="px-3 py-1.5">SKU</th>
                <th className="px-3 py-1.5 text-right">Qty</th>
                <th className="px-3 py-1.5 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {task.items.map((it) => (
                <tr key={it.id}>
                  <td className="px-3 py-1.5">
                    <span className="font-medium text-foreground">{it.productNameSnapshot}</span>{' '}
                    <span className="text-muted-foreground">({it.variantNameSnapshot})</span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px]">{it.skuSnapshot}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{it.quantity}</td>
                  <td className="px-3 py-1.5 text-right font-mono">
                    {formatBdtMinor(it.lineTotalMinor, 'en')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {actionError ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {actionError}
          </div>
        ) : null}
        {actionMessage ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
            {actionMessage}
          </div>
        ) : null}

        {canLogAttempt && !isTerminal ? (
          <div className="space-y-3 rounded-xl border border-border/60 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <FormField label="Call Outcome Notes" htmlFor="verify-call-notes">
                  <Textarea
                    id="verify-call-notes"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Landmark confirmed near mosque, customer ready for afternoon delivery..."
                  />
                </FormField>
              </div>
              <FormField label="Duration (sec)" htmlFor="verify-call-duration">
                <Input
                  id="verify-call-duration"
                  type="number"
                  min="0"
                  max="86400"
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(e.target.value)}
                  placeholder="45"
                />
              </FormField>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={attemptState.isLoading}
                onClick={() => void submitOutcome('CONFIRMED')}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Confirm (Ready to Ship)</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={attemptState.isLoading}
                onClick={() => setCallbackOpen(true)}
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Callback Requested</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={attemptState.isLoading}
                onClick={() => void submitOutcome('NO_ANSWER')}
              >
                <PhoneMissed className="h-3.5 w-3.5" aria-hidden="true" />
                <span>No Answer</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={attemptState.isLoading}
                onClick={() => void submitOutcome('BUSY')}
              >
                <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Busy</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={attemptState.isLoading}
                onClick={() => void submitOutcome('WRONG_NUMBER')}
              >
                <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Wrong Number (Hold)</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={attemptState.isLoading}
                onClick={() => void submitOutcome('CANCEL_REQUESTED')}
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel Order</span>
              </Button>
            </div>
          </div>
        ) : null}

        <div className="space-y-2 border-t border-border/60 pt-3">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold text-foreground">
              Immutable Call Attempts ({task.attempts.length})
            </h4>
            {task.nextCallbackAt && !isTerminal ? (
              <span className="text-[11px] text-amber-800">
                Next retry / callback: {new Date(task.nextCallbackAt).toLocaleString()}
              </span>
            ) : null}
          </div>

          {task.attempts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
              No call attempts logged yet for this order.
            </p>
          ) : (
            <div className="space-y-1.5">
              {task.attempts.map((att) => (
                <div
                  key={att.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border/50 bg-muted/20 px-3 py-2"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={att.outcome} />
                      <span className="text-[11px] font-medium text-foreground">
                        {att.actorUserName ?? 'Operations Agent'}
                      </span>
                    </div>
                    {att.notes ? <p className="text-[11px] text-foreground">{att.notes}</p> : null}
                  </div>
                  <div className="text-right text-[10px] text-muted-foreground">
                    <p>{new Date(att.createdAt).toLocaleString()}</p>
                    {att.durationSeconds !== null ? <p>{att.durationSeconds}s duration</p> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <CallbackDatetimeModal
          open={callbackOpen}
          onOpenChange={setCallbackOpen}
          isSubmitting={attemptState.isLoading}
          onConfirm={async ({ callbackAtIso, notes: cbNotes }) => {
            await submitOutcome('CALLBACK_REQUESTED', callbackAtIso, cbNotes);
          }}
        />

        <KbQuickSearchDrawer
          open={kbOpen}
          onOpenChange={setKbOpen}
          tenantId={tenantId}
          onInsertSnippet={(snippet) =>
            setNotes((prev) => (prev ? `${prev}\n${snippet}` : snippet))
          }
        />
      </CardContent>
    </Card>
  );
}
