'use client';

import type { InternalNoteDto, MessageDto } from '@operix/contracts';
import { FileText, Lock, MessageSquare, ShoppingBag } from 'lucide-react';
import { Badge, Button, Skeleton, cn } from '@operix/ui';
import { DeliveryStatusIndicator } from './DeliveryStatusIndicator';

interface MessageTimelinePaneProps {
  messages: MessageDto[];
  notes: InternalNoteDto[];
  canViewNotes: boolean;
  isLoading: boolean;
  hasMoreOlder: boolean;
  isLoadingOlder: boolean;
  onLoadOlder: () => void;
  onRetryMessage: (messageId: string) => void;
  isRetryingMessage: boolean;
}

type TimelineItem =
  | { kind: 'MESSAGE'; sortAt: number; id: string; message: MessageDto }
  | { kind: 'NOTE'; sortAt: number; id: string; note: InternalNoteDto };

function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-BD', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function MessageTimelinePane({
  messages,
  notes,
  canViewNotes,
  isLoading,
  hasMoreOlder,
  isLoadingOlder,
  onLoadOlder,
  onRetryMessage,
  isRetryingMessage,
}: MessageTimelinePaneProps) {
  const combined: TimelineItem[] = [
    ...messages.map((m) => ({
      kind: 'MESSAGE' as const,
      sortAt: Date.parse(m.createdAt),
      id: m.id,
      message: m,
    })),
    ...(canViewNotes
      ? notes.map((n) => ({
          kind: 'NOTE' as const,
          sortAt: Date.parse(n.createdAt),
          id: n.id,
          note: n,
        }))
      : []),
  ].sort((a, b) => a.sortAt - b.sortAt || a.id.localeCompare(b.id));

  if (isLoading) {
    return (
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <Skeleton className="h-14 w-2/3 rounded-xl" />
        <Skeleton className="ml-auto h-14 w-2/3 rounded-xl" />
        <Skeleton className="h-16 w-1/2 rounded-xl" />
      </div>
    );
  }

  if (combined.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <MessageSquare className="h-6 w-6 text-muted-foreground/60" aria-hidden="true" />
        <p>No messages in this conversation yet.</p>
      </div>
    );
  }

  return (
    <div
      tabIndex={0}
      aria-label="Conversation messages timeline"
      className="flex-1 space-y-3 overflow-y-auto p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
    >
      {hasMoreOlder ? (
        <div className="flex justify-center pb-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isLoadingOlder}
            onClick={onLoadOlder}
          >
            {isLoadingOlder ? 'Loading...' : 'Load earlier messages'}
          </Button>
        </div>
      ) : null}

      {combined.map((item) => {
        if (item.kind === 'NOTE') {
          return (
            <div
              key={`note-${item.id}`}
              className="mx-auto max-w-2xl rounded-xl border border-amber-300/80 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950"
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Internal Staff Note · {item.note.authorName}</span>
                </span>
                <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                  Private
                </Badge>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{item.note.body}</p>
              <p className="mt-1 text-right text-[10px] text-amber-900">
                {formatTimestamp(item.note.createdAt)}
              </p>
            </div>
          );
        }

        const msg = item.message;
        const isOutbound = msg.direction === 'OUTBOUND';

        if (msg.messageType === 'ORDER_SUMMARY') {
          return (
            <div
              key={`msg-${msg.id}`}
              className="mx-auto max-w-md rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950"
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-emerald-800">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <ShoppingBag className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                  <span>Order Summary Card</span>
                </span>
                <span>{formatTimestamp(msg.createdAt)}</span>
              </div>
              {msg.body ? <p className="font-medium leading-relaxed">{msg.body}</p> : null}
            </div>
          );
        }

        return (
          <div
            key={`msg-${msg.id}`}
            className={cn('flex flex-col', isOutbound ? 'items-end' : 'items-start')}
          >
            <div
              className={cn(
                'max-w-[82%] rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed',
                isOutbound
                  ? 'border-primary/25 bg-primary/10 text-foreground'
                  : 'border-border/60 bg-muted/40 text-foreground',
              )}
            >
              <div className="mb-1 flex items-center justify-between gap-3 text-[10px] text-muted-foreground">
                <span className="font-medium">
                  {isOutbound ? (msg.sentByUserName ?? 'Operix Agent') : 'Customer'}
                </span>
                <span>{formatTimestamp(msg.createdAt)}</span>
              </div>

              {msg.body ? <p className="whitespace-pre-wrap">{msg.body}</p> : null}

              {msg.attachments.length > 0 ? (
                <div className="mt-2 space-y-1.5">
                  {msg.attachments.map((att) =>
                    att.mimeType.startsWith('image/') ? (
                      <a
                        key={att.id}
                        href={att.signedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-lg border border-border/60 bg-card"
                      >
                        <img
                          src={att.signedUrl}
                          alt={att.fileName}
                          className="max-h-48 w-auto object-contain"
                        />
                      </a>
                    ) : (
                      <a
                        key={att.id}
                        href={att.signedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-card px-2 py-1 text-[11px] font-medium text-primary hover:underline"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{att.fileName}</span>
                      </a>
                    ),
                  )}
                </div>
              ) : null}

              {isOutbound ? (
                <div className="mt-1.5 flex justify-end">
                  <DeliveryStatusIndicator
                    status={msg.deliveryStatus}
                    errorMessage={msg.providerErrorMessage}
                    isRetrying={isRetryingMessage}
                    onRetry={() => onRetryMessage(msg.id)}
                  />
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
