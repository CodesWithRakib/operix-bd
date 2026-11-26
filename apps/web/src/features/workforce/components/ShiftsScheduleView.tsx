'use client';

import { useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRightLeft, CalendarClock, Plus } from 'lucide-react';
import type { PermissionKey, ShiftDto, TaskDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  PageHeader,
  StateBoundary,
  StatusBadge,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch, useAppSelector } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import { useGetTasksQuery } from '../../tasks/api/tasks.api';
import {
  useCreateShiftMutation,
  useGetEmployeesQuery,
  useGetShiftsQuery,
  useHandoverShiftMutation,
} from '../api/workforce.api';

export interface ShiftHandoverModalProps {
  shift: ShiftDto | null;
  colleagues: Array<{ userId: string; fullName: string; employeeCode: string }>;
  openTasks: TaskDto[];
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    shiftId: string;
    handoverNotes: string;
    reassignToUserId: string | null;
    taskIds: string[];
  }) => Promise<void>;
}

export function ShiftHandoverForm({
  shift,
  colleagues,
  openTasks,
  isSubmitting,
  onClose,
  onSubmit,
}: ShiftHandoverModalProps) {
  const [notes, setNotes] = useState('');
  const [reassignToUserId, setReassignToUserId] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!shift) return;
    await onSubmit({
      shiftId: shift.id,
      handoverNotes: notes.trim(),
      reassignToUserId: reassignToUserId || null,
      taskIds: Array.from(selectedTaskIds),
    });
    setNotes('');
    setReassignToUserId('');
    setSelectedTaskIds(new Set());
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <FormField label="Handover Notes">
        <Textarea
          required
          minLength={5}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="2 Mirpur COD callbacks pending after 16:00 BST; Steadfast reconciliation queued..."
        />
      </FormField>

      <FormField label="Reassign Pending Tasks To">
        <NativeSelect
          value={reassignToUserId}
          onChange={(e) => setReassignToUserId(e.target.value)}
        >
          <option value="">No task reassignment (notes only)</option>
          {colleagues.map((c) => (
            <option key={c.userId} value={c.userId}>
              {c.fullName} ({c.employeeCode})
            </option>
          ))}
        </NativeSelect>
      </FormField>

      <div className="space-y-1.5">
        <div className="text-xs font-medium">
          Open Tasks to Hand Over ({selectedTaskIds.size})
        </div>
        <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-border/60 p-2">
          {openTasks.length === 0 ? (
            <p className="text-xs text-muted-foreground">No open tasks in current scope.</p>
          ) : (
            openTasks.map((t) => (
              <label key={t.id} className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={selectedTaskIds.has(t.id)}
                  onCheckedChange={(checked) =>
                    setSelectedTaskIds((prev) => {
                      const next = new Set(prev);
                      if (checked === true) next.add(t.id);
                      else next.delete(t.id);
                      return next;
                    })
                  }
                />
                <span className="flex-1 truncate font-medium">{t.title}</span>
                <StatusBadge status={t.priority} />
              </label>
            ))
          )}
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting || notes.trim().length < 5}>
          <ArrowRightLeft className="h-3.5 w-3.5" />
          {isSubmitting ? 'Completing Handover...' : 'Complete Shift Handover'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ShiftHandoverModal(props: ShiftHandoverModalProps) {
  return (
    <Dialog open={Boolean(props.shift)} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>End-of-Shift Handover · {props.shift?.employeeName}</DialogTitle>
          <DialogDescription>
            Log shift handover summary and reassign unresolved tasks to the incoming shift colleague.
          </DialogDescription>
        </DialogHeader>
        <ShiftHandoverForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

export function ShiftsScheduleView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  if (!activeTenantId && me?.tenants[0]?.id) {
    dispatch(setActiveTenantId(me.tenants[0].id));
  }

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canSchedule = permSet.has('workforce.shifts.manage');

  const shiftsQuery = useGetShiftsQuery({ page: 1, limit: 50 });
  const employeesQuery = useGetEmployeesQuery({ page: 1, limit: 100 });
  const tasksQuery = useGetTasksQuery(
    { tenantId: resolvedTenantId || undefined, page: 1, limit: 50 },
    { skip: !me },
  );

  const [createShift, createState] = useCreateShiftMutation();
  const [handoverShift, handoverState] = useHandoverShiftMutation();

  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [empId, setEmpId] = useState('');
  const [shiftDate, setShiftDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startHour, setStartHour] = useState('09:00');
  const [endHour, setEndHour] = useState('17:00');
  const [handoverTarget, setHandoverTarget] = useState<ShiftDto | null>(null);

  const shifts = shiftsQuery.data?.data ?? [];
  const employees = (employeesQuery.data?.data ?? []).filter(
    (e) => e.employmentStatus === 'ACTIVE' || e.employmentStatus === 'ON_LEAVE',
  );
  const openTasks = (tasksQuery.data?.data ?? []).filter(
    (t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS' || t.status === 'BLOCKED',
  );

  async function handleCreateShift(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    try {
      const startTime = new Date(`${shiftDate}T${startHour}:00+06:00`).toISOString();
      const endTime = new Date(`${shiftDate}T${endHour}:00+06:00`).toISOString();
      const res = await createShift({
        employeeId: empId || employees[0]?.id || '',
        shiftDate,
        startTime,
        endTime,
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: res.data.leaveConflictWarning
          ? `Scheduled shift for ${res.data.employeeName} (leave conflict flagged).`
          : `Scheduled shift for ${res.data.employeeName}.`,
      });
      setCreateOpen(false);
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to save shift action.' });
    }
  }

  const parsedErr = parseRtkError(shiftsQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shift Roster & Handover"
        description="Schedule Asia/Dhaka staff shifts with approved leave conflict detection and structured end-of-shift handover."
        actions={
          canSchedule ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Schedule Shift
            </Button>
          ) : null
        }
      />

      {banner ? (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-sm ${
            banner.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-destructive/30 bg-destructive/10 text-destructive'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      <StateBoundary
        isLoading={shiftsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        isEmpty={shifts.length === 0}
        onRetry={() => shiftsQuery.refetch()}
        emptyTitle="No shifts scheduled"
        emptyDescription="Create upcoming operational shifts or inspect past shift handovers."
      >
        <Card className="border-border/60 shadow-none">
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border/60 bg-muted/40 text-xs font-medium text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Date & Window</th>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Handover Summary</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {shifts.map((shift) => {
                  const canHandover =
                    shift.status !== 'COMPLETED' &&
                    shift.status !== 'CANCELLED' &&
                    (canSchedule || shift.userId === me?.user.id);
                  return (
                    <tr key={shift.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <CalendarClock className="h-3.5 w-3.5 text-primary" />
                          {shift.shiftDate}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {new Date(shift.startTime).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          –{' '}
                          {new Date(shift.endTime).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="font-medium text-foreground">{shift.employeeName}</div>
                        <div className="text-xs text-muted-foreground">{shift.employeeCode}</div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap gap-1.5">
                          <StatusBadge status={shift.status} />
                          {shift.leaveConflictWarning ? (
                            <Badge tone="warning">
                              <AlertTriangle className="h-3 w-3" />
                              Leave Conflict
                            </Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="max-w-md px-4 py-3 align-top text-xs text-muted-foreground">
                        {shift.handoverNotes ?? '—'}
                      </td>
                      <td className="px-4 py-3 align-top text-right">
                        {canHandover ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setHandoverTarget(shift)}
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                            Handover
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </StateBoundary>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule Staff Shift</DialogTitle>
            <DialogDescription>
              Times use Asia/Dhaka (+06:00). Shifts overlapping approved leave surface a warning flag.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateShift} className="space-y-3">
            <FormField label="Employee">
              <NativeSelect
                value={empId || employees[0]?.id || ''}
                onChange={(e) => setEmpId(e.target.value)}
              >
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeCode})
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField label="Date">
                <Input
                  type="date"
                  required
                  value={shiftDate}
                  onChange={(e) => setShiftDate(e.target.value)}
                />
              </FormField>
              <FormField label="Start Time">
                <Input
                  type="time"
                  required
                  value={startHour}
                  onChange={(e) => setStartHour(e.target.value)}
                />
              </FormField>
              <FormField label="End Time">
                <Input
                  type="time"
                  required
                  value={endHour}
                  onChange={(e) => setEndHour(e.target.value)}
                />
              </FormField>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Scheduling...' : 'Save Shift'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ShiftHandoverModal
        shift={handoverTarget}
        colleagues={employees.filter((e) => e.userId !== handoverTarget?.userId)}
        openTasks={openTasks}
        isSubmitting={handoverState.isLoading}
        onClose={() => setHandoverTarget(null)}
        onSubmit={async ({ shiftId, handoverNotes, reassignToUserId, taskIds }) => {
          setBanner(null);
          try {
            const res = await handoverShift({
              shiftId,
              body: { handoverNotes, reassignToUserId, taskIds, conversationIds: [] },
            }).unwrap();
            setBanner({
              tone: 'ok',
              text: `Shift handover completed; reassigned ${res.data.reassignedTasksCount} task(s).`,
            });
            setHandoverTarget(null);
          } catch (err) {
            setBanner({
              tone: 'err',
              text: parseRtkError(err)?.message ?? 'Unable to complete shift handover.',
            });
          }
        }}
      />
    </div>
  );
}
