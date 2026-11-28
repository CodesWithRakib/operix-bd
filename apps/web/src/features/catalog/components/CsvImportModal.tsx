'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { CsvImportMode, CsvRowErrorDto } from '@operix/contracts';
import {
  Badge,
  Button,
  FormField,
  Input,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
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
    <div className="space-y-2 rounded-xl border-0 bg-muted/45 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="success">Imported: {result.importedCount}</Badge>
          <Badge tone={result.failedCount > 0 ? 'danger' : 'neutral'}>
            Failed: {result.failedCount}
          </Badge>
        </div>
        {result.errorReportUrl ? (
          <Button variant="outline" size="sm" asChild className="text-primary">
            <a href={result.errorReportUrl} download="import-errors.csv">
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download Error CSV</span>
            </a>
          </Button>
        ) : null}
      </div>

      {result.errors.length > 0 ? (
        <div className="max-h-36 overflow-y-auto rounded-xl border border-border/35 bg-card">
          <Table className="text-[11px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-7 px-2.5">Row</TableHead>
                <TableHead className="h-7 px-2.5">Identifier</TableHead>
                <TableHead className="h-7 px-2.5">Field</TableHead>
                <TableHead className="h-7 px-2.5">Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.errors.map((err, idx) => (
                <TableRow key={`${err.rowNumber}-${idx}`}>
                  <TableCell className="px-2.5 py-1.5 font-mono text-[11px]">
                    {err.rowNumber}
                  </TableCell>
                  <TableCell className="px-2.5 py-1.5 font-mono text-[11px]">
                    {err.identifier}
                  </TableCell>
                  <TableCell className="px-2.5 py-1.5 text-[11px]">{err.field}</TableCell>
                  <TableCell className="px-2.5 py-1.5 text-[11px] text-destructive">
                    {err.message}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="max-w-2xl">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{title}</span>
          </SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
          <SheetBody className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="Upload CSV File (<= 5 MB)" htmlFor="csv-file-input">
                <Input
                  id="csv-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => void handleFileSelect(e)}
                  className="text-xs"
                />
              </FormField>

              <FormField label="Validation Mode" htmlFor="csv-mode">
                <SelectField
                  id="csv-mode"
                  value={mode}
                  onValueChange={(value) => setMode(value as CsvImportMode)}
                  options={[
                    { value: 'ATOMIC_ALL_OR_NOTHING', label: 'Atomic (All or Nothing)' },
                    { value: 'SKIP_INVALID_ROWS', label: 'Commit Valid & Skip Errors' },
                  ]}
                />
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
              <div className="rounded-xl border-0 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-800">
                {submitError}
              </div>
            ) : null}

            {result ? <CsvImportFeedbackPanel result={result} /> : null}
          </SheetBody>

          <SheetFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" disabled={isSubmitting || !csvContent.trim()}>
              {isSubmitting ? 'Processing CSV...' : 'Run Import'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
