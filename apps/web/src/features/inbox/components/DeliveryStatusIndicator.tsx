'use client';

import type { DeliveryStatus } from '@operix/contracts';
import { AlertCircle, AlertTriangle, Check, CheckCheck, Clock, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@operix/ui';

interface DeliveryStatusIndicatorProps {
  status: DeliveryStatus;
  errorMessage?: string | null;
  onRetry?: () => void;
  isRetrying?: boolean;
}

export function DeliveryStatusIndicator({
  status,
  errorMessage,
  onRetry,
  isRetrying = false,
}: DeliveryStatusIndicatorProps) {
  switch (status) {
    case 'QUEUED':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground" title="Queued for dispatch">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>Queued</span>
        </span>
      );
    case 'SENDING':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-sky-800" title="Dispatching to provider">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          <span>Sending</span>
        </span>
      );
    case 'SENT':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground" title="Sent">
          <Check className="h-3 w-3" aria-hidden="true" />
          <span>Sent</span>
        </span>
      );
    case 'DELIVERED':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground" title="Delivered">
          <CheckCheck className="h-3 w-3" aria-hidden="true" />
          <span>Delivered</span>
        </span>
      );
    case 'READ':
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-800" title="Read by customer">
          <CheckCheck className="h-3 w-3" aria-hidden="true" />
          <span>Read</span>
        </span>
      );
    case 'FAILED':
      return (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded-xl bg-rose-50/80 px-2.5 py-1 text-[11px] text-rose-800">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Failed{errorMessage ? `: ${errorMessage}` : ''}</span>
          {onRetry ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isRetrying}
              onClick={onRetry}
              className="h-5 rounded-lg border-rose-200/80 bg-white/90 px-1.5 text-[10px] text-rose-800 hover:bg-rose-100/80"
            >
              <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Retry</span>
            </Button>
          ) : null}
        </div>
      );
    case 'UNKNOWN':
      return (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded-xl bg-purple-50/80 px-2.5 py-1 text-[11px] text-purple-800">
          <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Outcome unknown (timeout){errorMessage ? `: ${errorMessage}` : ''}</span>
          {onRetry ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isRetrying}
              onClick={onRetry}
              className="h-5 rounded-lg border-purple-200/80 bg-white/90 px-1.5 text-[10px] text-purple-800 hover:bg-purple-100/80"
            >
              <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Retry</span>
            </Button>
          ) : null}
        </div>
      );
  }
}
