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
  DataTable,
  FormField,
  Input,
  Label,
  PageHeader,
  PaginationBar,
  SelectField,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StateBoundary,
  StatusBadge,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  type DataTableColumn,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useTableQueryState } from '../../../lib/use-table-query-state';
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
  const { page, setPage, search, debouncedSearch, setSearch, sortBy, sortOrder, sorting } =
    useTableQueryState({
      initialSortBy: 'createdAt',
      initialSortOrder: 'desc',
    });

  const tasksQuery = useGetTasksQuery({
    tenantId: resolvedTenantId || undefined,
    page,
    limit: 25,
    status: statusFilter || undefined,
    priority: priorityFilter || undefined,
    overdueOnly,
    mineOnly,
    search: debouncedSearch.trim() || undefined,
    sortBy,
    sortOrder,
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
  const tasksPagination = tasksQuery.data?.meta?.pagination;
  const staffOptions = staffQuery.data?.data ?? [];
  const detail = detailQuery.data?.data;
  const taskColumns: DataTableColumn<TaskDto>[] = [
    {
      key: 'title',
      header: 'Task',
      sortable: true,
      sortKey: 'title',
      render: (task) => (
        <div>
          <div className="font-medium text-foreground">{task.title}</div>
          <div className="text-xs text-muted-foreground">
            {task.taskType} · {task.commentsCount} comment(s)
          </div>
        </div>
      ),
    },
    {
      key: 'priority',
      header: 'Priority & Status',
      sortable: true,
      sortKey: 'priority',
      render: (task) => (
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={task.priority} />
          <StatusBadge status={task.status} />
        </div>
      ),
    },
    {
      key: 'assignee',
      header: 'Assignee',
      render: (task) => (
        <span className="text-xs text-foreground">{task.assignedUserName ?? 'Unassigned'}</span>
      ),
    },
    {
      key: 'dueAt',
      header: 'Due',
      sortable: true,
      sortKey: 'dueAt',
      render: (task) => (
        <span className="text-xs text-muted-foreground">
          {task.dueAt ? new Date(task.dueAt).toLocaleDateString() : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      className: 'text-right',
      render: (task) => (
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
      ),
    },
  ];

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
            <ToggleGroup
              type="single"
              aria-label="Task view mode"
              value={viewMode}
              onValueChange={(v) => {
                if (v) setViewMode(v as 'board' | 'table');
              }}
            >
              <ToggleGroupItem value="board">
                <Kanban className="h-3.5 w-3.5" />
                Board
              </ToggleGroupItem>
              <ToggleGroupItem value="table">
                <List className="h-3.5 w-3.5" />
                Table
              </ToggleGroupItem>
            </ToggleGroup>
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
          className={`rounded-xl px-3.5 py-2.5 text-sm ${
            banner.tone === 'ok'
              ? 'bg-emerald-50/80 text-emerald-900'
              : 'bg-rose-50/80 text-destructive'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2.5">
        <Input
          aria-label="Search tasks"
          placeholder="Search tasks, type, notes..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-52 text-xs"
        />
        <SelectField
          aria-label="Filter task status"
          size="sm"
          className="w-40"
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter((v || '') as '' | TaskStatus);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Status' },
            { value: 'OPEN', label: 'OPEN' },
            { value: 'IN_PROGRESS', label: 'IN PROGRESS' },
            { value: 'BLOCKED', label: 'BLOCKED' },
            { value: 'COMPLETED', label: 'COMPLETED' },
          ]}
        />
        <SelectField
          aria-label="Filter task priority"
          size="sm"
          className="w-40"
          value={priorityFilter}
          onValueChange={(v) => {
            setPriorityFilter((v || '') as '' | PriorityLevel);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All Priority' },
            { value: 'URGENT', label: 'URGENT' },
            { value: 'HIGH', label: 'HIGH' },
            { value: 'NORMAL', label: 'NORMAL' },
            { value: 'LOW', label: 'LOW' },
          ]}
        />
        <SelectField
          aria-label="Sort tasks"
          size="sm"
          className="w-44"
          value={`${sortBy ?? 'createdAt'}:${sortOrder}`}
          onValueChange={(val) => {
            const [nextField, nextOrder] = val.split(':') as [string, 'asc' | 'desc'];
            sorting.onSortChange(nextField, nextOrder);
          }}
          options={[
            { value: 'createdAt:desc', label: 'Newest First' },
            { value: 'dueAt:asc', label: 'Due Date (Soonest)' },
            { value: 'priority:desc', label: 'Highest Priority' },
            { value: 'status:asc', label: 'Status (A-Z)' },
            { value: 'title:asc', label: 'Title (A-Z)' },
          ]}
        />
        <Label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border/45 bg-card px-3 text-xs font-normal">
          <Checkbox
            checked={overdueOnly}
            onCheckedChange={(c) => {
              setOverdueOnly(c === true);
              setPage(1);
            }}
          />
          <span>Overdue Only</span>
        </Label>
        <Label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border/45 bg-card px-3 text-xs font-normal">
          <Checkbox
            checked={mineOnly}
            onCheckedChange={(c) => {
              setMineOnly(c === true);
              setPage(1);
            }}
          />
          <span>Assigned to Me</span>
        </Label>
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
          <>
          <div className="grid gap-3 lg:grid-cols-4">
            {KANBAN_STATUSES.map((col) => {
              const colTasks = tasks.filter((t) => t.status === col);
              return (
                <div
                  key={col}
                  className="space-y-2.5 rounded-2xl bg-muted/45 p-3"
                >
                  <div className="flex items-center justify-between">
                    <StatusBadge status={col} />
                    <span className="text-xs font-medium text-muted-foreground">
                      {colTasks.length}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {colTasks.map((task) => (
                      <Card key={task.id}>
                        <CardContent className="space-y-2 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              onClick={() => {
                                setSelectedTask(task);
                                setReassignId(task.assignedUserId ?? '');
                              }}
                              className="h-auto justify-start p-0 text-left text-xs font-semibold whitespace-normal text-foreground hover:text-primary"
                            >
                              {task.title}
                            </Button>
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
          {tasksPagination && tasksPagination.type === 'offset' ? (
            <div className="mt-3">
              <PaginationBar
                standalone
                page={tasksPagination.page}
                totalPages={tasksPagination.totalPages}
                total={tasksPagination.total}
                onPageChange={setPage}
              />
            </div>
          ) : null}
        </>
        ) : (
          <DataTable
            columns={taskColumns}
            data={tasks}
            getRowKey={(task) => task.id}
            sorting={sorting}
            pagination={
              tasksPagination && tasksPagination.type === 'offset'
                ? {
                    page: tasksPagination.page,
                    totalPages: tasksPagination.totalPages,
                    total: tasksPagination.total,
                    onPageChange: setPage,
                  }
                : undefined
            }
            emptyTitle="No operational tasks in view"
          />
        )}
      </StateBoundary>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Create Operational Task</SheetTitle>
            <SheetDescription>
              Tasks created here dispatch real-time notifications to assigned Operix staff.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreateSubmit} className="flex flex-1 flex-col">
            <SheetBody className="space-y-3">
              <FormField label="Task Title" htmlFor="create-task-title">
                <Input
                  id="create-task-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Reconcile Steadfast invoice & call buyer"
                />
              </FormField>
              <FormField label="Instructions / Context" htmlFor="create-task-desc">
                <Textarea
                  id="create-task-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Include order ID, invoice reference, or customer phone policy..."
                />
              </FormField>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Task Type" htmlFor="create-task-type">
                  <SelectField
                    id="create-task-type"
                    aria-label="Task Type"
                    value={taskType}
                    onValueChange={(v) => setTaskType(v as TaskType)}
                    options={[
                      { value: 'FOLLOW_UP', label: 'FOLLOW_UP' },
                      { value: 'COD_ESCALATION', label: 'COD_ESCALATION' },
                      { value: 'COURIER_RECONCILE', label: 'COURIER_RECONCILE' },
                      { value: 'SHIFT_HANDOVER', label: 'SHIFT_HANDOVER' },
                      { value: 'GENERAL', label: 'GENERAL' },
                    ]}
                  />
                </FormField>
                <FormField label="Priority" htmlFor="create-task-priority">
                  <SelectField
                    id="create-task-priority"
                    aria-label="Priority"
                    value={priority}
                    onValueChange={(v) => setPriority(v as PriorityLevel)}
                    options={[
                      { value: 'LOW', label: 'LOW' },
                      { value: 'NORMAL', label: 'NORMAL' },
                      { value: 'HIGH', label: 'HIGH' },
                      { value: 'URGENT', label: 'URGENT' },
                    ]}
                  />
                </FormField>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Assignee" htmlFor="create-task-assignee">
                  <SelectField
                    id="create-task-assignee"
                    aria-label="Assignee"
                    value={assigneeId}
                    onValueChange={setAssigneeId}
                    options={[
                      { value: '', label: 'Unassigned' },
                      ...staffOptions.map((s) => ({
                        value: s.userId,
                        label: s.fullName,
                      })),
                    ]}
                  />
                </FormField>
                <FormField label="Due At (Optional)" htmlFor="create-task-due">
                  <Input
                    id="create-task-due"
                    type="datetime-local"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                  />
                </FormField>
              </div>
            </SheetBody>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createState.isLoading}>
                {createState.isLoading ? 'Creating...' : 'Create Task'}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <Sheet open={Boolean(selectedTask)} onOpenChange={(o) => !o && setSelectedTask(null)}>
        <SheetContent side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle>{detail?.title ?? selectedTask?.title}</SheetTitle>
            <SheetDescription>
              Created by {detail?.createdByName ?? selectedTask?.createdByName} · Status{' '}
              {detail?.status ?? selectedTask?.status}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            {(detail?.description ?? selectedTask?.description) ? (
              <p className="rounded-xl bg-muted/45 p-3 text-xs text-foreground">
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
              <form onSubmit={handleReassign} className="flex flex-wrap items-end gap-2">
                <FormField label="Reassign Staff Member" htmlFor="task-reassign-select" className="min-w-0 flex-1">
                  <SelectField
                    id="task-reassign-select"
                    aria-label="Reassign Staff Member"
                    value={reassignId}
                    onValueChange={setReassignId}
                    options={[
                      { value: '', label: 'Select staff...' },
                      ...staffOptions.map((s) => ({
                        value: s.userId,
                        label: s.fullName,
                      })),
                    ]}
                  />
                </FormField>
                <Button size="sm" type="submit" variant="outline" disabled={assignState.isLoading || !reassignId}>
                  Reassign
                </Button>
              </form>
            ) : null}

            <div className="space-y-2 border-t border-border/35 pt-3">
              <div className="text-xs font-semibold">
                Comments ({detail?.comments.length ?? 0})
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto">
                {(detail?.comments ?? []).map((c) => (
                  <div key={c.id} className="rounded-xl bg-muted/45 p-2.5 text-xs">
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
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  );
}
