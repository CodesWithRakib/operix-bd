'use client';

import { useState, type FormEvent } from 'react';
import { CalendarPlus, Check, Clock, FileEdit, LogOut, X } from 'lucide-react';
import type {
  AttendanceDto,
  AttendanceStatus,
  LeaveRequestDto,
  LeaveStatus,
  LeaveType,
  PermissionKey,
} from '@operix/contracts';
import {
  Button,
  ConfirmDialog,
  DataTable,
  FormField,
  Input,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
import { useGetMeQuery } from '../../../store/api-slice';
import {
  useClockInMutation,
  useClockOutMutation,
  useCorrectAttendanceMutation,
  useDecideLeaveMutation,
  useGetAttendanceQuery,
  useGetLeavesQuery,
  useRequestLeaveMutation,
} from '../api/workforce.api';

export function AttendanceLeavesView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canManage = permSet.has('workforce.shifts.manage');

  const [attStatusFilter, setAttStatusFilter] = useState('');
  const [leaveStatusFilter, setLeaveStatusFilter] = useState('');
  const attState = useTableQueryState({
    initialSortBy: 'workDate',
    initialSortOrder: 'desc',
  });
  const leaveState = useTableQueryState({
    initialSortBy: 'createdAt',
    initialSortOrder: 'desc',
  });

  const attendanceQuery = useGetAttendanceQuery({
    page: attState.page,
    limit: 25,
    status: (attStatusFilter || undefined) as AttendanceStatus | undefined,
    search: attState.debouncedSearch.trim() || undefined,
    sortBy: attState.sortBy,
    sortOrder: attState.sortOrder,
  });
  const leavesQuery = useGetLeavesQuery({
    page: leaveState.page,
    limit: 25,
    status: (leaveStatusFilter || undefined) as LeaveStatus | undefined,
    search: leaveState.debouncedSearch.trim() || undefined,
    sortBy: leaveState.sortBy,
    sortOrder: leaveState.sortOrder,
  });

  const [clockIn, clockInState] = useClockInMutation();
  const [clockOut, clockOutState] = useClockOutMutation();
  const [correctAttendance, correctState] = useCorrectAttendanceMutation();
  const [requestLeave, requestLeaveState] = useRequestLeaveMutation();
  const [decideLeave, decideState] = useDecideLeaveMutation();

  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Correction modal
  const [correctTarget, setCorrectTarget] = useState<AttendanceDto | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctedStatus, setCorrectedStatus] = useState<AttendanceStatus>('ADJUSTED');

  // Leave request modal
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveDecisionConfirm, setLeaveDecisionConfirm] = useState<{
    leave: LeaveRequestDto;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [leaveType, setLeaveType] = useState<LeaveType>('CASUAL');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [leaveReason, setLeaveReason] = useState('');

  const attendanceRows = attendanceQuery.data?.data ?? [];
  const leaveRows = leavesQuery.data?.data ?? [];
  const openPunch = attendanceRows.find((a) => a.clockOutAt === null);

  async function handleClockIn() {
    setBanner(null);
    try {
      const res = await clockIn({}).unwrap();
      setBanner({
        tone: 'ok',
        text: `Clocked in for ${res.data.workDate} (${res.data.status}).`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to complete action.' });
    }
  }

  async function handleClockOut() {
    setBanner(null);
    try {
      const res = await clockOut({ attendanceId: openPunch?.id }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Clocked out for ${res.data.workDate}.`,
      });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to complete action.' });
    }
  }

  async function handleCorrectSubmit(e: FormEvent) {
    e.preventDefault();
    if (!correctTarget) return;
    setBanner(null);
    try {
      await correctAttendance({
        attendanceId: correctTarget.id,
        body: {
          status: correctedStatus,
          correctionReason: correctionReason.trim(),
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Recorded audited attendance adjustment for ${correctTarget.employeeName}.`,
      });
      setCorrectTarget(null);
      setCorrectionReason('');
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to complete action.' });
    }
  }

  async function handleLeaveSubmit(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    try {
      await requestLeave({
        leaveType,
        startDate,
        endDate,
        reason: leaveReason.trim(),
      }).unwrap();
      setBanner({ tone: 'ok', text: `Submitted ${leaveType} leave request (${startDate} – ${endDate}).` });
      setLeaveOpen(false);
      setLeaveReason('');
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to complete action.' });
    }
  }

  async function handleDecide(leaveId: string, decision: 'APPROVED' | 'REJECTED') {
    setBanner(null);
    try {
      await decideLeave({ leaveId, body: { decision } }).unwrap();
      setBanner({ tone: 'ok', text: `Leave request ${decision.toLowerCase()}.` });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to complete action.' });
    }
  }

  const parsedAttErr = parseRtkError(attendanceQuery.error);
  const parsedLeaveErr = parseRtkError(leavesQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Attendance & Leave Management"
        description="Daily staff clock-in/out punch, reason-audited adjustments, and leave approval workflow."
        actions={
          <div className="flex flex-wrap gap-2">
            {openPunch ? (
              <Button size="sm" variant="outline" disabled={clockOutState.isLoading} onClick={handleClockOut}>
                <LogOut className="h-3.5 w-3.5" />
                Clock Out ({openPunch.workDate})
              </Button>
            ) : (
              <Button size="sm" disabled={clockInState.isLoading} onClick={handleClockIn}>
                <Clock className="h-3.5 w-3.5" />
                Clock In Now
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setLeaveOpen(true)}>
              <CalendarPlus className="h-3.5 w-3.5" />
              Request Leave
            </Button>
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

      <Tabs defaultValue="attendance">
        <TabsList>
          <TabsTrigger value="attendance">
            Attendance Log (
            {attendanceQuery.data?.meta?.pagination?.type === 'offset'
              ? attendanceQuery.data.meta.pagination.total
              : attendanceRows.length}
            )
          </TabsTrigger>
          <TabsTrigger value="leaves">
            Leave Requests (
            {leavesQuery.data?.meta?.pagination?.type === 'offset'
              ? leavesQuery.data.meta.pagination.total
              : leaveRows.length}
            )
          </TabsTrigger>
        </TabsList>

        <TabsContent value="attendance" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search attendance"
              className="h-8 w-48 text-xs"
              placeholder="Search employee or code..."
              value={attState.search}
              onChange={(e) => attState.setSearch(e.target.value)}
            />
            <SelectField
              size="sm"
              aria-label="Filter attendance status"
              className="w-40"
              value={attStatusFilter}
              onValueChange={(v) => {
                setAttStatusFilter(v);
                attState.setPage(1);
              }}
              options={[
                { value: '', label: 'All Statuses' },
                { value: 'PRESENT', label: 'Present' },
                { value: 'LATE', label: 'Late' },
                { value: 'ADJUSTED', label: 'Adjusted' },
              ]}
            />
          </div>

          <DataTable
            columns={
              [
                {
                  key: 'workDate',
                  header: 'Work Date',
                  sortable: true,
                  defaultSortOrder: 'desc',
                  className: 'font-medium text-foreground',
                  render: (row) => row.workDate,
                },
                {
                  key: 'employeeName',
                  header: 'Employee',
                  sortable: true,
                  defaultSortOrder: 'asc',
                  render: (row) => (
                    <div>
                      <div className="font-medium text-foreground">{row.employeeName}</div>
                      <div className="text-xs text-muted-foreground">{row.employeeCode}</div>
                    </div>
                  ),
                },
                {
                  key: 'clockInAt',
                  header: 'Clock In',
                  sortable: true,
                  defaultSortOrder: 'desc',
                  className: 'text-xs text-muted-foreground',
                  render: (row) => new Date(row.clockInAt).toLocaleString(),
                },
                {
                  key: 'clockOutAt',
                  header: 'Clock Out',
                  className: 'text-xs text-muted-foreground',
                  render: (row) =>
                    row.clockOutAt ? new Date(row.clockOutAt).toLocaleString() : 'Active',
                },
                {
                  key: 'status',
                  header: 'Status & Audit Note',
                  sortable: true,
                  defaultSortOrder: 'asc',
                  render: (row) => (
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={row.status} />
                      {row.correctionReason ? (
                        <span className="text-xs text-muted-foreground">
                          {row.correctionReason}
                        </span>
                      ) : null}
                    </div>
                  ),
                },
                ...(canManage
                  ? [
                      {
                        key: 'actions',
                        header: 'Actions',
                        className: 'text-right',
                        render: (row: AttendanceDto) => (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setCorrectTarget(row);
                              setCorrectedStatus('ADJUSTED');
                              setCorrectionReason(row.correctionReason ?? '');
                            }}
                          >
                            <FileEdit className="h-3.5 w-3.5" />
                            Adjust
                          </Button>
                        ),
                      } satisfies DataTableColumn<AttendanceDto>,
                    ]
                  : []),
              ] satisfies DataTableColumn<AttendanceDto>[]
            }
            data={attendanceRows}
            getRowKey={(row) => row.id}
            isLoading={attendanceQuery.isLoading}
            isForbidden={parsedAttErr?.status === 403}
            errorMessage={parsedAttErr && parsedAttErr.status !== 403 ? parsedAttErr.message : null}
            requestId={parsedAttErr?.requestId}
            onRetry={() => void attendanceQuery.refetch()}
            emptyTitle="No attendance entries logged"
            emptyDescription="Click Clock In Now above to begin today's attendance log."
            sorting={attState.sorting}
            pagination={
              attendanceQuery.data?.meta?.pagination?.type === 'offset'
                ? {
                    page: attendanceQuery.data.meta.pagination.page,
                    totalPages: attendanceQuery.data.meta.pagination.totalPages,
                    total: attendanceQuery.data.meta.pagination.total,
                    onPageChange: attState.setPage,
                  }
                : null
            }
          />
        </TabsContent>

        <TabsContent value="leaves" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Search leave requests"
              className="h-8 w-48 text-xs"
              placeholder="Search employee or reason..."
              value={leaveState.search}
              onChange={(e) => leaveState.setSearch(e.target.value)}
            />
            <SelectField
              size="sm"
              aria-label="Filter leave status"
              className="w-40"
              value={leaveStatusFilter}
              onValueChange={(v) => {
                setLeaveStatusFilter(v);
                leaveState.setPage(1);
              }}
              options={[
                { value: '', label: 'All Statuses' },
                { value: 'PENDING', label: 'Pending' },
                { value: 'APPROVED', label: 'Approved' },
                { value: 'REJECTED', label: 'Rejected' },
              ]}
            />
          </div>

          <DataTable
            columns={
              [
                {
                  key: 'startDate',
                  header: 'Dates',
                  sortable: true,
                  defaultSortOrder: 'desc',
                  className: 'text-xs font-medium text-foreground',
                  render: (lv) => `${lv.startDate} → ${lv.endDate}`,
                },
                {
                  key: 'employeeName',
                  header: 'Employee',
                  sortable: true,
                  defaultSortOrder: 'asc',
                  render: (lv) => (
                    <div>
                      <div className="font-medium text-foreground">{lv.employeeName}</div>
                      <div className="text-xs text-muted-foreground">{lv.employeeCode}</div>
                    </div>
                  ),
                },
                {
                  key: 'leaveType',
                  header: 'Type & Reason',
                  sortable: true,
                  defaultSortOrder: 'asc',
                  render: (lv) => (
                    <div>
                      <div className="text-xs font-medium text-foreground">{lv.leaveType}</div>
                      <div className="text-xs text-muted-foreground">{lv.reason}</div>
                    </div>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  sortable: true,
                  defaultSortOrder: 'asc',
                  render: (lv) => <StatusBadge status={lv.status} />,
                },
                ...(canManage
                  ? [
                      {
                        key: 'decision',
                        header: 'Decision',
                        className: 'text-right',
                        render: (lv: LeaveRequestDto) => {
                          const canDecideRow =
                            canManage &&
                            lv.status === 'PENDING' &&
                            lv.employeeUserId !== me?.user.id;
                          return canDecideRow ? (
                            <div className="flex justify-end gap-1.5">
                              <Button
                                size="sm"
                                disabled={decideState.isLoading}
                                onClick={() =>
                                  setLeaveDecisionConfirm({ leave: lv, decision: 'APPROVED' })
                                }
                              >
                                <Check className="h-3.5 w-3.5" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={decideState.isLoading}
                                onClick={() =>
                                  setLeaveDecisionConfirm({ leave: lv, decision: 'REJECTED' })
                                }
                              >
                                <X className="h-3.5 w-3.5" />
                                Reject
                              </Button>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {lv.employeeUserId === me?.user.id ? 'Self-decision blocked' : '—'}
                            </span>
                          );
                        },
                      } satisfies DataTableColumn<LeaveRequestDto>,
                    ]
                  : []),
              ] satisfies DataTableColumn<LeaveRequestDto>[]
            }
            data={leaveRows}
            getRowKey={(lv) => lv.id}
            isLoading={leavesQuery.isLoading}
            isForbidden={parsedLeaveErr?.status === 403}
            errorMessage={
              parsedLeaveErr && parsedLeaveErr.status !== 403 ? parsedLeaveErr.message : null
            }
            requestId={parsedLeaveErr?.requestId}
            onRetry={() => void leavesQuery.refetch()}
            emptyTitle="No leave requests"
            emptyDescription="Submitted annual, casual, or sick leave requests appear here."
            sorting={leaveState.sorting}
            pagination={
              leavesQuery.data?.meta?.pagination?.type === 'offset'
                ? {
                    page: leavesQuery.data.meta.pagination.page,
                    totalPages: leavesQuery.data.meta.pagination.totalPages,
                    total: leavesQuery.data.meta.pagination.total,
                    onPageChange: leaveState.setPage,
                  }
                : null
            }
          />
        </TabsContent>
      </Tabs>

      <Sheet open={Boolean(correctTarget)} onOpenChange={(o) => !o && setCorrectTarget(null)}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Audited Attendance Adjustment · {correctTarget?.workDate}</SheetTitle>
            <SheetDescription>
              All manual attendance adjustments record before/after snapshots and require a reason.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCorrectSubmit} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <FormField label="Status" htmlFor="attendance-correct-status">
                <SelectField
                  id="attendance-correct-status"
                  aria-label="Status"
                  value={correctedStatus}
                  onValueChange={(v) => setCorrectedStatus(v as AttendanceStatus)}
                  options={[
                    { value: 'ADJUSTED', label: 'ADJUSTED' },
                    { value: 'PRESENT', label: 'PRESENT' },
                    { value: 'LATE', label: 'LATE' },
                    { value: 'ABSENT', label: 'ABSENT' },
                  ]}
                />
              </FormField>
              <FormField label="Audit Correction Reason (min 5 chars)" htmlFor="attendance-correct-reason">
                <Textarea
                  id="attendance-correct-reason"
                  required
                  minLength={5}
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="Biometric check-in confirmed with Dhaka floor supervisor..."
                />
              </FormField>
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setCorrectTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={correctState.isLoading || correctionReason.trim().length < 5}>
                {correctState.isLoading ? 'Saving...' : 'Apply Audited Adjustment'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <Sheet open={leaveOpen} onOpenChange={setLeaveOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Request Time Off</SheetTitle>
            <SheetDescription>
              Approved leaves automatically highlight conflicts if shifts are scheduled for those dates.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleLeaveSubmit} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <FormField label="Leave Type" htmlFor="leave-request-type">
                <SelectField
                  id="leave-request-type"
                  aria-label="Leave Type"
                  value={leaveType}
                  onValueChange={(v) => setLeaveType(v as LeaveType)}
                  options={[
                    { value: 'CASUAL', label: 'CASUAL' },
                    { value: 'SICK', label: 'SICK' },
                    { value: 'ANNUAL', label: 'ANNUAL' },
                    { value: 'EMERGENCY', label: 'EMERGENCY' },
                    { value: 'UNPAID', label: 'UNPAID' },
                  ]}
                />
              </FormField>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Start Date">
                  <Input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </FormField>
                <FormField label="End Date">
                  <Input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </FormField>
              </div>
              <FormField label="Reason">
                <Textarea
                  required
                  minLength={5}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="State reason for leave request..."
                />
              </FormField>
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setLeaveOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={requestLeaveState.isLoading}>
                {requestLeaveState.isLoading ? 'Submitting...' : 'Submit Leave Request'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(leaveDecisionConfirm)}
        onOpenChange={(o) => !o && setLeaveDecisionConfirm(null)}
        title={
          leaveDecisionConfirm?.decision === 'APPROVED'
            ? `Approve ${leaveDecisionConfirm.leave.employeeName}'s leave request?`
            : `Reject ${leaveDecisionConfirm?.leave.employeeName ?? ''}'s leave request?`
        }
        description={
          leaveDecisionConfirm
            ? `${leaveDecisionConfirm.leave.leaveType} leave (${leaveDecisionConfirm.leave.startDate} to ${leaveDecisionConfirm.leave.endDate}).`
            : undefined
        }
        confirmLabel={
          leaveDecisionConfirm?.decision === 'APPROVED' ? 'Approve Leave' : 'Reject Leave'
        }
        variant={leaveDecisionConfirm?.decision === 'REJECTED' ? 'destructive' : 'default'}
        isSubmitting={decideState.isLoading}
        onConfirm={async () => {
          if (!leaveDecisionConfirm) return;
          await handleDecide(leaveDecisionConfirm.leave.id, leaveDecisionConfirm.decision);
          setLeaveDecisionConfirm(null);
        }}
      />
    </div>
  );
}
