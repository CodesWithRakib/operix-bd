import { Inject, Injectable } from '@nestjs/common';
import { NOTIFICATIONS_QUEUE } from '@operix/config';
import type {
  AssignTaskDto,
  CompleteTaskDto,
  CreateTaskCommentDto,
  CreateTaskDto,
  PriorityLevel,
  TaskCommentDto,
  TaskDetailDto,
  TaskDto,
  TasksQueryDto,
  TaskStatus,
  TaskType,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import {
  hasStaffTenantAccess,
  listAssignableStaffForTenant,
} from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { taskComments, tasks, users } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class TasksService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  private async runInTaskScope<T>(
    tenantId: string | null,
    fn: (tx: OperixTx) => Promise<T>,
  ): Promise<T> {
    if (tenantId) {
      return this.tenantDb.withTenant(tenantId, fn);
    }
    return this.tenantDb.withPlatformScope(fn);
  }

  async listAssignableStaff(
    tenantId: string | null,
  ): Promise<Array<{ userId: string; fullName: string; email: string }>> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      if (tenantId) {
        return listAssignableStaffForTenant(tx, tenantId);
      }
      const rows = await tx
        .select({
          userId: users.id,
          fullName: users.fullName,
          email: users.email,
        })
        .from(users)
        .where(and(eq(users.isPlatformStaff, true), eq(users.status, 'ACTIVE')))
        .orderBy(asc(users.fullName))
        .limit(100);
      return rows;
    });
  }

  async listTasks(
    principal: AuthenticatedPrincipal,
    tenantId: string | null,
    query: TasksQueryDto,
  ): Promise<PaginatedResult<TaskDto>> {
    const offset = (query.page - 1) * query.limit;
    const readScope = principal.effectivePermissions.get('tasks.read');

    return this.runInTaskScope(tenantId, async (tx) => {
      const filters = [];
      if (tenantId) {
        filters.push(eq(tasks.tenantId, tenantId));
      } else {
        filters.push(sql`${tasks.tenantId} IS NULL`);
      }

      if (readScope === 'OWN' || query.mineOnly) {
        filters.push(
          or(
            eq(tasks.assignedUserId, principal.userId),
            eq(tasks.createdBy, principal.userId),
          ),
        );
      } else if (query.assignedUserId) {
        filters.push(eq(tasks.assignedUserId, query.assignedUserId));
      }

      if (query.status) filters.push(eq(tasks.status, query.status));
      if (query.priority) filters.push(eq(tasks.priority, query.priority));
      if (query.taskType) filters.push(eq(tasks.taskType, query.taskType));
      if (query.overdueOnly) {
        filters.push(
          and(
            lt(tasks.dueAt, new Date()),
            inArray(tasks.status, ['OPEN', 'IN_PROGRESS', 'BLOCKED']),
          ),
        );
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(or(ilike(tasks.title, pattern), ilike(tasks.description, pattern))!);
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(tasks)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          title: tasks.title,
          taskType: tasks.taskType,
          priority: tasks.priority,
          status: tasks.status,
          dueAt: tasks.dueAt,
          createdAt: tasks.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(tasks.createdAt),
      );

      const rows = await tx
        .select()
        .from(tasks)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.hydrateTasks(tx, rows);
      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async getTaskDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string | null,
    taskId: string,
  ): Promise<TaskDetailDto> {
    const readScope = principal.effectivePermissions.get('tasks.read');

    return this.runInTaskScope(tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, taskId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Task not found.');
      }
      if (
        readScope === 'OWN' &&
        row.assignedUserId !== principal.userId &&
        row.createdBy !== principal.userId
      ) {
        throw new DomainException('PERMISSION_DENIED', 'Not authorized to inspect this task.');
      }

      const [hydrated] = await this.hydrateTasks(tx, [row]);
      if (!hydrated) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Task not found.');
      }

      const commentRows = await tx
        .select({
          comment: taskComments,
          authorName: users.fullName,
        })
        .from(taskComments)
        .innerJoin(users, eq(users.id, taskComments.authorUserId))
        .where(eq(taskComments.taskId, taskId))
        .orderBy(asc(taskComments.createdAt));

      const comments: TaskCommentDto[] = commentRows.map((c) => ({
        id: c.comment.id,
        taskId: c.comment.taskId,
        authorUserId: c.comment.authorUserId,
        authorName: c.authorName,
        body: c.comment.body,
        createdAt: c.comment.createdAt.toISOString(),
      }));

      return { ...hydrated, comments };
    });
  }

  async createTaskInTx(
    tx: OperixTx,
    input: {
      tenantId: string | null;
      createdByUserId: string;
      dto: CreateTaskDto;
      ipAddress: string | null;
      notifyEventName?: string;
    },
  ): Promise<string> {
    const [created] = await tx
      .insert(tasks)
      .values({
        tenantId: input.tenantId,
        title: input.dto.title.trim(),
        description: input.dto.description?.trim() ?? null,
        taskType: input.dto.taskType,
        priority: input.dto.priority,
        status: 'OPEN',
        assignedUserId: input.dto.assignedUserId ?? null,
        createdBy: input.createdByUserId,
        relatedEntityType: input.dto.relatedEntityType ?? null,
        relatedEntityId: input.dto.relatedEntityId ?? null,
        dueAt: input.dto.dueAt ? new Date(input.dto.dueAt) : null,
      })
      .returning({ id: tasks.id });

    if (!created) {
      throw new Error('Failed to insert task');
    }

    await this.auditService.record(tx, {
      tenantId: input.tenantId,
      actorUserId: input.createdByUserId,
      actorType: 'USER',
      action: 'tasks.created',
      entityType: 'task',
      entityId: created.id,
      afterData: {
        title: input.dto.title.trim(),
        taskType: input.dto.taskType,
        priority: input.dto.priority,
        assignedUserId: input.dto.assignedUserId ?? null,
      },
      ipAddress: input.ipAddress,
    });

    if (input.dto.assignedUserId) {
      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'task',
        aggregateId: created.id,
        eventName: input.notifyEventName ?? 'tasks.assigned',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          taskId: created.id,
          recipientUserId: input.dto.assignedUserId,
          title: input.dto.title.trim(),
          priority: input.dto.priority,
        },
      });
      await this.outboxService.notifyRelayBestEffort(outboxId);
    }

    return created.id;
  }

  async createTask(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    dto: CreateTaskDto;
    ipAddress: string | null;
  }): Promise<TaskDto> {
    const effectiveTenantId = input.dto.internalOnly ? null : input.tenantId;

    if (input.dto.assignedUserId) {
      await this.assertValidAssignee(effectiveTenantId, input.dto.assignedUserId);
    }

    const taskId = await this.runInTaskScope(effectiveTenantId, (tx) =>
      this.createTaskInTx(tx, {
        tenantId: effectiveTenantId,
        createdByUserId: input.principal.userId,
        dto: input.dto,
        ipAddress: input.ipAddress,
      }),
    );

    return this.getTaskDetail(input.principal, effectiveTenantId, taskId);
  }

  async assignTask(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    taskId: string;
    dto: AssignTaskDto;
    ipAddress: string | null;
  }): Promise<TaskDto> {
    const taskRecord = await this.runInTaskScope(input.tenantId, async (tx) => {
      const [row] = await tx.select().from(tasks).where(eq(tasks.id, input.taskId)).limit(1);
      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Task not found.');
      }
      return row;
    });

    await this.assertValidAssignee(taskRecord.tenantId, input.dto.assignedUserId);

    const outboxId = await this.runInTaskScope(taskRecord.tenantId, async (tx) => {
      await tx
        .update(tasks)
        .set({ assignedUserId: input.dto.assignedUserId, updatedAt: new Date() })
        .where(eq(tasks.id, taskRecord.id));

      await this.auditService.record(tx, {
        tenantId: taskRecord.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'tasks.assigned',
        entityType: 'task',
        entityId: taskRecord.id,
        beforeData: { assignedUserId: taskRecord.assignedUserId },
        afterData: { assignedUserId: input.dto.assignedUserId },
        ipAddress: input.ipAddress,
      });

      return this.outboxService.writeInTx(tx, {
        tenantId: taskRecord.tenantId,
        aggregateType: 'task',
        aggregateId: taskRecord.id,
        eventName: 'tasks.assigned',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          taskId: taskRecord.id,
          recipientUserId: input.dto.assignedUserId,
          title: taskRecord.title,
        },
      });
    });

    await this.outboxService.notifyRelayBestEffort(outboxId);
    return this.getTaskDetail(input.principal, taskRecord.tenantId, taskRecord.id);
  }

  async completeTask(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    taskId: string;
    dto: CompleteTaskDto;
    ipAddress: string | null;
  }): Promise<TaskDto> {
    const completeScope = input.principal.effectivePermissions.get('tasks.complete');
    const now = new Date();

    const scopedTenantId = await this.runInTaskScope(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, input.taskId))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Task not found.');
      }
      if (
        completeScope === 'OWN' &&
        existing.assignedUserId !== input.principal.userId &&
        existing.createdBy !== input.principal.userId
      ) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'You may only update status on tasks assigned to or created by you.',
        );
      }

      const nextStatus = input.dto.status;
      await tx
        .update(tasks)
        .set({
          status: nextStatus,
          completedAt: nextStatus === 'COMPLETED' ? now : existing.completedAt,
          updatedAt: now,
        })
        .where(eq(tasks.id, existing.id));

      if (input.dto.completionNote?.trim()) {
        await tx.insert(taskComments).values({
          tenantId: existing.tenantId,
          taskId: existing.id,
          authorUserId: input.principal.userId,
          body: input.dto.completionNote.trim(),
        });
      }

      await this.auditService.record(tx, {
        tenantId: existing.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: nextStatus === 'COMPLETED' ? 'tasks.completed' : 'tasks.updated',
        entityType: 'task',
        entityId: existing.id,
        beforeData: { status: existing.status },
        afterData: { status: nextStatus },
        ipAddress: input.ipAddress,
      });

      return existing.tenantId;
    });

    return this.getTaskDetail(input.principal, scopedTenantId, input.taskId);
  }

  async addComment(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    taskId: string;
    dto: CreateTaskCommentDto;
    ipAddress: string | null;
  }): Promise<TaskCommentDto> {
    const readScope = input.principal.effectivePermissions.get('tasks.read');

    return this.runInTaskScope(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, input.taskId))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Task not found.');
      }
      if (
        readScope === 'OWN' &&
        existing.assignedUserId !== input.principal.userId &&
        existing.createdBy !== input.principal.userId
      ) {
        throw new DomainException('PERMISSION_DENIED', 'Not authorized to comment on this task.');
      }

      const [comment] = await tx
        .insert(taskComments)
        .values({
          tenantId: existing.tenantId,
          taskId: existing.id,
          authorUserId: input.principal.userId,
          body: input.dto.body.trim(),
        })
        .returning();

      if (!comment) {
        throw new Error('Failed inserting task comment');
      }

      await this.auditService.record(tx, {
        tenantId: existing.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'tasks.updated',
        entityType: 'task',
        entityId: existing.id,
        afterData: { commentId: comment.id },
        ipAddress: input.ipAddress,
      });

      return {
        id: comment.id,
        taskId: comment.taskId,
        authorUserId: comment.authorUserId,
        authorName: input.principal.fullName,
        body: comment.body,
        createdAt: comment.createdAt.toISOString(),
      };
    });
  }

  private async assertValidAssignee(
    tenantId: string | null,
    assignedUserId: string,
  ): Promise<void> {
    await this.tenantDb.withPlatformScope(async (tx) => {
      const [assignee] = await tx
        .select({ id: users.id, status: users.status, isPlatformStaff: users.isPlatformStaff })
        .from(users)
        .where(eq(users.id, assignedUserId))
        .limit(1);

      if (!assignee || assignee.status !== 'ACTIVE' || !assignee.isPlatformStaff) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Task assignee must be an ACTIVE platform staff user.',
        );
      }

      if (tenantId) {
        const permitted = await hasStaffTenantAccess(tx, assignedUserId, tenantId);
        if (!permitted) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Assignee does not have direct or team access to this tenant.',
          );
        }
      }
    });
  }

  private async hydrateTasks(
    tx: OperixTx,
    rows: Array<typeof tasks.$inferSelect>,
  ): Promise<TaskDto[]> {
    if (rows.length === 0) return [];
    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.createdBy, r.assignedUserId])
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const taskIds = rows.map((r) => r.id);

    const [userRows, commentCounts] = await Promise.all([
      userIds.length > 0
        ? tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : Promise.resolve([]),
      tx
        .select({
          taskId: taskComments.taskId,
          total: sql<number>`COUNT(*)::int`,
        })
        .from(taskComments)
        .where(inArray(taskComments.taskId, taskIds))
        .groupBy(taskComments.taskId),
    ]);

    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));
    const countMap = new Map(commentCounts.map((c) => [c.taskId, Number(c.total)]));

    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      title: r.title,
      description: r.description,
      taskType: r.taskType as TaskType,
      priority: r.priority as PriorityLevel,
      status: r.status as TaskStatus,
      assignedUserId: r.assignedUserId,
      assignedUserName: r.assignedUserId ? (userMap.get(r.assignedUserId) ?? null) : null,
      createdBy: r.createdBy,
      createdByName: userMap.get(r.createdBy) ?? 'Staff',
      relatedEntityType: r.relatedEntityType,
      relatedEntityId: r.relatedEntityId,
      dueAt: r.dueAt ? r.dueAt.toISOString() : null,
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      commentsCount: countMap.get(r.id) ?? 0,
    }));
  }
}
