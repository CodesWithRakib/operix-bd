'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale } from 'next-intl';
import { Archive, ArrowLeft, CalendarClock, ExternalLink } from 'lucide-react';
import type { SupportedLocale } from '@operix/config';
import {
  ALLOWED_LEAD_STAGE_TRANSITIONS,
  type LeadActivityType,
  type LeadStage,
} from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  Label,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { formatMoney } from '../../../lib/money';
import { useGetMeQuery } from '../../../store/api-slice';
import { useGetPlatformStaffOptionsQuery } from '../../clients/api/clients.api';
import {
  useArchiveLeadMutation,
  useAssignLeadMutation,
  useCreateLeadActivityMutation,
  useGetLeadDetailQuery,
  useUpdateLeadMutation,
} from '../api/crm.api';
import { ConvertToClientDialog } from './ConvertToClientDialog';

export function LeadDetailView({ leadId }: { leadId: string }) {
  const router = useRouter();
  const locale = useLocale() as SupportedLocale;
  const meQuery = useGetMeQuery();
  const query = useGetLeadDetailQuery(leadId);
  const staffQuery = useGetPlatformStaffOptionsQuery();

  const [updateLead, { isLoading: isUpdating }] = useUpdateLeadMutation();
  const [assignLead, { isLoading: isAssigning }] = useAssignLeadMutation();
  const [logActivity, { isLoading: isLogging }] = useCreateLeadActivityMutation();
  const [archiveLead, { isLoading: isArchiving }] = useArchiveLeadMutation();

  const [activityType, setActivityType] = useState<LeadActivityType>('CALL');
  const [activitySummary, setActivitySummary] = useState('');
  const [activityOutcome, setActivityOutcome] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [lossDialogOpen, setLossDialogOpen] = useState(false);
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [feedbackErr, setFeedbackErr] = useState<string | null>(null);

  const lead = query.data?.data;
  const parsedErr = parseRtkError(query.error);
  const permSet = new Set(meQuery.data?.data.permissions.map((p) => p.key) ?? []);

  const handleStageAdvance = async (nextStage: LeadStage) => {
    setFeedbackErr(null);
    if (nextStage === 'LOST') {
      setLossDialogOpen(true);
      return;
    }
    try {
      await updateLead({ leadId, body: { stage: nextStage } }).unwrap();
    } catch (err) {
      setFeedbackErr(parseRtkError(err)?.message ?? 'Unable to update lead stage.');
    }
  };

  const handleConfirmLost = async (reason: string) => {
    setFeedbackErr(null);
    try {
      await updateLead({ leadId, body: { stage: 'LOST', lostReason: reason } }).unwrap();
      setLossDialogOpen(false);
    } catch (err) {
      setFeedbackErr(parseRtkError(err)?.message ?? 'Failed to mark lead LOST.');
    }
  };

  const handleAssign = async (assignedSalesUserId: string) => {
    if (!assignedSalesUserId) return;
    setFeedbackErr(null);
    try {
      await assignLead({ leadId, body: { assignedSalesUserId } }).unwrap();
    } catch (err) {
      setFeedbackErr(parseRtkError(err)?.message ?? 'Failed to assign lead.');
    }
  };

  const handleLogActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activitySummary.trim().length < 3) return;
    setFeedbackErr(null);
    try {
      await logActivity({
        leadId,
        body: {
          activityType,
          summary: activitySummary.trim(),
          outcome: activityOutcome.trim() || undefined,
          nextFollowUpAt: followUpDate ? new Date(followUpDate).toISOString() : undefined,
        },
      }).unwrap();
      setActivitySummary('');
      setActivityOutcome('');
      setFollowUpDate('');
    } catch (err) {
      setFeedbackErr(parseRtkError(err)?.message ?? 'Failed to log activity.');
    }
  };

  const handleArchive = async (reason: string) => {
    setFeedbackErr(null);
    try {
      await archiveLead({ leadId, body: { reason } }).unwrap();
      setArchiveDialogOpen(false);
      router.push('/app/crm/leads');
    } catch (err) {
      setFeedbackErr(parseRtkError(err)?.message ?? 'Unable to archive lead.');
    }
  };

  return (
    <StateBoundary
      isLoading={query.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      requestId={parsedErr?.requestId}
      onRetry={() => void query.refetch()}
      isEmpty={!lead}
      emptyTitle="Lead not found"
    >
      {lead ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs">
            <Link href="/app/crm/leads" className="inline-flex items-center gap-1 text-primary hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Leads</span>
            </Link>
          </div>

          <PageHeader
            title={lead.businessName}
            description={`Owner: ${lead.ownerName} • ${lead.phoneNormalized} • Niche: ${lead.niche}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={lead.stage} />
                {lead.convertedTenantId ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/app/clients/${lead.convertedTenantId}/onboarding`}>
                      <span>Open Client Onboarding</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : permSet.has('crm.leads.convert') ? (
                  <ConvertToClientDialog lead={lead} />
                ) : null}
                {permSet.has('crm.leads.archive') && !lead.convertedTenantId ? (
                  <Button variant="outline" size="sm" onClick={() => setArchiveDialogOpen(true)}>
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Archive</span>
                  </Button>
                ) : null}
              </div>
            }
          />

          {feedbackErr ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {feedbackErr}
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Pipeline Progression</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2">
              {(ALLOWED_LEAD_STAGE_TRANSITIONS[lead.stage] ?? []).map((nextStage) => (
                <Button
                  key={nextStage}
                  variant={nextStage === 'LOST' ? 'destructive' : nextStage === 'WON' ? 'default' : 'outline'}
                  size="sm"
                  disabled={isUpdating}
                  onClick={() => void handleStageAdvance(nextStage)}
                >
                  Move to {nextStage}
                </Button>
              ))}
              {ALLOWED_LEAD_STAGE_TRANSITIONS[lead.stage].length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Lead has reached terminal WON stage. Convert it into an isolated client organization.
                </p>
              ) : null}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Activity & Follow-Up Timeline</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <form onSubmit={handleLogActivity} className="space-y-3 rounded-md border border-border/60 bg-muted/20 p-3">
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="act-type">Type</Label>
                        <NativeSelect
                          id="act-type"
                          value={activityType}
                          onChange={(e) => setActivityType(e.target.value as LeadActivityType)}
                          className="w-full"
                        >
                          <option value="CALL">Call</option>
                          <option value="MEETING">Meeting</option>
                          <option value="DEMO">Product Demo</option>
                          <option value="FOLLOW_UP">Follow-Up</option>
                          <option value="NOTE">Internal Note</option>
                        </NativeSelect>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="act-outcome">Outcome</Label>
                        <Input
                          id="act-outcome"
                          value={activityOutcome}
                          onChange={(e) => setActivityOutcome(e.target.value)}
                          placeholder="e.g. Requested proposal"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="act-followup">Next Follow-Up</Label>
                        <Input
                          id="act-followup"
                          type="datetime-local"
                          value={followUpDate}
                          onChange={(e) => setFollowUpDate(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="act-summary">Summary</Label>
                      <Textarea
                        id="act-summary"
                        rows={2}
                        value={activitySummary}
                        onChange={(e) => setActivitySummary(e.target.value)}
                        placeholder="Notes from call or demo..."
                      />
                    </div>
                    <Button type="submit" size="sm" disabled={isLogging || activitySummary.trim().length < 3}>
                      {isLogging ? 'Logging...' : 'Log Activity'}
                    </Button>
                  </form>

                  <div className="divide-y divide-border/50">
                    {lead.activities.length === 0 ? (
                      <p className="py-4 text-center text-xs text-muted-foreground">No activities logged yet.</p>
                    ) : (
                      lead.activities.map((act) => (
                        <div key={act.id} className="space-y-1 py-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{act.activityType}</span>
                            <span className="text-[11px] text-muted-foreground">
                              {act.actorName ?? 'Staff'} • {formatDhakaDateTime(act.createdAt)}
                            </span>
                          </div>
                          <p className="text-muted-foreground">{act.summary}</p>
                          {act.nextFollowUpAt ? (
                            <p className="inline-flex items-center gap-1 text-[11px] text-primary">
                              <CalendarClock className="h-3 w-3" aria-hidden="true" />
                              <span>Follow-up due: {formatDhakaDateTime(act.nextFollowUpAt)}</span>
                            </p>
                          ) : null}
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Prospect Metadata</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  <div>
                    <p className="text-muted-foreground">Email</p>
                    <p className="font-medium">{lead.email ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Social Handle</p>
                    <p className="font-mono text-[11px]">{lead.socialHandle ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Est. Monthly Orders</p>
                    <p className="font-medium tabular-nums">{lead.estimatedMonthlyOrders ?? '—'}</p>
                  </div>
                  {lead.lostReason ? (
                    <div className="rounded border border-rose-200 bg-rose-50/60 p-2 text-rose-800">
                      <p className="font-semibold">Lost Reason</p>
                      <p>{lead.lostReason}</p>
                    </div>
                  ) : null}
                  {permSet.has('crm.leads.assign') ? (
                    <div className="space-y-1 pt-2">
                      <Label htmlFor="lead-assignee-select">Assigned Sales Representative</Label>
                      <NativeSelect
                        id="lead-assignee-select"
                        disabled={isAssigning}
                        value={lead.assignedSalesUserId ?? ''}
                        onChange={(e) => void handleAssign(e.target.value)}
                        className="w-full"
                      >
                        <option value="">Select staff...</option>
                        {staffQuery.data?.data.map((s) => (
                          <option key={s.userId} value={s.userId}>
                            {s.fullName}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Proposals ({lead.proposals.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {lead.proposals.length === 0 ? (
                    <p className="text-muted-foreground">No proposals drafted yet.</p>
                  ) : (
                    lead.proposals.map((p) => (
                      <div key={p.id} className="flex items-center justify-between rounded border border-border/50 px-2.5 py-2">
                        <div>
                          <p className="font-medium">v{p.version} • {p.planName ?? 'Custom'}</p>
                          <p className="text-[11px] tabular-nums text-muted-foreground">
                            {formatMoney(p.proposedMonthlyFeeMinor, locale)} / mo
                          </p>
                        </div>
                        <StatusBadge status={p.status} />
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Contracts ({lead.contracts.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {lead.contracts.length === 0 ? (
                    <p className="text-muted-foreground">No contracts recorded.</p>
                  ) : (
                    lead.contracts.map((c) => (
                      <div key={c.id} className="flex items-center justify-between rounded border border-border/50 px-2.5 py-2">
                        <div>
                          <p className="font-mono text-[11px] font-medium">{c.contractNumber}</p>
                          <p className="text-[11px] text-muted-foreground">{c.signerName ?? 'Pending'}</p>
                        </div>
                        <StatusBadge status={c.status} />
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </div>

          <ConfirmDialog
            open={lossDialogOpen}
            onOpenChange={setLossDialogOpen}
            title="Mark Lead as LOST"
            description="Provide a mandatory reason so acquisition analytics capture why this prospect was lost."
            confirmLabel="Mark Lost"
            variant="destructive"
            requireReason
            reasonMinLength={3}
            reasonLabel="Lost Reason"
            isSubmitting={isUpdating}
            onConfirm={handleConfirmLost}
          />

          <ConfirmDialog
            open={archiveDialogOpen}
            onOpenChange={setArchiveDialogOpen}
            title="Archive Prospect Lead"
            description="Soft-deleting removes this disqualified prospect from active CRM views."
            confirmLabel="Archive Lead"
            variant="destructive"
            requireReason
            reasonMinLength={3}
            isSubmitting={isArchiving}
            onConfirm={handleArchive}
          />
        </div>
      ) : null}
    </StateBoundary>
  );
}
