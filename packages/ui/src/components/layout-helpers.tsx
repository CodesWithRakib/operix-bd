import type { ReactNode } from 'react';
import { Card, CardContent } from './card';
import { cn } from '../lib/utils';

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div
      data-slot="page-header"
      className={cn('flex flex-wrap items-start justify-between gap-3', className)}
    >
      <div className="min-w-0 space-y-0.5">
        <h1 className="text-lg font-semibold tracking-tight text-foreground">{title}</h1>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
  className?: string;
}

export function StatCard({ label, value, hint, icon, className }: StatCardProps) {
  return (
    <Card data-slot="stat-card" className={className}>
      <CardContent className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0 space-y-1">
          <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
          <div className="text-lg font-semibold tracking-tight tabular-nums text-foreground">{value}</div>
          {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
        </div>
        {icon ? <div className="shrink-0 rounded-xl bg-primary/10 p-2 text-primary">{icon}</div> : null}
      </CardContent>
    </Card>
  );
}

export interface PermissionGateProps {
  allowed: boolean;
  fallback?: ReactNode;
  children: ReactNode;
}

export function PermissionGate({ allowed, fallback = null, children }: PermissionGateProps) {
  if (!allowed) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
