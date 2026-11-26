'use client';

import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Kanban,
  List,
  MessageSquare,
  Plus,
} from 'lucide-react';
import type {
  PermissionKey,
  PriorityLevel,
  TaskDto,
  TaskStatus,
  TaskType,
} from '@operix/contracts';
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
import {
  useAddTaskCommentMutation,
  useAssignTaskMutation,
  useCompleteTaskMutation,
  useCreateTaskMutation,
  useGetTaskAssignableStaffQuery,
  useGetTaskDetailQuery,
  useGetTasksQuery,
} from '../api/tasks.api';

const KANBAN_STATUSES: TaskStatus[] = ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED'];

export function TasksBoardView() {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId);
  const resolvedTenantId = activeTenantId ?? me?.tenants[0]?.id ?? '';

  if (!activeTenantId && me?.tenants[0]?.id) {
    dispatch(setActiveTenantId(me.tenants[0].id));
  }

  const permSet = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canCreate = permSet.has('tasks.create');
  const canAssign = permSet.has('tasks.assign');
  const canComplete = permSet.has('tasks.complete');

  const [viewMode, setViewMode] = useState<'board' | 'table'>('board');
  const [statusFilter, setStatusFilter] = useState<'' | TaskStatus>('');
  const [priorityFilter, setPriorityFilter] = useState<'' | PriorityLevel>('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const tasksQuery = useGetTasksQuery({
    tenantId: resolvedTenantId || undefined,
    page: 1,
    limit: 50,
    status: statusFilter || undefined,
    priority: priorityFilter || undefined,
    overdueOnly,
    mineOnly,
  });
  const staffQuery = useGetTaskAssignableStaffQuery({
    tenantId: resolvedTenantId || undefined,
  });

  const [createTask, createState] = useCreateTaskMutation();
  const [assignTask, assignState] = useAssignTaskMutation();
  const [completeTask, completeState] = useCompleteTaskMutation();
  const [addComment, commentState] = useAddTaskCommentMutation();

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [taskType, setTaskType] = useState<TaskType>('FOLLOW_UP');
  const [priority, setPriority] = useState<PriorityLevel>('NORMAL');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueAt, setDueAt] = useState('');

  // Detail modal
  const [selectedTask, setSelectedTask] = useState<TaskDto | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [reassignId, setReassignId] = useState('');

  const detailQuery = useGetTaskDetailQuery(
    { taskId: selectedTask?.id ?? '', tenantId: selectedTask?.tenantId ?? undefined },
    { skip: !selectedTask },
  );

  const tasks = tasksQuery.data?.data ?? [];
  const staffOptions = staffQuery.data?.data ?? [];
  const detail = detailQuery.data?.data;

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await createTask({
        tenantId: resolvedTenantId || undefined,
        body: {
          title: title.trim(),
          description: description.trim() || null,
          taskType,
          priority,
          assignedUserId: assigneeId || null,
          dueAt: dueAt ? new Date(dueAt).toISOString() : null,
          internalOnly: !resolvedTenantId,
        },
      }).unwrap();
      setBanner({ tone: 'ok', text: `Created task "${res.data.title}".` });
      setTitle('');
      setDescription('');
      setCreateOpen(false);
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to update task.' });
    }
  }

  async function handleStatusTransition(task: TaskDto, status: 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED') {
    setBanner(null);
    try {
      await completeTask({
        taskId: task.id,
        tenantId: task.tenantId ?? undefined,
        body: { status },
      }).unwrap();
      setBanner({ tone: 'ok', text: `Task moved to ${status}.` });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to update task.' });
    }
  }

  async function handleReassign(e: FormEvent) {
    e.preventDefault();
    if (!selectedTask || !reassignId) return;
    setBanner(null);
    try {
      await assignTask({
        taskId: selectedTask.id,
        tenantId: selectedTask.tenantId ?? undefined,
        body: { assignedUserId: reassignId },
      }).unwrap();
      setBanner({ tone: 'ok', text: 'Task reassigned cleanly.' });
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to update task.' });
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!selectedTask || !commentBody.trim()) return;
    try {
      await addComment({
        taskId: selectedTask.id,
        tenantId: selectedTask.tenantId ?? undefined,
        body: { body: commentBody.trim() },
      }).unwrap();
      setCommentBody('');
    } catch (err) {
      setBanner({ tone: 'err', text: parseRtkError(err)?.message ?? 'Unable to update task.' });
    }
  }

  const parsedErr = parseRtkError(tasksQuery.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operational Task Queue"
        description="Cross-module follow-ups, courier reconciliations, COD escalations, and shift handover actions."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-border/60 bg-muted/40 p-0.5">
              <Button
                size="sm"
                variant={viewMode === 'board' ? 'secondary' : 'ghost'}
                onClick={() => setViewMode('board')}
              >
                <Kanban className="h-3.5 w-3.5" />
                Board
              </Button>
              <Button
                size="sm"
                variant={viewMode === 'table' ? 'secondary' : 'ghost'}
                onClick={() => setViewMode('table')}
              >
                <List className="h-3.5 w-3.5" />
                Table
              </Button>
            </div>
            {canCreate ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                New Task
              </Button>
            ) : null}
          </div>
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

      <div className="flex flex-wrap items-center gap-2.5">
        <NativeSelect
          aria-label="Filter task status"
          className="w-40"
          value={statusFilter}
          onChange={(e) => setStatusFilter((e.target.value || '') as '' | TaskStatus)}
        >
          <option value="">All Status</option>
          <option value="OPEN">OPEN</option>
          <option value="IN_PROGRESS">IN PROGRESS</option>
          <option value="BLOCKED">BLOCKED</option>
          <option value="COMPLETED">COMPLETED</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Filter task priority"
          className="w-40"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter((e.target.value || '') as '' | PriorityLevel)}
        >
          <option value="">All Priority</option>
          <option value="URGENT">URGENT</option>
          <option value="HIGH">HIGH</option>
          <option value="NORMAL">NORMAL</option>
          <option value="LOW">LOW</option>
        </NativeSelect>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border/60 bg-card px-3 py-1.5 text-xs">
          <Checkbox checked={overdueOnly} onCheckedChange={(c) => setOverdueOnly(c === true)} />
          Overdue Only
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border/60 bg-card px-3 py-1.5 text-xs">
          <Checkbox checked={mineOnly} onCheckedChange={(c) => setMineOnly(c === true)} />
          Assigned to Me
        </label>
      </div>

      <StateBoundary
        isLoading={tasksQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        isEmpty={tasks.length === 0}
        onRetry={() => tasksQuery.refetch()}
        emptyTitle="No operational tasks in view"
        emptyDescription="Create an operational follow-up or adjust active filters."
      >
        {viewMode === 'board' ? (
          <div className="grid gap-3 lg:grid-cols-4">
            {KANBAN_STATUSES.map((col) => {
              const colTasks = tasks.filter((t) => t.status === col);
              return (
                <div
                  key={col}
                  className="space-y-2.5 rounded-xl border border-border/60 bg-muted/20 p-3"
                >
                  <div className="flex items-center justify-between">
                    <StatusBadge status={col} />
                    <span className="text-xs font-medium text-muted-foreground">
                      {colTasks.length}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {colTasks.map((task) => (
                      <Card key={task.id} className="border-border/60 shadow-none">
                        <CardContent className="space-y-2 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTask(task);
                                setReassignId(task.assignedUserId ?? '');
                              }}
                              className="text-left text-xs font-semibold text-foreground hover:text-primary hover:underline"
                            >
                              {task.title}
                            </button>
                            <StatusBadge status={task.priority} />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <Badge tone="neutral">{task.taskType}</Badge>
                            <span>{task.assignedUserName ?? 'Unassigned'}</span>
                            <span className="inline-flex items-center gap-0.5">
                              <MessageSquare className="h-3 w-3" />
                              {task.commentsCount}
                            </span>
                          </div>
                          {canComplete && task.status !== 'COMPLETED' ? (
                            <div className="flex justify-end pt-1">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={completeState.isLoading}
                                onClick={() => handleStatusTransition(task, 'COMPLETED')}
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Complete
                              </Button>
                            </div>
                          ) : null}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <Card className="border-border/60 shadow-none">
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border/60 bg-muted/40 text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Task</th>
                    <th className="px-4 py-2.5">Priority & Status</th>
                    <th className="px-4 py-2.5">Assignee</th>
                    <th className="px-4 py-2.5">Due</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {tasks.map((task) => (
                    <tr key={task.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{task.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {task.taskType} · {task.commentsCount} comment(s)
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <StatusBadge status={task.priority} />
                          <StatusBadge status={task.status} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-foreground">
                        {task.assignedUserName ?? 'Unassigned'}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {task.dueAt ? new Date(task.dueAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelectedTask(task);
                            setReassignId(task.assignedUserId ?? '');
                          }}
                        >
                          Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </StateBoundary>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Operational Task</DialogTitle>
            <DialogDescription>
              Tasks created here dispatch real-time notifications to assigned Operix staff.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} className="space-y-3">
            <FormField label="Task Title">
              <Input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Reconcile Steadfast invoice & call buyer"
              />
            </FormField>
            <FormField label="Instructions / Context">
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Include order ID, invoice reference, or customer phone policy..."
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Task Type">
                <NativeSelect
                  value={taskType}
                  onChange={(e) => setTaskType(e.target.value as TaskType)}
                >
                  <option value="FOLLOW_UP">FOLLOW_UP</option>
                  <option value="COD_ESCALATION">COD_ESCALATION</option>
                  <option value="COURIER_RECONCILE">COURIER_RECONCILE</option>
                  <option value="SHIFT_HANDOVER">SHIFT_HANDOVER</option>
                  <option value="GENERAL">GENERAL</option>
                </NativeSelect>
              </FormField>
              <FormField label="Priority">
                <NativeSelect
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                >
                  <option value="LOW">LOW</option>
                  <option value="NORMAL">NORMAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="URGENT">URGENT</option>
                </NativeSelect>
              </FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Assignee">
                <NativeSelect value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                  <option value="">Unassigned</option>
                  {staffOptions.map((s) => (
                    <option key={s.userId} value={s.userId}>
                      {s.fullName}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="Due At (Optional)">
                <Input
                  type="datetime-local"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                />
              </FormField>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Creating...' : 'Create Task'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(selectedTask)} onOpenChange={(o) => !o && setSelectedTask(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{detail?.title ?? selectedTask?.title}</DialogTitle>
            <DialogDescription>
              Created by {detail?.createdByName ?? selectedTask?.createdByName} · Status{' '}
              {detail?.status ?? selectedTask?.status}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(detail?.description ?? selectedTask?.description) ? (
              <p className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs text-foreground">
                {detail?.description ?? selectedTask?.description}
              </p>
            ) : null}

            {canComplete && (detail?.status ?? selectedTask?.status) !== 'COMPLETED' ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={completeState.isLoading}
                  onClick={() =>
                    selectedTask && handleStatusTransition(selectedTask, 'IN_PROGRESS')
                  }
                >
                  Mark In Progress
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={completeState.isLoading}
                  onClick={() => selectedTask && handleStatusTransition(selectedTask, 'BLOCKED')}
                >
                  Mark Blocked
                </Button>
                <Button
                  size="sm"
                  disabled={completeState.isLoading}
                  onClick={() => selectedTask && handleStatusTransition(selectedTask, 'COMPLETED')}
                >
                  Complete Task
                </Button>
              </div>
            ) : null}

            {canAssign ? (
              <form onSubmit={handleReassign} className="flex items-end gap-2">
                <FormField label="Reassign Staff Member" className="flex-1">
                  <NativeSelect value={reassignId} onChange={(e) => setReassignId(e.target.value)}>
                    <option value="">Select staff...</option>
                    {staffOptions.map((s) => (
                      <option key={s.userId} value={s.userId}>
                        {s.fullName}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <Button size="sm" type="submit" variant="outline" disabled={assignState.isLoading || !reassignId}>
                  Reassign
                </Button>
              </form>
            ) : null}

            <div className="space-y-2 border-t border-border/60 pt-3">
              <div className="text-xs font-semibold">
                Comments ({detail?.comments.length ?? 0})
              </div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto">
                {(detail?.comments ?? []).map((c) => (
                  <div key={c.id} className="rounded-lg border border-border/60 bg-card p-2 text-xs">
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span className="font-medium text-foreground">{c.authorName}</span>
                      <span>{new Date(c.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="mt-1 text-foreground">{c.body}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddComment} className="flex gap-2">
                <Input
                  placeholder="Write task update comment..."
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                />
                <Button size="sm" type="submit" disabled={commentState.isLoading || !commentBody.trim()}>
                  Post
                </Button>
              </form>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
