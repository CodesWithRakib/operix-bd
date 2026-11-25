import type { ReactNode } from 'react';
import { AlertCircle, Inbox, Lock } from 'lucide-react';
import { Button } from './button';
import { Card, CardContent } from './card';
import { Skeleton } from './primitives';

export interface StateBoundaryProps {
  isLoading?: boolean;
  isForbidden?: boolean;
  errorMessage?: string | null;
  requestId?: string | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  children: ReactNode;
}

export function StateBoundary({
  isLoading,
  isForbidden,
  errorMessage,
  requestId,
  onRetry,
  isEmpty,
  emptyTitle = 'No records found',
  emptyDescription,
  emptyAction,
  children,
}: StateBoundaryProps) {
  if (isLoading) {
    return (
      <div data-slot="state-loading" className="space-y-3" aria-busy="true" aria-live="polite">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (isForbidden) {
    return (
      <Card data-slot="state-forbidden" className="border-amber-200/80 bg-amber-50/40">
        <CardContent className="flex items-start gap-3 py-5">
          <Lock className="mt-0.5 h-4 w-4 text-amber-700" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-foreground">Permission required</p>
            <p className="text-xs text-muted-foreground">Your current role does not permit viewing this resource.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (errorMessage) {
    return (
      <Card data-slot="state-error" className="border-rose-200/80 bg-rose-50/40">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 text-rose-700" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium text-rose-900">{errorMessage}</p>
              {requestId ? (
                <p className="font-mono text-xs text-rose-700">Request ID: {requestId}</p>
              ) : null}
            </div>
          </div>
          {onRetry ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  if (isEmpty) {
    return (
      <Card data-slot="state-empty">
        <CardContent className="flex flex-col items-center justify-center gap-2 py-8 text-center">
          <Inbox className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">{emptyTitle}</p>
          {emptyDescription ? <p className="max-w-md text-xs text-muted-foreground">{emptyDescription}</p> : null}
          {emptyAction ? <div className="pt-2">{emptyAction}</div> : null}
        </CardContent>
      </Card>
    );
  }

  return <>{children}</>;
}
