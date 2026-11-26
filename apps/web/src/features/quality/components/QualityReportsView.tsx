'use client';

import { BarChart3, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetQaSlaReportQuery, useQualityTenantContext } from '../api/quality.api';

export function QualityReportsView() {
  const { meLoading, tenantId } = useQualityTenantContext();
  const reportQuery = useGetQaSlaReportQuery({ tenantId }, { skip: !tenantId });
  const report = reportQuery.data?.data ?? null;
  const errInfo = reportQuery.error ? parseRtkError(reportQuery.error) : null;
  const isForbidden = errInfo?.status === 403 || errInfo?.code === 'PERMISSION_DENIED';

  return (
    <div className="space-y-4">
      <PageHeader
        title="QA Score & SLA Compliance Reports"
        description="Real-time quality score trends, top checklist deductions, coaching acknowledgments, and SLA adherence."
      />

      <StateBoundary
        isLoading={meLoading || reportQuery.isLoading}
        isForbidden={isForbidden}
        errorMessage={!isForbidden ? (errInfo?.message ?? null) : null}
        requestId={errInfo?.requestId}
        onRetry={() => void reportQuery.refetch()}
        isEmpty={!report}
        emptyTitle="No QA & SLA analytics available"
      >
        {report ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="border-border/60 shadow-none">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Average QA Score</span>
                    <BarChart3 className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-foreground">
                    {report.qaSummary.averageScore} / 100
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {report.qaSummary.totalReviews} review(s) · {report.qaSummary.passRatePercent}% pass rate
                  </div>
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-none">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Pending Acknowledgments</span>
                    <CheckCircle2 className="h-4 w-4 text-amber-600" />
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-foreground">
                    {report.qaSummary.pendingAcknowledgments}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Coaching reviews awaiting agent sign-off
                  </div>
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-none">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>SLA Compliance</span>
                    <Clock className="h-4 w-4 text-emerald-600" />
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-foreground">
                    {report.slaSummary.complianceRatePercent}%
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {report.slaSummary.metCount} met · {report.slaSummary.totalTracked} total ({report.timezone})
                  </div>
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-none">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>SLA Warnings & Breaches</span>
                    <ShieldAlert className="h-4 w-4 text-rose-600" />
                  </div>
                  <div className="mt-1.5 text-2xl font-bold text-foreground">
                    {report.slaSummary.warningCount} / {report.slaSummary.breachedCount}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {report.slaSummary.overriddenCount} audited override(s)
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="border-border/60 shadow-none">
                <CardHeader className="border-b border-border/50 pb-3">
                  <CardTitle className="text-sm font-semibold">Top Deduction Categories</CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  {report.topDeductions.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No deductions recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {report.topDeductions.map((d) => (
                        <div
                          key={d.criterionKey}
                          className="flex items-center justify-between rounded-lg border border-border/60 p-2.5 text-xs"
                        >
                          <span className="font-mono text-foreground">{d.criterionKey}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-muted-foreground">
                              {d.occurrences} occurrence(s)
                            </span>
                            <Badge tone="danger">-{d.totalDeductedPoints} pts</Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border/60 shadow-none">
                <CardHeader className="border-b border-border/50 pb-3">
                  <CardTitle className="text-sm font-semibold">Agent Coaching & QA Trends</CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  {report.agentTrends.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No agent reviews scored yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {report.agentTrends.map((ag) => (
                        <div
                          key={ag.userId}
                          className="flex items-center justify-between rounded-lg border border-border/60 p-2.5 text-xs"
                        >
                          <div>
                            <div className="font-medium text-foreground">{ag.userName}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {ag.reviewCount} review(s) · {ag.acknowledgedCount} acknowledged ·{' '}
                              {ag.reworkCount} rework task(s)
                            </div>
                          </div>
                          <Badge tone={ag.averageScore >= 80 ? 'success' : 'warning'}>
                            Avg {ag.averageScore}/100
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        ) : null}
      </StateBoundary>
    </div>
  );
}
