'use client';

import { useState, type FormEvent } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import type {
  QaChecklistCriterionDto,
  QaReviewTarget,
  QaTemplateDto,
} from '@operix/contracts';
import {
  Badge,
  Button,
  Checkbox,
  FormField,
  Input,
  Label,
  PaginationBar,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusBadge,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import {
  useCreateQaTemplateMutation,
  useGetQaTemplatesQuery,
  usePublishChecklistVersionMutation,
  useQualityTenantContext,
} from '../api/quality.api';

export interface ChecklistBuilderFormProps {
  existingTemplate?: QaTemplateDto | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmitNewTemplate: (payload: {
    name: string;
    reviewTarget: QaReviewTarget;
    passThreshold: number;
    criteria: QaChecklistCriterionDto[];
  }) => Promise<void>;
  onSubmitNewVersion: (payload: {
    templateId: string;
    passThreshold: number;
    criteria: QaChecklistCriterionDto[];
  }) => Promise<void>;
  onCancel: () => void;
}

const DEFAULT_CRITERIA: QaChecklistCriterionDto[] = [
  { key: 'greeting_tone', label: 'Warm greeting & polite tone', maxScore: 25, criticalFail: false },
  { key: 'policy_accuracy', label: 'Delivery charge & policy clarity', maxScore: 35, criticalFail: true },
  { key: 'resolution_complete', label: 'Complete & verified next steps', maxScore: 40, criticalFail: false },
];

export function ChecklistBuilderForm({
  existingTemplate,
  isSubmitting,
  errorMessage,
  onSubmitNewTemplate,
  onSubmitNewVersion,
  onCancel,
}: ChecklistBuilderFormProps) {
  const initialCriteria = existingTemplate?.latestChecklist?.criteria ?? DEFAULT_CRITERIA;
  const [name, setName] = useState(existingTemplate?.name ?? '');
  const [reviewTarget, setReviewTarget] = useState<QaReviewTarget>(
    existingTemplate?.reviewTarget ?? 'CONVERSATION',
  );
  const [passThreshold, setPassThreshold] = useState(
    String(existingTemplate?.latestChecklist?.passThreshold ?? 80),
  );
  const [criteria, setCriteria] = useState<QaChecklistCriterionDto[]>(
    initialCriteria.map((c) => ({ ...c })),
  );

  const totalWeight = criteria.reduce((sum, item) => sum + (Number(item.maxScore) || 0), 0);
  const validSum = totalWeight === 100 && criteria.length > 0;

  function updateCriterion(index: number, patch: Partial<QaChecklistCriterionDto>) {
    setCriteria((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  }

  function addCriterion() {
    const idx = criteria.length + 1;
    setCriteria((prev) => [
      ...prev,
      { key: `criterion_${idx}`, label: '', maxScore: 10, criticalFail: false },
    ]);
  }

  function removeCriterion(index: number) {
    setCriteria((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!validSum) return;
    const normalizedCriteria = criteria.map((c) => ({
      ...c,
      key: c.key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'),
      label: c.label.trim(),
      maxScore: Number(c.maxScore),
    }));
    const thresholdNum = Math.min(100, Math.max(1, Number(passThreshold) || 80));

    if (existingTemplate) {
      await onSubmitNewVersion({
        templateId: existingTemplate.id,
        passThreshold: thresholdNum,
        criteria: normalizedCriteria,
      });
    } else {
      await onSubmitNewTemplate({
        name: name.trim(),
        reviewTarget,
        passThreshold: thresholdNum,
        criteria: normalizedCriteria,
      });
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {errorMessage ? (
        <div className="rounded-xl bg-rose-50/80 px-3 py-2 text-xs text-destructive">
          {errorMessage}
        </div>
      ) : null}

      {!existingTemplate ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Template Name" htmlFor="checklist-template-name">
            <Input
              id="checklist-template-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Courier Exception & Tone Audit"
              required
            />
          </FormField>
          <FormField label="Review Target" htmlFor="checklist-review-target">
            <SelectField
              id="checklist-review-target"
              aria-label="Review Target"
              value={reviewTarget}
              onValueChange={(v) => setReviewTarget(v as QaReviewTarget)}
              options={[
                { value: 'CONVERSATION', label: 'CONVERSATION' },
                { value: 'ORDER', label: 'ORDER' },
                { value: 'COD_CALL', label: 'COD_CALL' },
              ]}
            />
          </FormField>
        </div>
      ) : (
        <div className="flex items-center justify-between rounded-xl bg-muted/45 px-3 py-2 text-xs">
          <span>
            Publishing revision from{' '}
            <strong className="font-semibold">
              v{existingTemplate.latestChecklist?.version ?? 1}
            </strong>{' '}
            creates an immutable{' '}
            <strong className="font-semibold">
              v{(existingTemplate.latestChecklist?.version ?? 0) + 1}
            </strong>
          </span>
          <Badge tone="info">{existingTemplate.reviewTarget}</Badge>
        </div>
      )}

      <FormField label="Pass Threshold (out of 100)">
        <Input
          type="number"
          min={1}
          max={100}
          value={passThreshold}
          onChange={(e) => setPassThreshold(e.target.value)}
          required
        />
      </FormField>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium">
            Checklist Criteria (Must total exactly 100 pts)
          </span>
          <span
            className={`text-xs font-semibold ${validSum ? 'text-emerald-700' : 'text-amber-700'}`}
          >
            Total: {totalWeight} / 100 pts
          </span>
        </div>

        <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
          {criteria.map((c, idx) => (
            <div
              key={`${c.key}-${idx}`}
              className="grid grid-cols-12 items-center gap-2 rounded-xl bg-muted/45 p-2"
            >
              <Input
                className="col-span-3 text-xs"
                value={c.key}
                placeholder="key"
                onChange={(e) => updateCriterion(idx, { key: e.target.value })}
                required
              />
              <Input
                className="col-span-5 text-xs"
                value={c.label}
                placeholder="Criterion label"
                onChange={(e) => updateCriterion(idx, { label: e.target.value })}
                required
              />
              <Input
                className="col-span-2 text-xs"
                type="number"
                min={1}
                max={100}
                value={String(c.maxScore)}
                onChange={(e) => updateCriterion(idx, { maxScore: Number(e.target.value) })}
                required
              />
              <div className="col-span-2 flex items-center justify-end gap-1">
                <Label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-normal text-muted-foreground">
                  <Checkbox
                    checked={c.criticalFail}
                    onCheckedChange={(checked) => updateCriterion(idx, { criticalFail: checked === true })}
                  />
                  <span>Crit</span>
                </Label>
                {criteria.length > 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => removeCriterion(idx)}
                    aria-label="Remove criterion"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <Button type="button" size="sm" variant="outline" onClick={addCriterion}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          Add Criterion
        </Button>
      </div>

      <SheetFooter className="border-t-0 px-0 pb-0">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting || !validSum || (!existingTemplate && name.trim().length < 2)}>
          {isSubmitting
            ? 'Publishing...'
            : existingTemplate
              ? `Publish v${(existingTemplate.latestChecklist?.version ?? 0) + 1}`
              : 'Create & Publish v1'}
        </Button>
      </SheetFooter>
    </form>
  );
}

export function ChecklistBuilderModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { tenantId } = useQualityTenantContext();
  const { page, setPage, search, debouncedSearch, setSearch } = useTableQueryState({
    initialSortBy: 'createdAt',
    initialSortOrder: 'desc',
  });
  const { data: templatesRes } = useGetQaTemplatesQuery(
    {
      tenantId,
      page,
      limit: 15,
      search: debouncedSearch.trim() || undefined,
    },
    { skip: !open || !tenantId },
  );
  const templatesPagination = templatesRes?.meta?.pagination;
  const [createTemplate, { isLoading: isCreating }] = useCreateQaTemplateMutation();
  const [publishVersion, { isLoading: isPublishing }] = usePublishChecklistVersionMutation();

  const [selectedTemplate, setSelectedTemplate] = useState<QaTemplateDto | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const templates = templatesRes?.data ?? [];

  return (
    <Sheet open={open} onOpenChange={(isOpen) => (!isOpen ? onClose() : undefined)}>
      <SheetContent side="right" className="max-w-2xl">
        <SheetHeader>
          <SheetTitle>QA Templates & Immutable Checklist Versions</SheetTitle>
          <SheetDescription>
            Published checklist versions are locked cleanly; edits generate version + 1 without altering past audits.
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          {successMsg ? (
            <div className="rounded-xl bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
              {successMsg}
            </div>
          ) : null}

          {showForm ? (
            <ChecklistBuilderForm
              existingTemplate={selectedTemplate}
              isSubmitting={isCreating || isPublishing}
              errorMessage={errorMsg}
              onSubmitNewTemplate={async (payload) => {
                setErrorMsg(null);
                try {
                  const res = await createTemplate({
                    ...payload,
                    tenantId,
                    publishImmediately: true,
                    globalScope: false,
                  }).unwrap();
                  setSuccessMsg(`Created & published ${res.data.name} (v1).`);
                  setShowForm(false);
                  setSelectedTemplate(null);
                } catch (err) {
                  setErrorMsg(parseRtkError(err)?.message ?? 'Request failed');
                }
              }}
              onSubmitNewVersion={async (payload) => {
                setErrorMsg(null);
                try {
                  const res = await publishVersion({
                    templateId: payload.templateId,
                    tenantId,
                    body: {
                      criteria: payload.criteria,
                      passThreshold: payload.passThreshold,
                      publish: true,
                    },
                  }).unwrap();
                  setSuccessMsg(`Published checklist v${res.data.version}.`);
                  setShowForm(false);
                  setSelectedTemplate(null);
                } catch (err) {
                  setErrorMsg(parseRtkError(err)?.message ?? 'Request failed');
                }
              }}
              onCancel={() => {
                setShowForm(false);
                setSelectedTemplate(null);
                setErrorMsg(null);
              }}
            />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {templatesPagination && templatesPagination.type === 'offset'
                      ? templatesPagination.total
                      : templates.length}{' '}
                    template(s) configured
                  </span>
                  <Input
                    aria-label="Search QA templates"
                    placeholder="Search templates..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-8 w-44 text-xs"
                  />
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    setSelectedTemplate(null);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                    setShowForm(true);
                  }}
                >
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  New QA Template
                </Button>
              </div>

              <div className="space-y-2">
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/35 bg-card p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{tpl.name}</span>
                        <StatusBadge status={tpl.reviewTarget} />
                        <Badge tone="neutral">
                          <Lock className="mr-1 h-3 w-3" />
                          v{tpl.latestChecklist?.version ?? 1} (Pass {tpl.latestChecklist?.passThreshold ?? 80})
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {(tpl.latestChecklist?.criteria ?? [])
                          .map((c) => `${c.label} (${c.maxScore})`)
                          .join(' · ')}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedTemplate(tpl);
                        setErrorMsg(null);
                        setSuccessMsg(null);
                        setShowForm(true);
                      }}
                    >
                      New Version
                    </Button>
                  </div>
                ))}
              </div>
              {templatesPagination && templatesPagination.type === 'offset' ? (
                <PaginationBar
                  standalone
                  page={templatesPagination.page}
                  totalPages={templatesPagination.totalPages}
                  total={templatesPagination.total}
                  onPageChange={setPage}
                />
              ) : null}
            </div>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
