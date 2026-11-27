'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Lock, Rocket } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  PageHeader,
  Progress,
  StateBoundary,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import {
  useCompleteOnboardingMutation,
  useGetClientDetailQuery,
  useUpdateOnboardingItemMutation,
} from '../api/clients.api';

export function OnboardingChecklistView({ tenantId }: { tenantId: string }) {
  const query = useGetClientDetailQuery(tenantId);
  const [updateItem, { isLoading: isUpdatingItem }] = useUpdateOnboardingItemMutation();
  const [completeOnboarding, { isLoading: isActivating }] = useCompleteOnboardingMutation();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const detail = query.data?.data;
  const checklist = detail?.onboarding;
  const parsedErr = parseRtkError(query.error);

  const totalItems = checklist?.items.length ?? 0;
  const completedCount = checklist?.completedCount ?? 0;
  const progressPct = totalItems > 0 ? Math.round((completedCount / totalItems) * 100) : 0;

  const handleToggleItem = async (itemKey: string, nextCompleted: boolean) => {
    setErrorMsg(null);
    try {
      await updateItem({
        tenantId,
        itemKey,
        body: { isCompleted: nextCompleted },
      }).unwrap();
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Unable to update onboarding item.');
    }
  };

  const handleActivate = async () => {
    setErrorMsg(null);
    try {
      await completeOnboarding({ tenantId }).unwrap();
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Activation blocked due to incomplete mandatory prerequisites.');
    }
  };

  return (
    <StateBoundary
      isLoading={query.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      requestId={parsedErr?.requestId}
      onRetry={() => void query.refetch()}
      isEmpty={!detail || !checklist}
      emptyTitle="Onboarding checklist not initialized"
    >
      {detail && checklist ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs">
            <Link
              href={`/app/clients/${tenantId}`}
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to {detail.tenant.name}</span>
            </Link>
          </div>

          <PageHeader
            title={`Go-Live Onboarding — ${detail.tenant.name}`}
            description="All mandatory readiness checks and client service agreement acceptance are enforced prior to activation."
            actions={
              <div className="flex items-center gap-2">
                <StatusBadge status={detail.tenant.status} />
                <StatusBadge status={checklist.status} />
                <Button
                  size="sm"
                  disabled={!checklist.canActivate || detail.tenant.status === 'ACTIVE' || isActivating}
                  onClick={() => void handleActivate()}
                >
                  <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {detail.tenant.status === 'ACTIVE'
                      ? 'Service Active'
                      : isActivating
                        ? 'Activating...'
                        : 'Complete & Activate Service'}
                  </span>
                </Button>
              </div>
            }
          />

          {errorMsg ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          ) : null}

          <Card>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">
                  Progress: {completedCount} of {totalItems} steps complete
                </span>
                <span className="font-mono text-muted-foreground">{progressPct}%</span>
              </div>
              <Progress aria-label={`Onboarding completion ${progressPct}%`} value={progressPct} />
              {!checklist.canActivate ? (
                <p className="inline-flex items-center gap-1.5 text-[11px] text-amber-800">
                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    {checklist.requiredRemainingCount} required item(s) remaining
                    {!checklist.agreementAccepted ? ' • Service Agreement not yet accepted by client' : ''}
                  </span>
                </p>
              ) : (
                <p className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700">
                  <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>All mandatory prerequisites verified; ready to activate service.</span>
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Readiness Checklist</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border/50 p-0">
              {checklist.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id={`onb-${item.itemKey}`}
                      checked={item.isCompleted}
                      disabled={isUpdatingItem}
                      onCheckedChange={(checked) =>
                        void handleToggleItem(item.itemKey, Boolean(checked))
                      }
                      className="mt-0.5"
                    />
                    <div>
                      <label htmlFor={`onb-${item.itemKey}`} className="font-medium text-foreground cursor-pointer">
                        {item.title}
                      </label>
                      <p className="font-mono text-[10px] text-muted-foreground">{item.itemKey}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={item.isRequired ? 'warning' : 'neutral'}>
                      {item.isRequired ? 'Required' : 'Optional'}
                    </Badge>
                    <StatusBadge
                      status={item.isCompleted ? 'ACTIVE' : 'PENDING'}
                      label={item.isCompleted ? 'Done' : 'Open'}
                    />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </StateBoundary>
  );
}
