import { Badge, type BadgeTone } from './badge';

const STATUS_TONE_MAP: Record<string, BadgeTone> = {
  ACTIVE: 'success',
  CONFIRMED: 'success',
  DELIVERED: 'success',
  PAID: 'success',
  RESOLVED: 'success',
  WON: 'success',
  SIGNED: 'success',
  ACCEPTED: 'success',
  COMPLETED: 'success',
  PASSED: 'success',
  MET: 'success',
  ACKNOWLEDGED: 'success',
  ELIGIBLE: 'success',
  READY_FOR_GO_LIVE: 'success',
  READ: 'success',
  READY: 'success',

  NEW: 'info',
  CONTACTED: 'info',
  QUALIFIED: 'info',
  DEMO: 'info',
  PROPOSAL: 'info',
  SENT: 'info',
  QUEUED: 'info',
  PROCESSING: 'warning',
  SENDING: 'info',
  IN_TRANSIT: 'info',
  OPEN: 'info',
  BOOKED: 'info',
  TRIAL: 'info',
  PLANNED: 'info',
  IN_PROGRESS: 'info',
  PICKED_UP: 'info',
  OUT_FOR_DELIVERY: 'info',
  PICKUP_BOOKED: 'info',
  INSPECTED: 'info',
  REFUNDED: 'success',
  EXCHANGED: 'success',
  PUBLISHED: 'success',
  SUCCEEDED: 'success',
  RUNNING: 'info',
  PRESENT: 'success',
  APPROVED: 'success',
  SCHEDULED: 'info',
  ADJUSTED: 'info',

  NEGOTIATION: 'warning',
  PENDING_SETUP: 'warning',
  PENDING_PAYMENT: 'warning',
  PENDING_VERIFICATION: 'warning',
  PENDING: 'warning',
  INVITED: 'warning',
  GRACE: 'warning',
  PAST_DUE: 'warning',
  PAUSED: 'warning',
  WARNING: 'warning',
  MEDIUM: 'warning',
  PENDING_ACKNOWLEDGMENT: 'warning',
  ON_LEAVE: 'warning',
  LATE: 'warning',
  CALLBACK_SCHEDULED: 'warning',
  LOW_STOCK: 'warning',
  PENDING_APPROVAL: 'warning',
  RETURN_REQUESTED: 'warning',
  FAILED_ATTEMPT: 'warning',
  LOW: 'neutral',
  DRAFT: 'neutral',
  CSV: 'neutral',
  XLSX: 'neutral',
  PDF: 'neutral',
  SUPERSEDED: 'neutral',
  ARCHIVED: 'neutral',
  RETIRED: 'neutral',
  OVERRIDDEN: 'info',
  HIGH: 'warning',
  CRITICAL: 'danger',

  FAILED: 'danger',
  DEAD_LETTERED: 'danger',
  ABSENT: 'danger',
  BLOCKED: 'danger',
  CANCELLED: 'danger',
  BREACHED: 'danger',
  SUSPENDED: 'danger',
  TERMINATED: 'danger',
  OFFBOARDED: 'danger',
  REMOVED: 'danger',
  LOST: 'danger',
  REJECTED: 'danger',
  VOID: 'danger',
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
