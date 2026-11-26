'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import type { QaReviewDetailDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import {
  useAcknowledgeQaReviewMutation,
  useGetQaReviewDetailQuery,
  useQualityTenantContext,
} from '../api/quality.api';

export interface QaSplitReviewPanelProps {
  detail: QaReviewDetailDto;
  currentUserId: string | null;
  isAcknowledging?: boolean;
  ackFeedback?: string | null;
  ackError?: string | null;
  onAcknowledge?: (comment: string) => Promise<void>;
}

export function QaSplitReviewPanel({
  detail,
  currentUserId,
  isAcknowledging = false,
  ackFeedback = null,
  ackError = null,
  onAcknowledge,
}: QaSplitReviewPanelProps) {
  const [comment, setComment] = useState('');
  const { review, checklist, items, sourceSnapshot } = detail;

  const canAcknowledge =
    Boolean(onAcknowledge) &&
    currentUserId === review.reviewedUserId &&
    !review.acknowledgedAt;

  async function handleAckSubmit(e: FormEvent) {
    e.preventDefault();
    if (!onAcknowledge) return;
    await onAcknowledge(comment.trim());
  }

  return (
    <div className="space-y-4">
      {ackFeedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
          {ackFeedback}
        </div>
      ) : null}
      {ackError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {ackError}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left Pane: Read-Only Immutable Source Snapshot */}
        <Card className="border-border/60 shadow-none">
          <CardHeader className="border-b border-border/50 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold">{sourceSnapshot.title}</CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">{sourceSnapshot.summary}</p>
              </div>
              <Badge tone="neutral">
                <Lock className="mr-1 h-3 w-3" />
                Read-Only Source ({sourceSnapshot.targetType})
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 p-4">
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/50 bg-muted/20 p-2.5 text-xs">
              <div>
                <span className="text-muted-foreground">Status:</span>{' '}
                <strong className="font-medium">{sourceSnapshot.status}</strong>
              </div>
              {Object.entries(sourceSnapshot.metadata).map(([k, v]) => (
                <div key={k} className="truncate">
                  <span className="text-muted-foreground">{k}:</span>{' '}
                  <strong className="font-medium">{String(v ?? '—')}</strong>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Immutable Evidence Log ({sourceSnapshot.timeline.length})
              </div>
              {sourceSnapshot.timeline.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No timeline entries captured on source entity.
                </p>
              ) : (
                <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {sourceSnapshot.timeline.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-border/60 bg-background p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>
                          <strong className="text-foreground">{entry.actor}</strong> · {entry.role}
                        </span>
                        <span>{new Date(entry.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-foreground">{entry.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Right Pane: Pinned Checklist Scorecard, Coaching Task & Employee Ack */}
        <Card className="border-border/60 shadow-none">
          <CardHeader className="border-b border-border/50 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold">
                  {review.templateName} (Checklist v{checklist.version})
                </CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Reviewed: {review.reviewedUserName ?? 'Agent'} · Reviewer:{' '}
                  {review.reviewerUserName ?? 'QA'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold text-foreground">
                  {review.totalScore}/100
                </span>
                <StatusBadge status={review.passed ? 'PASSED' : 'FAILED'} />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 p-4">
            <div className="space-y-2">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-border/60 bg-background p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {item.label ?? item.criterionKey}
                    </span>
                    <Badge tone={item.score >= item.maxScore ? 'success' : 'warning'}>
                      {item.score} / {item.maxScore}
                    </Badge>
                  </div>
                  {item.evidenceNote ? (
                    <p className="mt-1 text-muted-foreground">{item.evidenceNote}</p>
                  ) : null}
                </div>
              ))}
            </div>

            {review.feedback ? (
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
                <div className="font-semibold text-foreground">QA Feedback Summary</div>
                <p className="mt-1 text-muted-foreground">{review.feedback}</p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 p-3 text-xs">
              <div className="flex items-center gap-2">
                <StatusBadge status={review.severity} />
                {review.reworkTaskId ? (
                  <Link
                    href="/app/workforce/tasks"
                    className="font-medium text-primary underline-offset-2 hover:underline"
                  >
                    Coaching Task ({review.reworkTaskStatus ?? 'OPEN'})
                  </Link>
                ) : (
                  <span className="text-muted-foreground">No coaching rework required</span>
                )}
              </div>

              {review.acknowledgedAt ? (
                <Badge tone="success">
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                  Acknowledged {new Date(review.acknowledgedAt).toLocaleDateString()}
                </Badge>
              ) : (
                <Badge tone="warning">Awaiting Employee Acknowledgment</Badge>
              )}
            </div>

            {canAcknowledge ? (
              <form
                onSubmit={(e) => void handleAckSubmit(e)}
                className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  Acknowledge Coaching Findings
                </div>
                <FormField label="Agent Acknowledgment Note (Optional)">
                  <Textarea
                    rows={2}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Confirm you reviewed the checklist findings and coaching notes..."
                  />
                </FormField>
                <Button type="submit" size="sm" disabled={isAcknowledging}>
                  {isAcknowledging ? 'Recording Acknowledgment...' : 'Acknowledge Review'}
                </Button>
              </form>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function QaSplitReviewView({ reviewId }: { reviewId: string }) {
  const { me, meLoading, tenantId } = useQualityTenantContext();
  const detailQuery = useGetQaReviewDetailQuery(
    { reviewId, tenantId },
    { skip: !tenantId },
  );
  const [acknowledge, { isLoading: isAcking }] = useAcknowledgeQaReviewMutation();

  const [ackFeedback, setAckFeedback] = useState<string | null>(null);
  const [ackError, setAckError] = useState<string | null>(null);

  const errInfo = detailQuery.error ? parseRtkError(detailQuery.error) : null;
  const isForbidden = errInfo?.status === 403 || errInfo?.code === 'PERMISSION_DENIED';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Split-Screen QA Audit Review"
        description="Immutable source snapshot alongside pinned checklist version scoring."
        actions={
          <Link
            href="/app/quality/reviews"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to QA Queue
          </Link>
        }
      />

      <StateBoundary
        isLoading={meLoading || detailQuery.isLoading}
        isForbidden={isForbidden}
        errorMessage={!isForbidden ? (errInfo?.message ?? null) : null}
        requestId={errInfo?.requestId}
        onRetry={() => void detailQuery.refetch()}
        isEmpty={!detailQuery.data?.data}
        emptyTitle="QA review unavailable"
      >
        {detailQuery.data?.data ? (
          <QaSplitReviewPanel
            detail={detailQuery.data.data}
            currentUserId={me?.user.id ?? null}
            isAcknowledging={isAcking}
            ackFeedback={ackFeedback}
            ackError={ackError}
            onAcknowledge={async (comment) => {
              setAckError(null);
              try {
                await acknowledge({
                  reviewId,
                  tenantId,
                  body: { comment: comment || null },
                }).unwrap();
                setAckFeedback('QA review acknowledged and recorded in audit trail.');
              } catch (err) {
                setAckError(parseRtkError(err)?.message ?? 'Request failed');
              }
            }}
          />
        ) : null}
      </StateBoundary>
    </div>
  );
}
