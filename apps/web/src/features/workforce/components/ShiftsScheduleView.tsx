'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowRightLeft, CalendarClock, Plus } from 'lucide-react';
import type { PermissionKey, ShiftDto, TaskDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Checkbox,
  DataTable,
  FormField,
  Input,
  Label,
  PageHeader,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusBadge,
  Textarea,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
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
      <FormField label="Handover Notes" htmlFor="shift-handover-notes">
        <Textarea
          id="shift-handover-notes"
          required
          minLength={5}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="2 Mirpur COD callbacks pending after 16:00 BST; Steadfast reconciliation queued..."
        />
      </FormField>

      <FormField label="Reassign Pending Tasks To" htmlFor="shift-handover-reassign">
        <SelectField
          id="shift-handover-reassign"
          aria-label="Reassign Pending Tasks To"
          value={reassignToUserId}
          onValueChange={setReassignToUserId}
          options={[
            { value: '', label: 'No task reassignment (notes only)' },
            ...colleagues.map((c) => ({
              value: c.userId,
              label: `${c.fullName} (${c.employeeCode})`,
            })),
          ]}
        />
      </FormField>

      <div className="space-y-1.5">
        <div className="text-xs font-medium">
          Open Tasks to Hand Over ({selectedTaskIds.size})
        </div>
        <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl bg-muted/45 p-2.5">
          {openTasks.length === 0 ? (
            <p className="text-xs text-muted-foreground">No open tasks in current scope.</p>
          ) : (
            openTasks.map((t) => (
              <Label key={t.id} className="flex cursor-pointer items-center gap-2 text-xs font-normal">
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
              </Label>
            ))
          )}
        </div>
      </div>

      <SheetFooter className="border-t-0 px-0 pb-0">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting || notes.trim().length < 5}>
          <ArrowRightLeft className="h-3.5 w-3.5" />
          {isSubmitting ? 'Completing Handover...' : 'Complete Shift Handover'}
        </Button>
      </SheetFooter>
    </form>
  );
}

export function ShiftHandoverModal(props: ShiftHandoverModalProps) {
  return (
    <Sheet open={Boolean(props.shift)} onOpenChange={(o) => !o && props.onClose()}>
      <SheetContent side="right" className="max-w-xl">
        <SheetHeader>
          <SheetTitle>End-of-Shift Handover · {props.shift?.employeeName}</SheetTitle>
          <SheetDescription>
            Log shift handover summary and reassign unresolved tasks to the incoming shift colleague.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          <ShiftHandoverForm {...props} />
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

export function ShiftsScheduleView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  useEffect(() => {
    if (!activeTenantId && me?.tenants[0]?.id) {
      dispatch(setActiveTenantId(me.tenants[0].id));
    }
  }, [activeTenantId, me?.tenants, dispatch]);

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canSchedule = permSet.has('workforce.shifts.manage');
  const canReadTasks = permSet.has('tasks.read');

  const [statusFilter, setStatusFilter] = useState('');
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'shiftDate',
      initialSortOrder: 'desc',
    });

  const shiftsQuery = useGetShiftsQuery({
    page,
    limit: 25,
    status: (statusFilter || undefined) as ShiftDto['status'] | undefined,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
  });
  const employeesQuery = useGetEmployeesQuery({ page: 1, limit: 100 });
  const tasksQuery = useGetTasksQuery(
    { tenantId: resolvedTenantId || undefined, page: 1, limit: 50 },
    { skip: !me || !canReadTasks },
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
  const shiftsPagination = shiftsQuery.data?.meta?.pagination;

  const shiftColumns: DataTableColumn<ShiftDto>[] = [
    {
      key: 'shiftDate',
      header: 'Date & Window',
      sortable: true,
      defaultSortOrder: 'desc',
      render: (shift) => (
        <div>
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
        </div>
      ),
    },
    {
      key: 'employeeName',
      header: 'Employee',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (shift) => (
        <div>
          <div className="font-medium text-foreground">{shift.employeeName}</div>
          <div className="text-xs text-muted-foreground">{shift.employeeCode}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      defaultSortOrder: 'asc',
      render: (shift) => (
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={shift.status} />
          {shift.leaveConflictWarning ? (
            <Badge tone="warning">
              <AlertTriangle className="h-3 w-3" />
              Leave Conflict
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: 'handoverNotes',
      header: 'Handover Summary',
      className: 'max-w-md text-xs text-muted-foreground',
      render: (shift) => shift.handoverNotes ?? '—',
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (shift) => {
        const canHandover =
          shift.status !== 'COMPLETED' &&
          shift.status !== 'CANCELLED' &&
          (canSchedule || shift.userId === me?.user.id);
        return canHandover ? (
          <Button size="sm" variant="outline" onClick={() => setHandoverTarget(shift)}>
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Handover
          </Button>
        ) : null;
      },
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shift Roster & Handover"
        description="Schedule Asia/Dhaka staff shifts with approved leave conflict detection and structured end-of-shift handover."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search shifts"
              className="h-8 w-48 text-xs"
              placeholder="Search employee or code..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <SelectField
              aria-label="Filter shift status"
              size="sm"
              className="w-40"
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All Statuses' },
                { value: 'SCHEDULED', label: 'Scheduled' },
                { value: 'ACTIVE', label: 'Active' },
                { value: 'COMPLETED', label: 'Completed' },
                { value: 'CANCELLED', label: 'Cancelled' },
              ]}
            />
            {canSchedule ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Schedule Shift
              </Button>
            ) : null}
          </div>
        }
      />

      {banner ? (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-sm ${
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-destructive'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      <DataTable
        columns={shiftColumns}
        data={shifts}
        getRowKey={(s) => s.id}
        isLoading={shiftsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void shiftsQuery.refetch()}
        emptyTitle="No shifts scheduled"
        emptyDescription="Create upcoming operational shifts or inspect past shift handovers."
        sorting={sorting}
        pagination={
          shiftsPagination && shiftsPagination.type === 'offset'
            ? {
                page: shiftsPagination.page,
                totalPages: shiftsPagination.totalPages,
                total: shiftsPagination.total,
                onPageChange: setPage,
              }
            : null
        }
      />

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Schedule Staff Shift</SheetTitle>
            <SheetDescription>
              Times use Asia/Dhaka (+06:00). Shifts overlapping approved leave surface a warning flag.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreateShift} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <FormField label="Employee" htmlFor="create-shift-employee">
                <SelectField
                  id="create-shift-employee"
                  aria-label="Employee"
                  value={empId || employees[0]?.id || ''}
                  onValueChange={setEmpId}
                  options={employees.map((emp) => ({
                    value: emp.id,
                    label: `${emp.fullName} (${emp.employeeCode})`,
                  }))}
                />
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
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Scheduling...' : 'Save Shift'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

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
