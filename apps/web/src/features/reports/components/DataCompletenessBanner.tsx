'use client';

import Link from 'next/link';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { ReportDataCompletenessDto } from '@operix/contracts';
import { Button } from '@operix/ui';

export interface DataCompletenessBannerProps {
  dataCompleteness: ReportDataCompletenessDto;
  courierHref?: string;
}

export function DataCompletenessBanner({
  dataCompleteness,
  courierHref = '/app/operations/courier',
}: DataCompletenessBannerProps) {
  if (dataCompleteness.isComplete) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
          All courier provider sync states are current and verified
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-amber-50/80 px-4 py-3 text-xs text-amber-900"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="space-y-0.5">
          <div className="font-semibold">Incomplete Provider Data Indicator</div>
          <ul className="list-disc pl-4 text-amber-800">
            {dataCompleteness.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      </div>
      <Button
        asChild
        size="sm"
        variant="outline"
        className="h-7 shrink-0 border-amber-400/60 bg-white text-[11px] text-amber-900 hover:bg-amber-100/70"
      >
        <Link href={courierHref}>Reconcile Shipments →</Link>
      </Button>
    </div>
  );
}
