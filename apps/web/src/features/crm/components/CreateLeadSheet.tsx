'use client';

import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { AlertTriangle, Plus } from 'lucide-react';
import {
  CreateLeadSchema,
  type CreateLeadDto,
  type DuplicateMatchDto,
} from '@operix/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  SelectField,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useCreateLeadMutation, useGetLeadSourcesQuery } from '../api/crm.api';

interface CreateLeadSheetProps {
  onCreated?: (leadId: string) => void;
}

export function CreateLeadSheet({ onCreated }: CreateLeadSheetProps) {
  const [open, setOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [duplicateMatches, setDuplicateMatches] = useState<DuplicateMatchDto[]>([]);
  const [pendingPayload, setPendingPayload] = useState<CreateLeadDto | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const sourcesQuery = useGetLeadSourcesQuery();
  const [createLead, { isLoading }] = useCreateLeadMutation();

  const form = useForm<CreateLeadDto>({
    resolver: zodResolver(CreateLeadSchema) as never,
    defaultValues: {
      businessName: '',
      ownerName: '',
      phone: '',
      email: '',
      niche: '',
      socialPageUrl: '',
      socialHandle: '',
      confirmDuplicate: false,
      notes: '',
    },
  });

  const handleCreate = async (values: CreateLeadDto) => {
    setSubmitError(null);
    try {
      const res = await createLead({ body: values, idempotencyKey }).unwrap();
      setOpen(false);
      setDuplicateMatches([]);
      setPendingPayload(null);
      form.reset();
      setIdempotencyKey(crypto.randomUUID());
      onCreated?.(res.data.id);
    } catch (err: unknown) {
      const parsed = parseRtkError(err);
      const rawErr = err as { data?: { error?: { details?: { duplicateMatches?: DuplicateMatchDto[] } } } };
      const matches = rawErr?.data?.error?.details?.duplicateMatches;

      if (parsed?.status === 409 && Array.isArray(matches) && matches.length > 0) {
        setPendingPayload(values);
        setDuplicateMatches(matches);
        setIdempotencyKey(crypto.randomUUID());
        return;
      }
      setSubmitError(parsed?.message ?? 'Failed to create prospect lead.');
    }
  };

  const handleConfirmDuplicate = async () => {
    if (!pendingPayload) return;
    await handleCreate({ ...pendingPayload, confirmDuplicate: true });
  };

  return (
    <>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button size="sm">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Lead</span>
          </Button>
        </SheetTrigger>

        <SheetContent side="right" className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Create Prospect Lead</SheetTitle>
            <SheetDescription>
              BD mobile numbers and social handles are checked automatically against existing leads.
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={form.handleSubmit(handleCreate)} className="flex flex-1 flex-col gap-3 px-4 py-2">
            {submitError ? (
              <div className="rounded-xl border-0 bg-rose-50/80 px-3 py-2 text-xs text-rose-700">
                {submitError}
              </div>
            ) : null}

            <div className="space-y-1">
              <Label htmlFor="lead-business-name">Business Name</Label>
              <Input id="lead-business-name" {...form.register('businessName')} placeholder="e.g. Padma Organic Mart" />
              {form.formState.errors.businessName ? (
                <p className="text-[11px] text-rose-700">{form.formState.errors.businessName.message}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <Label htmlFor="lead-owner-name">Owner / Contact Name</Label>
              <Input id="lead-owner-name" {...form.register('ownerName')} placeholder="e.g. Mahmudul Hasan" />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="lead-phone">BD Mobile (01XXXXXXXXX)</Label>
                <Input id="lead-phone" {...form.register('phone')} placeholder="01712345678" />
                {form.formState.errors.phone ? (
                  <p className="text-[11px] text-rose-700">{form.formState.errors.phone.message}</p>
                ) : null}
              </div>

              <div className="space-y-1">
                <Label htmlFor="lead-niche">Niche / Category</Label>
                <Input id="lead-niche" {...form.register('niche')} placeholder="Fashion, Electronics..." />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="lead-handle">Social Handle</Label>
                <Input id="lead-handle" {...form.register('socialHandle')} placeholder="@shopbrand" />
              </div>

              <div className="space-y-1">
                <Label htmlFor="lead-orders">Est. Monthly Orders</Label>
                <Input
                  id="lead-orders"
                  type="number"
                  min={0}
                  {...form.register('estimatedMonthlyOrders')}
                  placeholder="250"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="lead-email">Email (Optional)</Label>
                <Input id="lead-email" type="email" {...form.register('email')} placeholder="owner@shop.com" />
              </div>

              <div className="space-y-1">
                <Label htmlFor="lead-source">Lead Source</Label>
                <Controller
                  control={form.control}
                  name="leadSourceId"
                  render={({ field }) => (
                    <SelectField
                      id="lead-source"
                      value={field.value ?? ''}
                      onValueChange={(v) => field.onChange(v || undefined)}
                      placeholder="Select source..."
                      options={[
                        { value: '', label: 'Select source...' },
                        ...(sourcesQuery.data?.data ?? []).map((src) => ({
                          value: src.id,
                          label: src.name,
                        })),
                      ]}
                    />
                  )}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="lead-page-url">Facebook / Instagram URL</Label>
              <Input id="lead-page-url" {...form.register('socialPageUrl')} placeholder="https://facebook.com/..." />
            </div>

            <div className="space-y-1">
              <Label htmlFor="lead-notes">Qualification Notes</Label>
              <Textarea id="lead-notes" rows={3} {...form.register('notes')} placeholder="Order volume, courier usage, pain points..." />
            </div>

            <SheetFooter className="px-0 pb-2">
              <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isLoading}>
                {isLoading ? 'Saving...' : 'Create Lead'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <Dialog open={duplicateMatches.length > 0} onOpenChange={(o) => !o && setDuplicateMatches([])}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-800">
              <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
              Potential Duplicate Lead Detected
            </DialogTitle>
            <DialogDescription>
              The normalized phone number or social handle already matches an existing prospect. Review before confirming duplicate creation.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 rounded-xl border-0 bg-muted/45 p-3">
            {duplicateMatches.map((m) => (
              <div key={m.leadId} className="flex items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-medium text-foreground">{m.businessName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Owner: {m.ownerName} • Matched via {m.matchType}
                  </p>
                </div>
                <StatusBadge status={m.stage} />
              </div>
            ))}
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDuplicateMatches([])}>
              Cancel & Review
            </Button>
            <Button size="sm" disabled={isLoading} onClick={() => void handleConfirmDuplicate()}>
              Confirm & Create Anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
