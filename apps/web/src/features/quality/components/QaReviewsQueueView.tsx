'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ClipboardCheck, Layers, Plus, Sparkles } from 'lucide-react';
import type {
  PermissionKey,
  QaReviewTarget,
  QaSampleCandidateDto,
  QaSeverity,
  QaTemplateDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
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
  useGetQaReviewsQuery,
  useGetQaSampleCandidatesQuery,
  useGetQaTemplatesQuery,
  useQualityTenantContext,
  useSubmitQaReviewMutation,
} from '../api/quality.api';
import { ChecklistBuilderModal } from './ChecklistBuilderDrawer';

function SubmitReviewModal({
  open,
  tenantId,
  candidate,
  templates,
  onClose,
  onCreated,
}: {
  open: boolean;
  tenantId: string;
  candidate: QaSampleCandidateDto | null;
  templates: QaTemplateDto[];
  onClose: () => void;
  onCreated: (message: string) => void;
}) {
  const [submitReview, { isLoading }] = useSubmitQaReviewMutation();

  const matchingTemplates = templates.filter(
    (t) =>
      t.latestChecklist?.isPublished &&
      (!candidate || t.reviewTarget === candidate.targetType),
  );
  const initialTemplate = matchingTemplates[0] ?? templates[0] ?? null;

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    initialTemplate?.id ?? '',
  );
  const activeTemplate =
    matchingTemplates.find((t) => t.id === selectedTemplateId) ?? initialTemplate;
  const activeChecklist = activeTemplate?.latestChecklist ?? null;

  const [targetIdInput, setTargetIdInput] = useState(candidate?.targetId ?? '');
  const [scores, setScores] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const c of activeChecklist?.criteria ?? []) {
      map[c.key] = c.maxScore;
    }
    return map;
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [severity, setSeverity] = useState<QaSeverity>('LOW');
  const [feedback, setFeedback] = useState('');
  const [createReworkTask, setCreateReworkTask] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const criteria = activeChecklist?.criteria ?? [];
  const totalPreview = criteria.reduce(
    (sum, c) => sum + (scores[c.key] ?? c.maxScore),
    0,
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeChecklist || !activeTemplate) return;
    setErrMsg(null);
    try {
      const targetType: QaReviewTarget = candidate?.targetType ?? activeTemplate.reviewTarget;
      const targetId = (candidate?.targetId ?? targetIdInput).trim();
      const res = await submitReview({
        tenantId,
        checklistId: activeChecklist.id,
        targetType,
        targetId,
        severity,
        feedback: feedback.trim() || null,
        createReworkTask,
        items: criteria.map((c) => ({
          criterionKey: c.key,
          score: Number(scores[c.key] ?? c.maxScore),
          evidenceNote: notes[c.key]?.trim() || null,
        })),
      }).unwrap();
      onCreated(
        `Submitted QA review (${res.data.review.totalScore}/100 · ${res.data.review.passed ? 'PASSED' : 'COACHING TASK CREATED'}).`,
      );
      onClose();
    } catch (err) {
      setErrMsg(parseRtkError(err)?.message ?? 'Request failed');
    }
  }

  return (
    <Dialog open={open} onOpenChange={(isOpen) => (!isOpen ? onClose() : undefined)}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Score QA Review Against Published Checklist</DialogTitle>
          <DialogDescription>
            Source records remain strictly read-only. Scores below pass threshold automatically create a coaching rework task.
          </DialogDescription>
        </DialogHeader>

        {activeChecklist ? (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            {errMsg ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {errMsg}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Checklist Template">
                <NativeSelect
                  value={activeTemplate?.id ?? ''}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                >
                  {matchingTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (v{t.latestChecklist?.version ?? 1})
                    </option>
                  ))}
                </NativeSelect>
              </FormField>

              <FormField label="Severity">
                <NativeSelect
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as QaSeverity)}
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </NativeSelect>
              </FormField>
            </div>

            {candidate ? (
              <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                Target: <strong>{candidate.title}</strong> ({candidate.targetType})
              </div>
            ) : (
              <FormField label="Target Entity UUID">
                <Input
                  value={targetIdInput}
                  onChange={(e) => setTargetIdInput(e.target.value)}
                  placeholder="UUID of Conversation, Order, or COD Task"
                  required
                />
              </FormField>
            )}

            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {criteria.map((c) => (
                <div
                  key={c.key}
                  className="space-y-1.5 rounded-lg border border-border/60 bg-card p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">{c.label}</span>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        className="h-7 w-16 text-right text-xs"
                        min={0}
                        max={c.maxScore}
                        value={String(scores[c.key] ?? c.maxScore)}
                        onChange={(e) =>
                          setScores((prev) => ({ ...prev, [c.key]: Number(e.target.value) }))
                        }
                      />
                      <span className="text-xs text-muted-foreground">/ {c.maxScore}</span>
                    </div>
                  </div>
                  <Input
                    className="h-7 text-xs"
                    placeholder="Evidence note (optional)..."
                    value={notes[c.key] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [c.key]: e.target.value }))}
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
              <span>
                Calculated Total: <strong>{totalPreview} / 100</strong> (Pass ≥{' '}
                {activeChecklist.passThreshold})
              </span>
              <StatusBadge
                status={
                  totalPreview >= activeChecklist.passThreshold && severity !== 'CRITICAL'
                    ? 'PASSED'
                    : 'FAILED'
                }
              />
            </div>

            <FormField label="Coaching Feedback">
              <Textarea
                rows={2}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Actionable coaching notes for agent review acknowledgment..."
              />
            </FormField>

            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={createReworkTask}
                onChange={(e) => setCreateReworkTask(e.target.checked)}
              />
              Force rework task creation even if score meets pass threshold
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={isLoading}>
                {isLoading ? 'Submitting...' : 'Submit QA Review'}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">
            Publish at least one QA checklist template before submitting a review.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function QaReviewsQueueView() {
  const { me, meLoading, tenantId } = useQualityTenantContext();
  const perms = new Set<PermissionKey>(me?.permissions.map((p) => p.key) ?? []);
  const canManageTemplates = perms.has('qa.templates.manage');
  const canCreateReview = perms.has('qa.reviews.create');

  const [targetFilter, setTargetFilter] = useState('');
  const [passFilter, setPassFilter] = useState('');
  const [unackOnly, setUnackOnly] = useState(false);

  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [reviewModalCandidate, setReviewModalCandidate] =
    useState<QaSampleCandidateDto | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const reviewsQuery = useGetQaReviewsQuery(
    {
      tenantId,
      targetType: (targetFilter || undefined) as QaReviewTarget | undefined,
      passed: passFilter === 'true' ? true : passFilter === 'false' ? false : undefined,
      unacknowledgedOnly: unackOnly || undefined,
      limit: 50,
    },
    { skip: !tenantId },
  );
  const samplesQuery = useGetQaSampleCandidatesQuery(
    {
      tenantId,
      targetType: (targetFilter || undefined) as QaReviewTarget | undefined,
      limit: 20,
    },
    { skip: !tenantId || !canCreateReview },
  );
  const templatesQuery = useGetQaTemplatesQuery(
    { tenantId, activeOnly: true, limit: 50 },
    { skip: !tenantId || (!canCreateReview && !canManageTemplates) },
  );

  const reviews = reviewsQuery.data?.data ?? [];
  const samples = samplesQuery.data?.data ?? [];
  const templates = templatesQuery.data?.data ?? [];

  const errInfo = reviewsQuery.error ? parseRtkError(reviewsQuery.error) : null;
  const isForbidden = errInfo?.status === 403 || errInfo?.code === 'PERMISSION_DENIED';

  return (
    <div className="space-y-4">
      <PageHeader
        title="QA Reviews & Sampling Queue"
        description="Inspect read-only conversation, order, and COD call evidence against immutable published checklists."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManageTemplates ? (
              <Button variant="outline" size="sm" onClick={() => setTemplatesModalOpen(true)}>
                <Layers className="mr-1.5 h-3.5 w-3.5" />
                Manage Checklists
              </Button>
            ) : null}
            {canCreateReview ? (
              <Button
                size="sm"
                onClick={() => {
                  setReviewModalCandidate(null);
                  setManualModalOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                New QA Review
              </Button>
            ) : null}
          </div>
        }
      />

      {banner ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
          {banner}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          aria-label="Filter QA target"
          value={targetFilter}
          onChange={(e) => setTargetFilter(e.target.value)}
        >
          <option value="">All Targets</option>
          <option value="CONVERSATION">CONVERSATION</option>
          <option value="ORDER">ORDER</option>
          <option value="COD_CALL">COD_CALL</option>
        </NativeSelect>

        <NativeSelect
          aria-label="Filter QA pass/fail"
          value={passFilter}
          onChange={(e) => setPassFilter(e.target.value)}
        >
          <option value="">All Outcomes</option>
          <option value="true">PASSED</option>
          <option value="false">FAILED</option>
        </NativeSelect>

        <label className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-2.5 py-1.5 text-xs">
          <input
            type="checkbox"
            checked={unackOnly}
            onChange={(e) => setUnackOnly(e.target.checked)}
          />
          Pending Acknowledgment
        </label>
      </div>

      <Tabs defaultValue="reviews">
        <TabsList>
          <TabsTrigger value="reviews">QA Reviews ({reviews.length})</TabsTrigger>
          {canCreateReview ? (
            <TabsTrigger value="sampling">Sampling Queue ({samples.length})</TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="reviews" className="pt-3">
          <StateBoundary
            isLoading={meLoading || reviewsQuery.isLoading}
            isForbidden={isForbidden}
            errorMessage={!isForbidden ? (errInfo?.message ?? null) : null}
            requestId={errInfo?.requestId}
            onRetry={() => void reviewsQuery.refetch()}
            isEmpty={reviews.length === 0}
            emptyTitle="No QA reviews recorded"
            emptyDescription="Start scoring sampled conversations, orders, or COD calls from the Sampling Queue."
          >
            <Card className="border-border/60 shadow-none">
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border/60 bg-muted/30 text-[11px] uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Review & Checklist</th>
                        <th className="px-4 py-2.5 font-medium">Reviewed Agent</th>
                        <th className="px-4 py-2.5 font-medium">Score</th>
                        <th className="px-4 py-2.5 font-medium">Severity & Rework</th>
                        <th className="px-4 py-2.5 font-medium">Ack</th>
                        <th className="px-4 py-2.5 text-right font-medium">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {reviews.map((rev) => (
                        <tr key={rev.id} className="hover:bg-muted/20">
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-foreground">{rev.templateName}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {rev.targetType} · v{rev.checklistVersion} ·{' '}
                              {new Date(rev.createdAt).toLocaleDateString()}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            {rev.reviewedUserName ?? 'Specialist'}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-foreground">
                                {rev.totalScore}/100
                              </span>
                              <StatusBadge status={rev.passed ? 'PASSED' : 'FAILED'} />
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <StatusBadge status={rev.severity} />
                              {rev.reworkTaskStatus ? (
                                <Badge tone="warning">Task: {rev.reworkTaskStatus}</Badge>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge
                              status={rev.acknowledgedAt ? 'ACKNOWLEDGED' : 'PENDING'}
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <Link
                              href={`/app/quality/reviews/${rev.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-border/70 px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              Open Split View
                            </Link>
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

        {canCreateReview ? (
          <TabsContent value="sampling" className="pt-3">
            <StateBoundary
              isLoading={samplesQuery.isLoading}
              isEmpty={samples.length === 0}
              emptyTitle="No unreviewed sampling candidates"
              emptyDescription="All recent conversations, orders, and COD calls already have QA reviews."
            >
              <div className="grid gap-3 md:grid-cols-2">
                {samples.map((cand) => (
                  <Card key={`${cand.targetType}:${cand.targetId}`} className="border-border/60 shadow-none">
                    <CardContent className="flex items-center justify-between gap-3 p-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={cand.targetType} />
                          <span className="text-sm font-medium text-foreground">
                            {cand.title}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Agent: {cand.reviewedUserName ?? 'Assigned'} · {cand.priorityReason}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setReviewModalCandidate(cand);
                          setManualModalOpen(true);
                        }}
                      >
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        Score
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </StateBoundary>
          </TabsContent>
        ) : null}
      </Tabs>

      <ChecklistBuilderModal
        open={templatesModalOpen}
        onClose={() => setTemplatesModalOpen(false)}
      />

      {manualModalOpen ? (
        <SubmitReviewModal
          open={manualModalOpen}
          tenantId={tenantId}
          candidate={reviewModalCandidate}
          templates={templates}
          onClose={() => {
            setManualModalOpen(false);
            setReviewModalCandidate(null);
          }}
          onCreated={(msg) => setBanner(msg)}
        />
      ) : null}
    </div>
  );
}
