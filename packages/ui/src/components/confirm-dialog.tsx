'use client';

import { useState, type ReactNode } from 'react';
import { Button } from './button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog';
import { Label, Textarea } from './form-controls';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  requireReason?: boolean;
  reasonMinLength?: number;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  isSubmitting?: boolean;
  extraContent?: ReactNode;
  onConfirm: (reason: string) => void | Promise<void>;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'default',
  requireReason = false,
  reasonMinLength = 5,
  reasonLabel = 'Reason (audited)',
  reasonPlaceholder = 'Enter operational reason...',
  isSubmitting = false,
  extraContent,
  onConfirm,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');

  const trimmedReason = reason.trim();
  const reasonInvalid = requireReason && trimmedReason.length < reasonMinLength;

  const handleConfirm = async () => {
    if (reasonInvalid || isSubmitting) {
      return;
    }
    await onConfirm(trimmedReason);
    setReason('');
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setReason('');
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>

        {extraContent}

        {requireReason ? (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-dialog-reason">{reasonLabel}</Label>
            <Textarea
              id="confirm-dialog-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              rows={3}
            />
            {trimmedReason.length > 0 && trimmedReason.length < reasonMinLength ? (
              <p className="text-[11px] text-rose-700">
                Please enter at least {reasonMinLength} characters.
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === 'destructive' ? 'destructive' : 'default'}
            size="sm"
            disabled={isSubmitting || reasonInvalid}
            onClick={() => void handleConfirm()}
          >
            {isSubmitting ? 'Processing...' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
