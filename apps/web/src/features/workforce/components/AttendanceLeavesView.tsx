'use client';

import { useState, type FormEvent } from 'react';
import { CalendarPlus, Check, Clock, FileEdit, LogOut, X } from 'lucide-react';
import type {
  AttendanceDto,
  AttendanceStatus,
  LeaveType,
  PermissionKey,
} from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  PageHeader,
  SelectField,
  StateBoundary,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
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

  const attendanceQuery = useGetAttendanceQuery({ page: 1, limit: 50 });
  const leavesQuery = useGetLeavesQuery({ page: 1, limit: 50 });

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
          <TabsTrigger value="attendance">Attendance Log ({attendanceRows.length})</TabsTrigger>
          <TabsTrigger value="leaves">Leave Requests ({leaveRows.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="attendance">
          <StateBoundary
            isLoading={attendanceQuery.isLoading}
            isForbidden={parsedAttErr?.status === 403}
            errorMessage={parsedAttErr && parsedAttErr.status !== 403 ? parsedAttErr.message : null}
            requestId={parsedAttErr?.requestId}
            isEmpty={attendanceRows.length === 0}
            onRetry={() => attendanceQuery.refetch()}
            emptyTitle="No attendance entries logged"
            emptyDescription="Click Clock In Now above to begin today's attendance log."
          >
            <Card className="overflow-hidden">
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Work Date</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Clock In</TableHead>
                      <TableHead>Clock Out</TableHead>
                      <TableHead>Status & Audit Note</TableHead>
                      {canManage ? <TableHead className="text-right">Actions</TableHead> : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {attendanceRows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="font-medium text-foreground">{row.workDate}</TableCell>
                        <TableCell>
                          <div className="font-medium text-foreground">{row.employeeName}</div>
                          <div className="text-xs text-muted-foreground">{row.employeeCode}</div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(row.clockInAt).toLocaleString()}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {row.clockOutAt ? new Date(row.clockOutAt).toLocaleString() : 'Active'}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status={row.status} />
                            {row.correctionReason ? (
                              <span className="text-xs text-muted-foreground">
                                {row.correctionReason}
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        {canManage ? (
                          <TableCell className="text-right">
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
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </StateBoundary>
        </TabsContent>

        <TabsContent value="leaves">
          <StateBoundary
            isLoading={leavesQuery.isLoading}
            isForbidden={parsedLeaveErr?.status === 403}
            errorMessage={parsedLeaveErr && parsedLeaveErr.status !== 403 ? parsedLeaveErr.message : null}
            requestId={parsedLeaveErr?.requestId}
            isEmpty={leaveRows.length === 0}
            onRetry={() => leavesQuery.refetch()}
            emptyTitle="No leave requests"
            emptyDescription="Submitted annual, casual, or sick leave requests appear here."
          >
            <Card className="overflow-hidden">
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Dates</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Type & Reason</TableHead>
                      <TableHead>Status</TableHead>
                      {canManage ? <TableHead className="text-right">Decision</TableHead> : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {leaveRows.map((lv) => {
                      const canDecideRow =
                        canManage &&
                        lv.status === 'PENDING' &&
                        lv.employeeUserId !== me?.user.id;
                      return (
                        <TableRow key={lv.id}>
                          <TableCell className="text-xs font-medium text-foreground">
                            {lv.startDate} → {lv.endDate}
                          </TableCell>
                          <TableCell>
                            <div className="font-medium text-foreground">{lv.employeeName}</div>
                            <div className="text-xs text-muted-foreground">{lv.employeeCode}</div>
                          </TableCell>
                          <TableCell>
                            <div className="text-xs font-medium text-foreground">{lv.leaveType}</div>
                            <div className="text-xs text-muted-foreground">{lv.reason}</div>
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={lv.status} />
                          </TableCell>
                          {canManage ? (
                            <TableCell className="text-right">
                              {canDecideRow ? (
                                <div className="flex justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    disabled={decideState.isLoading}
                                    onClick={() => handleDecide(lv.id, 'APPROVED')}
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    Approve
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={decideState.isLoading}
                                    onClick={() => handleDecide(lv.id, 'REJECTED')}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                    Reject
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  {lv.employeeUserId === me?.user.id ? 'Self-decision blocked' : '—'}
                                </span>
                              )}
                            </TableCell>
                          ) : null}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </StateBoundary>
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(correctTarget)} onOpenChange={(o) => !o && setCorrectTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Audited Attendance Adjustment · {correctTarget?.workDate}</DialogTitle>
            <DialogDescription>
              All manual attendance adjustments record before/after snapshots and require a reason.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCorrectSubmit} className="space-y-3">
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
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCorrectTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={correctState.isLoading || correctionReason.trim().length < 5}>
                {correctState.isLoading ? 'Saving...' : 'Apply Audited Adjustment'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Time Off</DialogTitle>
            <DialogDescription>
              Approved leaves automatically highlight conflicts if shifts are scheduled for those dates.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleLeaveSubmit} className="space-y-3">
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
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLeaveOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={requestLeaveState.isLoading}>
                {requestLeaveState.isLoading ? 'Submitting...' : 'Submit Leave Request'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
