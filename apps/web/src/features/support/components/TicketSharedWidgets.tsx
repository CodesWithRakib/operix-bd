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
import { Badge, type BadgeTone, Button, Card, CardContent, Label, Textarea, cn } from '@operix/ui';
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
  const toneMap: Record<Exclude<TicketSlaSnapshotDto['state'], 'NONE'>, BadgeTone> = {
    RUNNING: 'info',
    PAUSED: 'warning',
    WARNING: 'warning',
    BREACHED: 'danger',
    MET: 'success',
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
    <Badge tone={toneMap[state]} className="text-[11px] tabular-nums">
      {state === 'PAUSED' ? (
        <PauseCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </Badge>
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
            'rounded-xl p-3.5 text-xs',
            msg.isInternalNote
              ? 'border border-amber-300/70 bg-amber-50/80 text-amber-950'
              : msg.senderIsStaff
                ? 'bg-muted/45 text-foreground'
                : 'bg-primary/5 text-foreground',
          )}
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold">
                {msg.senderName ?? (msg.senderIsStaff ? 'Operix Support Staff' : 'Client Member')}
              </span>
              {msg.isInternalNote ? (
                <Badge tone="warning" className="text-[10px] font-semibold">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>Internal Note (Hidden from Client)</span>
                </Badge>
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
                <Button
                  key={att.storageObjectKey}
                  asChild
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                >
                  <a href={att.signedUrl} target="_blank" rel="noreferrer">
                    <Paperclip className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                    <span>{att.fileName}</span>
                  </a>
                </Button>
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
      <div className="rounded-2xl bg-emerald-50/80 p-4 text-xs text-emerald-950">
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
    <Card>
      <CardContent className="p-4">
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 text-xs">
          <div>
            <p className="text-sm font-semibold text-foreground">Rate This Support Resolution</p>
            <p className="text-[11px] text-muted-foreground">
              How satisfied were you with how our operations team handled {ticket.ticketNumber}? (Once-only)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[1, 2, 3, 4, 5].map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={score === value ? 'secondary' : 'outline'}
                aria-pressed={score === value}
                onClick={() => setScore(value)}
                className={cn(
                  score === value
                    ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100/80'
                    : 'text-muted-foreground',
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
              </Button>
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
      </CardContent>
    </Card>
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
        <Badge
          key={att.storageObjectKey}
          tone="neutral"
          className="gap-1.5 py-1 pr-1.5 pl-2.5 text-[11px]"
        >
          <Paperclip className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
          <span>{att.fileName}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onRemove(att.storageObjectKey)}
            className="h-4 w-4 rounded-full p-0 text-muted-foreground hover:bg-muted-foreground/15 hover:text-foreground"
            aria-label={`Remove ${att.fileName}`}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </Button>
        </Badge>
      ))}
    </div>
  );
}
