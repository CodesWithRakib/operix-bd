'use client';

import { useState } from 'react';
import { ALLOWED_UPLOAD_MIME_TYPES, MAX_UPLOAD_BYTES } from '@operix/config';
import type {
  TicketAttachmentInputDto,
  TicketDetailDto,
  TicketMessageDto,
  TicketSlaSnapshotDto,
} from '@operix/contracts';
import { Clock, Lock, Paperclip, PauseCircle, Star, X } from 'lucide-react';
import { Badge, Button, Label, Textarea, cn } from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { usePresignTicketAttachmentMutation } from '../api/support.api';

export function formatMinutesCompact(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 60) return `${minutes}m`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function TicketSlaBadge({
  state,
  remainingMinutes,
}: {
  state: TicketSlaSnapshotDto['state'];
  remainingMinutes: number | null;
}) {
  if (state === 'NONE') {
    return <Badge tone="neutral">No SLA Policy</Badge>;
  }
  const styleMap: Record<Exclude<TicketSlaSnapshotDto['state'], 'NONE'>, string> = {
    RUNNING: 'border-sky-200 bg-sky-50 text-sky-800',
    PAUSED: 'border-amber-200 bg-amber-50 text-amber-800',
    WARNING: 'border-orange-200 bg-orange-50 text-orange-800',
    BREACHED: 'border-rose-200 bg-rose-50 text-rose-800',
    MET: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  };

  const label =
    state === 'PAUSED'
      ? `SLA Paused · ${formatMinutesCompact(remainingMinutes)} left`
      : state === 'MET'
        ? 'SLA Met'
        : state === 'BREACHED'
          ? 'SLA Breached'
          : `${state} · ${formatMinutesCompact(remainingMinutes)} left`;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums',
        styleMap[state],
      )}
    >
      {state === 'PAUSED' ? (
        <PauseCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}

export function TicketMessageList({ messages }: { messages: TicketMessageDto[] }) {
  if (messages.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        No conversation messages recorded on this ticket yet.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {messages.map((msg) => (
        <div
          key={msg.id}
          className={cn(
            'rounded-xl border p-3.5 text-xs',
            msg.isInternalNote
              ? 'border-amber-300 bg-amber-50/80 text-amber-950'
              : msg.senderIsStaff
                ? 'border-border/60 bg-muted/35 text-foreground'
                : 'border-primary/20 bg-primary/5 text-foreground',
          )}
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold">
                {msg.senderName ?? (msg.senderIsStaff ? 'Operix Support Staff' : 'Client Member')}
              </span>
              {msg.isInternalNote ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                  Internal Note (Hidden from Client)
                </span>
              ) : (
                <Badge tone={msg.senderIsStaff ? 'info' : 'neutral'}>
                  {msg.senderIsStaff ? 'Support Staff' : 'Seller Portal'}
                </Badge>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground">
              {formatDhakaDateTime(msg.createdAt)}
            </span>
          </div>

          <p className="whitespace-pre-wrap leading-relaxed">{msg.body}</p>

          {msg.attachments.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {msg.attachments.map((att) => (
                <a
                  key={att.storageObjectKey}
                  href={att.signedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                >
                  <Paperclip className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                  <span>{att.fileName}</span>
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function useTicketAttachmentUploader(tenantId?: string) {
  const [attachments, setAttachments] = useState<TicketAttachmentInputDto[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [presign] = usePresignTicketAttachmentMutation();

  const uploadFile = async (file: File) => {
    setUploadError(null);
    if (attachments.length >= 5) {
      setUploadError('Maximum 5 attachments allowed per message.');
      return;
    }
    if (!ALLOWED_UPLOAD_MIME_TYPES.includes(file.type as never)) {
      setUploadError(`Unsupported file type: ${file.type || 'unknown'}`);
      return;
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      setUploadError('Attachment exceeds the allowed file size limit.');
      return;
    }

    setIsUploading(true);
    try {
      const signed = await presign({
        tenantId,
        body: {
          fileName: file.name,
          mimeType: file.type as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number],
          sizeBytes: file.size,
        },
      }).unwrap();

      const putRes = await fetch(signed.data.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`Upload failed (${putRes.status})`);
      }

      setAttachments((prev) => [
        ...prev,
        {
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          storageObjectKey: signed.data.objectKey,
        },
      ]);
    } catch (err) {
      const parsed = parseRtkError(err);
      setUploadError(parsed?.message ?? (err instanceof Error ? err.message : 'Upload failed.'));
    } finally {
      setIsUploading(false);
    }
  };

  const removeAttachment = (storageObjectKey: string) => {
    setAttachments((prev) => prev.filter((a) => a.storageObjectKey !== storageObjectKey));
  };

  const resetAttachments = () => {
    setAttachments([]);
    setUploadError(null);
  };

  return {
    attachments,
    uploadError,
    isUploading,
    uploadFile,
    removeAttachment,
    resetAttachments,
  };
}

export function CsatRatingWidget({
  ticket,
  onSubmit,
  isSubmitting,
  canSubmit,
}: {
  ticket: TicketDetailDto;
  onSubmit: (score: number, comment?: string) => Promise<void>;
  isSubmitting: boolean;
  canSubmit: boolean;
}) {
  const [score, setScore] = useState<number>(ticket.csatScore ?? 0);
  const [comment, setComment] = useState(ticket.csatComment ?? '');
  const [error, setError] = useState<string | null>(null);

  if (ticket.csatScore !== null) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">Customer Satisfaction Submitted</p>
          <div className="flex items-center gap-1" aria-label={`Rated ${ticket.csatScore} out of 5`}>
            {[1, 2, 3, 4, 5].map((value) => (
              <Star
                key={value}
                className={cn(
                  'h-4 w-4',
                  value <= (ticket.csatScore ?? 0)
                    ? 'fill-amber-400 text-amber-500'
                    : 'text-emerald-300',
                )}
                aria-hidden="true"
              />
            ))}
            <span className="ml-1 font-mono font-semibold">{ticket.csatScore}/5</span>
          </div>
        </div>
        {ticket.csatComment ? (
          <p className="mt-1.5 text-emerald-900">&ldquo;{ticket.csatComment}&rdquo;</p>
        ) : null}
      </div>
    );
  }

  if (!canSubmit || (ticket.status !== 'RESOLVED' && ticket.status !== 'CLOSED')) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (score < 1 || score > 5) {
      setError('Please select a rating between 1 and 5.');
      return;
    }
    try {
      await onSubmit(score, comment.trim() || undefined);
    } catch (err) {
      const parsed = parseRtkError(err);
      setError(parsed?.message ?? 'Failed to submit rating.');
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-3 rounded-xl border border-border/60 bg-card p-4 text-xs"
    >
      <div>
        <p className="text-sm font-semibold text-foreground">Rate This Support Resolution</p>
        <p className="text-[11px] text-muted-foreground">
          How satisfied were you with how our operations team handled {ticket.ticketNumber}? (Once-only)
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setScore(value)}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors',
              score === value
                ? 'border-amber-400 bg-amber-50 text-amber-900'
                : 'border-border/60 bg-card text-muted-foreground hover:bg-muted',
            )}
          >
            <Star
              className={cn(
                'h-3.5 w-3.5',
                value <= score ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground',
              )}
              aria-hidden="true"
            />
            <span>{value}</span>
          </button>
        ))}
      </div>

      <div className="space-y-1">
        <Label htmlFor="csat-comment" className="text-[11px]">
          Optional Feedback
        </Label>
        <Textarea
          id="csat-comment"
          rows={2}
          placeholder="Tell us what went well or what we should improve..."
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </div>

      {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}

      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={isSubmitting || score < 1}>
          {isSubmitting ? 'Submitting...' : 'Submit CSAT Rating'}
        </Button>
      </div>
    </form>
  );
}

export function AttachmentChips({
  attachments,
  onRemove,
}: {
  attachments: TicketAttachmentInputDto[];
  onRemove: (storageObjectKey: string) => void;
}) {
  if (attachments.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((att) => (
        <span
          key={att.storageObjectKey}
          className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-[11px]"
        >
          <Paperclip className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
          <span>{att.fileName}</span>
          <button
            type="button"
            onClick={() => onRemove(att.storageObjectKey)}
            className="text-muted-foreground hover:text-foreground cursor-pointer"
            aria-label={`Remove ${att.fileName}`}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ))}
    </div>
  );
}
