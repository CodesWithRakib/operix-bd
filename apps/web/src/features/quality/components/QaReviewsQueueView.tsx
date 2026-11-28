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
  Checkbox,
  DataTable,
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
  StateBoundary,
  StatusBadge,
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
    <Sheet open={open} onOpenChange={(isOpen) => (!isOpen ? onClose() : undefined)}>
      <SheetContent side="right" className="max-w-xl">
        <SheetHeader>
          <SheetTitle>Score QA Review Against Published Checklist</SheetTitle>
          <SheetDescription>
            Source records remain strictly read-only. Scores below pass threshold automatically create a coaching rework task.
          </SheetDescription>
        </SheetHeader>

        {activeChecklist ? (
          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              {errMsg ? (
                <div className="rounded-xl bg-rose-50/80 px-3 py-2 text-xs text-destructive">
                  {errMsg}
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Checklist Template" htmlFor="qa-checklist-template">
                  <SelectField
                    id="qa-checklist-template"
                    aria-label="Checklist Template"
                    value={activeTemplate?.id ?? ''}
                    onValueChange={setSelectedTemplateId}
                    options={matchingTemplates.map((t) => ({
                      value: t.id,
                      label: `${t.name} (v${t.latestChecklist?.version ?? 1})`,
                    }))}
                  />
                </FormField>

                <FormField label="Severity" htmlFor="qa-review-severity">
                  <SelectField
                    id="qa-review-severity"
                    aria-label="Severity"
                    value={severity}
                    onValueChange={(v) => setSeverity(v as QaSeverity)}
                    options={[
                      { value: 'LOW', label: 'LOW' },
                      { value: 'MEDIUM', label: 'MEDIUM' },
                      { value: 'HIGH', label: 'HIGH' },
                      { value: 'CRITICAL', label: 'CRITICAL' },
                    ]}
                  />
                </FormField>
              </div>

              {candidate ? (
                <div className="rounded-xl bg-muted/45 px-3 py-2 text-xs">
                  Target: <strong>{candidate.title}</strong> ({candidate.targetType})
                </div>
              ) : (
                <FormField label="Target Entity UUID" htmlFor="qa-target-uuid">
                  <Input
                    id="qa-target-uuid"
                    value={targetIdInput}
                    onChange={(e) => setTargetIdInput(e.target.value)}
                    placeholder="UUID of Conversation, Order, or COD Task"
                    required
                  />
                </FormField>
              )}

              <div className="space-y-2">
                {criteria.map((c) => (
                  <div
                    key={c.key}
                    className="space-y-1.5 rounded-xl bg-muted/45 p-2.5"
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

              <div className="flex items-center justify-between rounded-xl bg-muted/45 px-3 py-2 text-xs">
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

              <FormField label="Coaching Feedback" htmlFor="qa-coaching-feedback">
                <Textarea
                  id="qa-coaching-feedback"
                  rows={2}
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="Actionable coaching notes for agent review acknowledgment..."
                />
              </FormField>

              <Label className="flex cursor-pointer items-center gap-2 text-xs font-normal text-foreground">
                <Checkbox
                  checked={createReworkTask}
                  onCheckedChange={(checked) => setCreateReworkTask(checked === true)}
                />
                <span>Force rework task creation even if score meets pass threshold</span>
              </Label>
            </SheetBody>

            <SheetFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={isLoading}>
                {isLoading ? 'Submitting...' : 'Submit QA Review'}
              </Button>
            </SheetFooter>
          </form>
        ) : (
          <SheetBody>
            <p className="text-xs text-muted-foreground">
              Publish at least one QA checklist template before submitting a review.
            </p>
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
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
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [reviewModalCandidate, setReviewModalCandidate] =
    useState<QaSampleCandidateDto | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const reviewsQuery = useGetQaReviewsQuery(
    {
      tenantId,
      page,
      limit: 25,
      targetType: (targetFilter || undefined) as QaReviewTarget | undefined,
      passed: passFilter === 'true' ? true : passFilter === 'false' ? false : undefined,
      unacknowledgedOnly: unackOnly || undefined,
      search: debouncedSearch.trim() || undefined,
      sortBy,
      sortOrder,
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
  const reviewsPagination = reviewsQuery.data?.meta?.pagination;
  const samples = samplesQuery.data?.data ?? [];
  const templates = templatesQuery.data?.data ?? [];
  type QaReviewRow = (typeof reviews)[number];
  const reviewColumns: DataTableColumn<QaReviewRow>[] = [
    {
      key: 'templateName',
      header: 'Review & Checklist',
      sortable: true,
      sortKey: 'createdAt',
      render: (rev) => (
        <div>
          <div className="font-medium text-foreground">{rev.templateName}</div>
          <div className="text-[11px] text-muted-foreground">
            {rev.targetType} · v{rev.checklistVersion} · {new Date(rev.createdAt).toLocaleDateString()}
          </div>
        </div>
      ),
    },
    {
      key: 'reviewedUser',
      header: 'Reviewed Agent',
      render: (rev) => rev.reviewedUserName ?? 'Specialist',
    },
    {
      key: 'totalScore',
      header: 'Score',
      sortable: true,
      sortKey: 'totalScore',
      render: (rev) => (
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-foreground">{rev.totalScore}/100</span>
          <StatusBadge status={rev.passed ? 'PASSED' : 'FAILED'} />
        </div>
      ),
    },
    {
      key: 'severity',
      header: 'Severity & Rework',
      sortable: true,
      sortKey: 'severity',
      render: (rev) => (
        <div className="flex items-center gap-1.5">
          <StatusBadge status={rev.severity} />
          {rev.reworkTaskStatus ? (
            <Badge tone="warning">Task: {rev.reworkTaskStatus}</Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: 'acknowledgedAt',
      header: 'Ack',
      sortable: true,
      sortKey: 'acknowledgedAt',
      render: (rev) => (
        <StatusBadge status={rev.acknowledgedAt ? 'ACKNOWLEDGED' : 'PENDING'} />
      ),
    },
    {
      key: 'inspect',
      header: 'Inspect',
      className: 'text-right',
      render: (rev) => (
        <Button size="sm" variant="outline" asChild>
          <Link href={`/app/quality/reviews/${rev.id}`}>
            <ClipboardCheck className="h-3.5 w-3.5" />
            Open Split View
          </Link>
        </Button>
      ),
    },
  ];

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
        <div className="rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
          {banner}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search QA reviews"
          placeholder="Search checklist, agent, notes..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-56 text-xs"
        />

        <SelectField
          aria-label="Filter QA target"
          size="sm"
          className="w-44"
          value={targetFilter}
          onValueChange={(v) => {
            setTargetFilter(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Targets' },
            { value: 'CONVERSATION', label: 'CONVERSATION' },
            { value: 'ORDER', label: 'ORDER' },
            { value: 'COD_CALL', label: 'COD_CALL' },
          ]}
        />

        <SelectField
          aria-label="Filter QA pass/fail"
          size="sm"
          className="w-40"
          value={passFilter}
          onValueChange={(v) => {
            setPassFilter(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Outcomes' },
            { value: 'true', label: 'PASSED' },
            { value: 'false', label: 'FAILED' },
          ]}
        />

        <Label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border/45 bg-card px-2.5 text-xs font-normal">
          <Checkbox
            checked={unackOnly}
            onCheckedChange={(checked) => {
              setUnackOnly(checked === true);
              setPage(1);
            }}
          />
          <span>Pending Acknowledgment</span>
        </Label>
      </div>

      <Tabs defaultValue="reviews">
        <TabsList>
          <TabsTrigger value="reviews">
            QA Reviews (
            {reviewsPagination && reviewsPagination.type === 'offset'
              ? reviewsPagination.total
              : reviews.length}
            )
          </TabsTrigger>
          {canCreateReview ? (
            <TabsTrigger value="sampling">Sampling Queue ({samples.length})</TabsTrigger>
          ) : null}
        </TabsList>

        <TabsContent value="reviews" className="pt-3">
          <DataTable
            columns={reviewColumns}
            data={reviews}
            getRowKey={(rev) => rev.id}
            sorting={sorting}
            pagination={
              reviewsPagination && reviewsPagination.type === 'offset'
                ? {
                    page: reviewsPagination.page,
                    totalPages: reviewsPagination.totalPages,
                    total: reviewsPagination.total,
                    onPageChange: setPage,
                  }
                : undefined
            }
            isLoading={meLoading || reviewsQuery.isLoading}
            isForbidden={isForbidden}
            errorMessage={!isForbidden ? (errInfo?.message ?? null) : null}
            requestId={errInfo?.requestId ?? null}
            onRetry={() => void reviewsQuery.refetch()}
            emptyTitle="No QA reviews recorded"
            emptyDescription="Start scoring sampled conversations, orders, or COD calls from the Sampling Queue."
          />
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
                  <Card key={`${cand.targetType}:${cand.targetId}`}>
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
