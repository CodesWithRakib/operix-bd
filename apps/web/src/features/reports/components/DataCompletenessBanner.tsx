'use client';

import Link from 'next/link';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { ReportDataCompletenessDto } from '@operix/contracts';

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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/50 px-3 py-2 text-xs text-emerald-800">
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
      className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-300/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900"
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
      <Link
        href={courierHref}
        className="shrink-0 rounded-md border border-amber-400/60 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100/70"
      >
        Reconcile Shipments →
      </Link>
    </div>
  );
}
