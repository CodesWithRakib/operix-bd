'use client';

import type { AdvisoryRiskFlagDto } from '@operix/contracts';
import { AlertCircle, ShieldCheck } from 'lucide-react';
import { Badge } from '@operix/ui';

/**
 * Displays neutral, factual advisory delivery notes (never defamatory labels).
 */
export function AdvisoryRiskBanner({ flags }: { flags: readonly AdvisoryRiskFlagDto[] }) {
  if (flags.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3 py-2 text-xs text-emerald-800">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
        <span>Standard verification profile: no prior delivery advisories on record.</span>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-200/80 bg-amber-50/50 p-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-amber-950">
        <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <span>Advisory Verification Notes ({flags.length})</span>
      </div>
      <div className="space-y-1.5">
        {flags.map((flag, idx) => (
          <div
            key={`${flag.code}-${idx}`}
            className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-200/60 bg-card/80 px-2.5 py-1.5"
          >
            <div>
              <p className="font-medium text-foreground">{flag.label}</p>
              <p className="text-[11px] text-muted-foreground">{flag.evidence}</p>
            </div>
            <Badge tone={flag.severity === 'ATTENTION' ? 'warning' : 'info'}>{flag.code}</Badge>
          </div>
        ))}
      </div>
    </div>
  );
}
