'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { validateFutureCallbackTimestamp } from '@operix/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Textarea,
} from '@operix/ui';

function defaultLocalDatetime(): string {
  const future = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`;
}

export interface CallbackModalFormContentProps {
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: (payload: { callbackAtIso: string; notes: string }) => Promise<void>;
}

export function CallbackModalFormContent({
  isSubmitting,
  onCancel,
  onConfirm,
}: CallbackModalFormContentProps) {
  const [localDatetime, setLocalDatetime] = useState(defaultLocalDatetime);
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setLocalDatetime(defaultLocalDatetime());
    setNotes('');
    setErrorMsg(null);
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = new Date(localDatetime);
    if (Number.isNaN(parsed.getTime())) {
      setErrorMsg('Please choose a valid callback date and time.');
      return;
    }

    const iso = parsed.toISOString();
    try {
      validateFutureCallbackTimestamp(iso);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Callback timestamp must be strictly in the future.',
      );
      return;
    }

    await onConfirm({ callbackAtIso: iso, notes: notes.trim() });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <FormField
        label="Callback Date & Time (must be within 7 days)"
        htmlFor="callback-datetime-input"
        error={errorMsg}
      >
        <Input
          id="callback-datetime-input"
          type="datetime-local"
          required
          value={localDatetime}
          onChange={(e) => {
            setLocalDatetime(e.target.value);
            setErrorMsg(null);
          }}
        />
      </FormField>

      <FormField label="Callback Note" htmlFor="callback-note-input">
        <Textarea
          id="callback-note-input"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Customer asked to call back after 5 PM"
        />
      </FormField>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Scheduling...' : 'Schedule Callback'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CallbackDatetimeModal({
  open,
  onOpenChange,
  isSubmitting,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isSubmitting: boolean;
  onConfirm: (payload: { callbackAtIso: string; notes: string }) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Schedule COD Callback</DialogTitle>
          <DialogDescription>
            Choose a future time for the BullMQ callback reminder job.
          </DialogDescription>
        </DialogHeader>
        <CallbackModalFormContent
          isSubmitting={isSubmitting}
          onCancel={() => onOpenChange(false)}
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  );
}
