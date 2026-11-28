'use client';

import { useState } from 'react';
import { Download, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react';
import type { ReportExportFormat, ReportGroupBy, ReportKey } from '@operix/contracts';
import {
  Button,
  FormField,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import {
  useGetReportExportsQuery,
  useRequestReportExportMutation,
} from '../api/reports.api';

export interface ExportDrawerProps {
  open: boolean;
  onClose: () => void;
  tenantId: string;
  awaitingTenant: boolean;
  reportKey: ReportKey;
  dateFrom: string;
  dateTo: string;
  groupBy: ReportGroupBy;
  timezone: string;
}

export function ExportDrawer({
  open,
  onClose,
  tenantId,
  awaitingTenant,
  reportKey,
  dateFrom,
  dateTo,
  groupBy,
  timezone,
}: ExportDrawerProps) {
  const [format, setFormat] = useState<ReportExportFormat>('XLSX');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const exportsQuery = useGetReportExportsQuery(
    { tenantId: tenantId || undefined, limit: 20 },
    {
      skip: !open || awaitingTenant,
      pollingInterval: 2500,
    },
  );
  const [requestExport, { isLoading: isRequesting }] = useRequestReportExportMutation();

  const exportsList = exportsQuery.data?.data ?? [];

  async function handleTriggerExport() {
    setErrMsg(null);
    setFeedback(null);
    try {
      const res = await requestExport({
        tenantId: tenantId || undefined,
        reportKey,
        format,
        filters: {
          dateFrom,
          dateTo,
          groupBy,
          timezone,
        },
      }).unwrap();
      setFeedback(
        `Queued ${res.data.format} export (${res.data.id.slice(0, 8)}). Worker generation will turn it READY automatically.`,
      );
    } catch (err) {
      setErrMsg(parseRtkError(err)?.message ?? 'Failed queueing report export.');
    }
  }

  return (
    <Sheet open={open} onOpenChange={(isOpen) => (!isOpen ? onClose() : undefined)}>
      <SheetContent side="right" className="max-w-xl">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-primary" />
            Async Report Exports (CSV UTF-8 BOM / XLSX / PDF)
          </SheetTitle>
          <SheetDescription>
            Large reports stream asynchronously in BullMQ without locking the UI and expire cleanly after 24 hours.
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          <div className="grid gap-3 rounded-xl bg-muted/45 p-3.5 sm:grid-cols-2">
            <div className="text-xs sm:col-span-2">
              <span className="text-muted-foreground">Dataset & Window</span>
              <div className="mt-1 font-medium text-foreground">
                {reportKey.toUpperCase()} · {dateFrom} → {dateTo}
              </div>
              <div className="text-[11px] text-muted-foreground">TZ: {timezone}</div>
            </div>

            <FormField label="Export Format" htmlFor="export-file-format">
              <SelectField
                id="export-file-format"
                aria-label="Export file format"
                value={format}
                onValueChange={(v) => setFormat(v as ReportExportFormat)}
                options={[
                  { value: 'XLSX', label: 'XLSX (Excel Workbook)' },
                  { value: 'CSV', label: 'CSV (UTF-8 BOM Bangla Safe)' },
                  { value: 'PDF', label: 'PDF (Formatted Summary)' },
                ]}
              />
            </FormField>

            <div className="flex items-end sm:justify-end">
              <Button
                type="button"
                size="sm"
                className="w-full sm:w-auto"
                disabled={isRequesting}
                onClick={() => void handleTriggerExport()}
              >
                {isRequesting ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Queueing...
                  </>
                ) : (
                  <>
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                    Generate Export
                  </>
                )}
              </Button>
            </div>
          </div>

          {feedback ? (
            <div className="rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800">
              {feedback}
            </div>
          ) : null}
          {errMsg ? (
            <div className="rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-800">
              {errMsg}
            </div>
          ) : null}

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Recent Exports ({exportsList.length})</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void exportsQuery.refetch()}
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              Refresh
            </Button>
          </div>

          <div className="space-y-2">
            {exportsList.length === 0 ? (
              <p className="rounded-xl bg-muted/45 p-3.5 text-xs text-muted-foreground">
                No exports requested yet. Pick CSV, XLSX, or PDF above to trigger an async export.
              </p>
            ) : (
              exportsList.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/35 bg-card px-3.5 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {exp.reportKey.toUpperCase()}
                      </span>
                      <StatusBadge status={exp.format} />
                      <StatusBadge status={exp.status} />
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {exp.rowCount} row(s) · {new Date(exp.createdAt).toLocaleString()}
                      {exp.expiresAt ? ` · Expires ${new Date(exp.expiresAt).toLocaleDateString()}` : ''}
                    </div>
                  </div>

                  {exp.status === 'READY' && exp.downloadUrl ? (
                    <Button
                      asChild
                      size="sm"
                      variant="outline"
                      className="h-7 border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    >
                      <a href={exp.downloadUrl} target="_blank" rel="noreferrer">
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </a>
                    </Button>
                  ) : exp.status === 'FAILED' ? (
                    <span className="text-[11px] text-destructive">
                      {exp.errorMessage ?? 'Export failed'}
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">
                      {exp.status === 'EXPIRED' ? 'Expired' : 'Processing...'}
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
