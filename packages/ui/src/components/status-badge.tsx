import { Badge, type BadgeTone } from './badge';

const STATUS_TONE_MAP: Record<string, BadgeTone> = {
  ACTIVE: 'success',
  CONFIRMED: 'success',
  DELIVERED: 'success',
  PAID: 'success',
  RESOLVED: 'success',
  SENT: 'info',
  READ: 'success',
  QUEUED: 'info',
  SENDING: 'info',
  IN_TRANSIT: 'info',
  OPEN: 'info',
  BOOKED: 'info',
  PENDING_VERIFICATION: 'warning',
  PENDING: 'warning',
  GRACE: 'warning',
  CALLBACK_SCHEDULED: 'warning',
  LOW_STOCK: 'warning',
  PENDING_APPROVAL: 'warning',
  FAILED: 'danger',
  CANCELLED: 'danger',
  BREACHED: 'danger',
  SUSPENDED: 'danger',
  RTO_INITIATED: 'danger',
  RETURNED: 'danger',
  EXPIRED: 'danger',
  UNKNOWN: 'unknown',
  PENDING_RECONCILIATION: 'unknown',
};

export interface StatusBadgeProps {
  status: string;
  label?: string;
  className?: string;
}

export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const tone = STATUS_TONE_MAP[status.toUpperCase()] ?? 'neutral';
  return (
    <Badge data-slot="status-badge" tone={tone} className={className}>
      {label ?? status.replace(/_/g, ' ')}
    </Badge>
  );
}
