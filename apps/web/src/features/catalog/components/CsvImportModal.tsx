'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { CsvImportMode, CsvRowErrorDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  NativeSelect,
  Textarea,
} from '@operix/ui';

export interface CsvImportFeedback {
  importedCount: number;
  failedCount: number;
  errorReportUrl: string | null;
  errors: CsvRowErrorDto[];
}

interface CsvImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  sampleTemplate: string;
  isSubmitting: boolean;
  onSubmitCsv: (payload: { csvContent: string; mode: CsvImportMode }) => Promise<CsvImportFeedback>;
}

export function CsvImportFeedbackPanel({ result }: { result: CsvImportFeedback }) {
  return (
    <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="success">Imported: {result.importedCount}</Badge>
          <Badge tone={result.failedCount > 0 ? 'danger' : 'neutral'}>
            Failed: {result.failedCount}
          </Badge>
        </div>
        {result.errorReportUrl ? (
          <a
            href={result.errorReportUrl}
            download="import-errors.csv"
            className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-card px-2.5 py-1 text-xs font-medium text-primary hover:bg-muted"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download Error CSV</span>
          </a>
        ) : null}
      </div>

      {result.errors.length > 0 ? (
        <div className="max-h-36 overflow-y-auto rounded-md border border-border/50 bg-card">
          <table className="w-full text-left text-[11px]">
            <thead className="border-b border-border/50 bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-2 py-1">Row</th>
                <th className="px-2 py-1">Identifier</th>
                <th className="px-2 py-1">Field</th>
                <th className="px-2 py-1">Error</th>
              </tr>
            </thead>
            <tbody>
              {result.errors.map((err, idx) => (
                <tr key={`${err.rowNumber}-${idx}`} className="border-b border-border/40">
                  <td className="px-2 py-1 font-mono">{err.rowNumber}</td>
                  <td className="px-2 py-1 font-mono">{err.identifier}</td>
                  <td className="px-2 py-1">{err.field}</td>
                  <td className="px-2 py-1 text-destructive">{err.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function CsvImportModal({
  open,
  onOpenChange,
  title,
  description,
  sampleTemplate,
  isSubmitting,
  onSubmitCsv,
}: CsvImportModalProps) {
  const [csvContent, setCsvContent] = useState(sampleTemplate);
  const [mode, setMode] = useState<CsvImportMode>('ATOMIC_ALL_OR_NOTHING');
  const [result, setResult] = useState<CsvImportFeedback | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvContent(text);
    setResult(null);
    setSubmitError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    try {
      const res = await onSubmitCsv({ csvContent, mode });
      setResult(res);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'CSV import failed.');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{title}</span>
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Upload CSV File (<= 5 MB)" htmlFor="csv-file-input">
              <input
                id="csv-file-input"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleFileSelect(e)}
                className="block w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs text-foreground"
              />
            </FormField>

            <FormField label="Validation Mode" htmlFor="csv-mode">
              <NativeSelect
                id="csv-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as CsvImportMode)}
              >
                <option value="ATOMIC_ALL_OR_NOTHING">Atomic (All or Nothing)</option>
                <option value="SKIP_INVALID_ROWS">Commit Valid & Skip Errors</option>
              </NativeSelect>
            </FormField>
          </div>

          <FormField label="CSV Preview / Paste Content" htmlFor="csv-textarea">
            <Textarea
              id="csv-textarea"
              rows={6}
              value={csvContent}
              onChange={(e) => setCsvContent(e.target.value)}
              className="font-mono text-xs"
            />
          </FormField>

          {submitError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {submitError}
            </div>
          ) : null}

          {result ? <CsvImportFeedbackPanel result={result} /> : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" disabled={isSubmitting || !csvContent.trim()}>
              {isSubmitting ? 'Processing CSV...' : 'Run Import'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
