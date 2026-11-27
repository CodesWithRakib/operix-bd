import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  NOTIFICATIONS_QUEUE,
} from '@operix/config';
import {
  REALTIME_EVENTS,
  type AcknowledgeQaReviewDto,
  type CreateQaTemplateDto,
  type PublishChecklistVersionDto,
  type QaChecklistCriterionDto,
  type QaChecklistDto,
  type QaReviewDetailDto,
  type QaReviewDto,
  type QaReviewItemDto,
  type QaReviewsQueryDto,
  type QaReviewTarget,
  type QaSampleCandidateDto,
  type QaSeverity,
  type QaSlaReportDto,
  type QaSourceSnapshotDto,
  type QaTemplateDto,
  type QaTemplatesQueryDto,
  type RunQaSamplingDto,
  type SubmitQaReviewDto,
  validateChecklistWeightTotal,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  conversations,
  customers,
  employees,
  internalNotes,
  messages,
  orderItems,
  orders,
  qaChecklists,
  qaReviewItems,
  qaReviews,
  qaTemplates,
  tasks,
  teamMembers,
  teams,
  users,
  verificationAttempts,
  verificationTasks,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { TasksService } from '../tasks/tasks.service.js';
import { SlaClockService } from './sla-clock.service.js';

@Injectable()
export class QaService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Inject(SlaClockService) private readonly slaClockService: SlaClockService,
  ) {}

  private async runTemplateScope<T>(
    tenantId: string | null,
    fn: (tx: OperixTx) => Promise<T>,
  ): Promise<T> {
    if (tenantId) {
      return this.tenantDb.withTenant(tenantId, fn);
    }
    return this.tenantDb.withPlatformScope(fn);
  }

  private toChecklistDto(row: typeof qaChecklists.$inferSelect): QaChecklistDto {
    return {
      id: row.id,
      tenantId: row.tenantId,
      templateId: row.templateId,
      version: row.version,
      criteria: row.criteria as QaChecklistCriterionDto[],
      passThreshold: row.passThreshold,
      isPublished: row.isPublished,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async resolveTeamMemberUserIds(leadUserId: string): Promise<string[]> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const teamRows = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(and(eq(teams.leadUserId, leadUserId), eq(teams.isActive, true)));

      if (teamRows.length === 0) {
        return [leadUserId];
      }

      const memberRows = await tx
        .select({ userId: employees.userId })
        .from(teamMembers)
        .innerJoin(employees, eq(employees.id, teamMembers.employeeId))
        .where(
          inArray(
            teamMembers.teamId,
            teamRows.map((t) => t.id),
          ),
        );

      return Array.from(new Set([leadUserId, ...memberRows.map((m) => m.userId)]));
    });
  }

  async listTemplates(
    tenantId: string | null,
    query: QaTemplatesQueryDto,
  ): Promise<PaginatedResult<QaTemplateDto>> {
    const offset = (query.page - 1) * query.limit;
    return this.runTemplateScope(tenantId, async (tx) => {
      const filters: SQL[] = [];
      if (tenantId) {
        filters.push(eq(qaTemplates.tenantId, tenantId));
      } else {
        filters.push(isNull(qaTemplates.tenantId));
      }
      if (query.reviewTarget) filters.push(eq(qaTemplates.reviewTarget, query.reviewTarget));
      if (query.activeOnly) filters.push(eq(qaTemplates.isActive, true));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(ilike(qaTemplates.name, pattern));
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(qaTemplates)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          name: qaTemplates.name,
          reviewTarget: qaTemplates.reviewTarget,
          isActive: qaTemplates.isActive,
          updatedAt: qaTemplates.updatedAt,
          createdAt: qaTemplates.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(qaTemplates.updatedAt),
      );

      const templateRows = await tx
        .select()
        .from(qaTemplates)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      if (templateRows.length === 0) {
        return new PaginatedResult([], {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        });
      }

      const versionsRows = await tx
        .select()
        .from(qaChecklists)
        .where(
          inArray(
            qaChecklists.templateId,
            templateRows.map((t) => t.id),
          ),
        )
        .orderBy(desc(qaChecklists.version));

      const versionsByTemplate = new Map<string, QaChecklistDto[]>();
      for (const ver of versionsRows) {
        const list = versionsByTemplate.get(ver.templateId) ?? [];
        list.push(this.toChecklistDto(ver));
        versionsByTemplate.set(ver.templateId, list);
      }

      const items: QaTemplateDto[] = templateRows.map((tpl) => {
        const versions = versionsByTemplate.get(tpl.id) ?? [];
        return {
          id: tpl.id,
          tenantId: tpl.tenantId,
          name: tpl.name,
          reviewTarget: tpl.reviewTarget as QaReviewTarget,
          isActive: tpl.isActive,
          createdBy: tpl.createdBy,
          createdAt: tpl.createdAt.toISOString(),
          updatedAt: tpl.updatedAt.toISOString(),
          latestChecklist: versions[0] ?? null,
          versions,
        };
      });

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async createTemplate(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    dto: CreateQaTemplateDto;
    ipAddress: string | null;
  }): Promise<QaTemplateDto> {
    if (!validateChecklistWeightTotal(input.dto.criteria)) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Checklist criteria maxScore sum must equal 100.',
      );
    }

    const effectiveTenantId = input.dto.globalScope ? null : input.tenantId;
    if (!effectiveTenantId && !input.principal.isPlatformStaff) {
      throw new DomainException('PERMISSION_DENIED', 'Only platform staff can create global templates.');
    }

    return this.runTemplateScope(effectiveTenantId, async (tx) => {
      const [template] = await tx
        .insert(qaTemplates)
        .values({
          tenantId: effectiveTenantId,
          name: input.dto.name.trim(),
          reviewTarget: input.dto.reviewTarget,
          isActive: true,
          createdBy: input.principal.userId,
        })
        .returning();

      if (!template) throw new Error('Failed creating QA template');

      const [checklist] = await tx
        .insert(qaChecklists)
        .values({
          tenantId: effectiveTenantId,
          templateId: template.id,
          version: 1,
          criteria: input.dto.criteria,
          passThreshold: input.dto.passThreshold,
          isPublished: input.dto.publishImmediately,
        })
        .returning();

      if (!checklist) throw new Error('Failed creating initial QA checklist version');

      await this.auditService.record(tx, {
        tenantId: effectiveTenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: input.dto.publishImmediately ? 'qa.template_published' : 'qa.template_created',
        entityType: 'qa_template',
        entityId: template.id,
        afterData: {
          checklistId: checklist.id,
          version: checklist.version,
          isPublished: checklist.isPublished,
          passThreshold: checklist.passThreshold,
        },
        ipAddress: input.ipAddress,
      });

      const verDto = this.toChecklistDto(checklist);
      return {
        id: template.id,
        tenantId: template.tenantId,
        name: template.name,
        reviewTarget: template.reviewTarget as QaReviewTarget,
        isActive: template.isActive,
        createdBy: template.createdBy,
        createdAt: template.createdAt.toISOString(),
        updatedAt: template.updatedAt.toISOString(),
        latestChecklist: verDto,
        versions: [verDto],
      };
    });
  }

  async publishNewChecklistVersion(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string | null;
    templateId: string;
    dto: PublishChecklistVersionDto;
    ipAddress: string | null;
  }): Promise<QaChecklistDto> {
    if (!validateChecklistWeightTotal(input.dto.criteria)) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Checklist criteria maxScore sum must equal 100.',
      );
    }

    return this.runTemplateScope(input.tenantId, async (tx) => {
      const [template] = await tx
        .select()
        .from(qaTemplates)
        .where(eq(qaTemplates.id, input.templateId))
        .limit(1);

      if (!template) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'QA template not found.');
      }

      const [latest] = await tx
        .select()
        .from(qaChecklists)
        .where(eq(qaChecklists.templateId, template.id))
        .orderBy(desc(qaChecklists.version))
        .limit(1);

      if (latest && !latest.isPublished) {
        // Un-published draft can be updated until frozen via isPublished = true
        const [updatedDraft] = await tx
          .update(qaChecklists)
          .set({
            criteria: input.dto.criteria,
            passThreshold: input.dto.passThreshold,
            isPublished: input.dto.publish,
          })
          .where(eq(qaChecklists.id, latest.id))
          .returning();

        await tx
          .update(qaTemplates)
          .set({ updatedAt: new Date() })
          .where(eq(qaTemplates.id, template.id));

        await this.auditService.record(tx, {
          tenantId: template.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: input.dto.publish ? 'qa.template_published' : 'qa.template_updated',
          entityType: 'qa_checklist',
          entityId: latest.id,
          afterData: {
            templateId: template.id,
            version: latest.version,
            isPublished: input.dto.publish,
          },
          ipAddress: input.ipAddress,
        });

        return this.toChecklistDto(updatedDraft!);
      }

      // Previous version is already published -> immutable; create version + 1
      const nextVersion = (latest?.version ?? 0) + 1;
      const [createdVersion] = await tx
        .insert(qaChecklists)
        .values({
          tenantId: template.tenantId,
          templateId: template.id,
          version: nextVersion,
          criteria: input.dto.criteria,
          passThreshold: input.dto.passThreshold,
          isPublished: input.dto.publish,
        })
        .returning();

      if (!createdVersion) throw new Error('Failed inserting new QA checklist version');

      await tx
        .update(qaTemplates)
        .set({ updatedAt: new Date() })
        .where(eq(qaTemplates.id, template.id));

      await this.auditService.record(tx, {
        tenantId: template.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'qa.template_published',
        entityType: 'qa_checklist',
        entityId: createdVersion.id,
        afterData: {
          templateId: template.id,
          version: nextVersion,
          isPublished: input.dto.publish,
        },
        ipAddress: input.ipAddress,
      });

      return this.toChecklistDto(createdVersion);
    });
  }

  /**
   * Mutating an existing published checklist in place is explicitly forbidden (`422`).
   */
  async assertChecklistMutableOrReject(
    tenantId: string | null,
    checklistId: string,
  ): Promise<void> {
    await this.runTemplateScope(tenantId, async (tx) => {
      const [row] = await tx
        .select({ isPublished: qaChecklists.isPublished })
        .from(qaChecklists)
        .where(eq(qaChecklists.id, checklistId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'QA checklist not found.');
      }
      if (row.isPublished) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Published QA checklists are immutable; publish a new version (version + 1) instead.',
        );
      }
    });
  }

  private async loadSourceSnapshotInTx(
    tx: OperixTx,
    tenantId: string,
    targetType: QaReviewTarget,
    targetId: string,
  ): Promise<{ reviewedUserId: string; snapshot: QaSourceSnapshotDto }> {
    if (targetType === 'CONVERSATION') {
      const [convo] = await tx
        .select({
          convo: conversations,
          customerName: customers.displayName,
        })
        .from(conversations)
        .leftJoin(customers, eq(customers.id, conversations.customerId))
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, targetId)))
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target conversation not found.');
      }

      const [msgRows, notesRows] = await Promise.all([
        tx
          .select({
            msg: messages,
            senderName: users.fullName,
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.sentByUserId))
          .where(and(eq(messages.tenantId, tenantId), eq(messages.conversationId, targetId)))
          .orderBy(asc(messages.createdAt))
          .limit(50),
        tx
          .select({
            note: internalNotes,
            authorName: users.fullName,
          })
          .from(internalNotes)
          .leftJoin(users, eq(users.id, internalNotes.authorUserId))
          .where(
            and(eq(internalNotes.tenantId, tenantId), eq(internalNotes.conversationId, targetId)),
          )
          .orderBy(asc(internalNotes.createdAt))
          .limit(20),
      ]);

      const latestAgentMsg = [...msgRows]
        .reverse()
        .find((m) => m.msg.senderType === 'AGENT' && m.msg.sentByUserId);
      const reviewedUserId =
        convo.convo.assignedUserId ?? latestAgentMsg?.msg.sentByUserId ?? null;

      if (!reviewedUserId) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Conversation has no attributed staff agent to review.',
        );
      }

      const timeline = [
        ...msgRows.map((m) => ({
          id: m.msg.id,
          actor:
            m.msg.senderType === 'CUSTOMER'
              ? convo.customerName ?? 'Customer'
              : m.senderName ?? m.msg.senderType,
          role: m.msg.senderType,
          body: m.msg.body ?? `[${m.msg.messageType}]`,
          createdAt: m.msg.createdAt.toISOString(),
        })),
        ...notesRows.map((n) => ({
          id: n.note.id,
          actor: n.authorName ?? 'Staff',
          role: 'INTERNAL_NOTE',
          body: n.note.body,
          createdAt: n.note.createdAt.toISOString(),
        })),
      ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      return {
        reviewedUserId,
        snapshot: {
          readOnly: true,
          targetType: 'CONVERSATION',
          targetId,
          title: `Conversation with ${convo.customerName ?? 'Customer'}`,
          summary: convo.convo.lastMessagePreview ?? 'No message preview',
          status: convo.convo.status,
          createdAt: convo.convo.createdAt.toISOString(),
          metadata: {
            priority: convo.convo.priority,
            externalThreadId: convo.convo.externalThreadId,
            firstResponseAt: convo.convo.firstResponseAt?.toISOString() ?? null,
            resolvedAt: convo.convo.resolvedAt?.toISOString() ?? null,
          },
          timeline,
        },
      };
    }

    if (targetType === 'ORDER') {
      const [ord] = await tx
        .select({
          order: orders,
          customerName: customers.displayName,
        })
        .from(orders)
        .leftJoin(customers, eq(customers.id, orders.customerId))
        .where(and(eq(orders.tenantId, tenantId), eq(orders.id, targetId)))
        .limit(1);

      if (!ord) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Target order not found.');
      }

      const items = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, targetId)));

      const reviewedUserId = ord.order.assignedUserId ?? ord.order.createdBy;
      return {
        reviewedUserId,
        snapshot: {
          readOnly: true,
          targetType: 'ORDER',
          targetId,
          title: `Order ${ord.order.orderNumber} (${ord.customerName ?? 'Customer'})`,
          summary: `${items.length} line item(s) · Total ${(ord.order.totalMinor / 100).toFixed(2)} BDT · ${ord.order.paymentMethod}`,
          status: ord.order.status,
          createdAt: ord.order.createdAt.toISOString(),
          metadata: {
            orderNumber: ord.order.orderNumber,
            paymentMethod: ord.order.paymentMethod,
            totalMinor: ord.order.totalMinor,
            codCollectibleMinor: ord.order.codCollectibleMinor,
            district: ord.order.shippingAddressSnapshot.district,
          },
          timeline: items.map((item) => ({
            id: item.id,
            actor: 'Order Item',
            role: item.skuSnapshot,
            body: `${item.productNameSnapshot} x${item.quantity} @ ${(item.unitPriceMinor / 100).toFixed(2)} BDT`,
            createdAt: ord.order.createdAt.toISOString(),
          })),
        },
      };
    }

    // COD_CALL
    const [vTask] = await tx
      .select({
        task: verificationTasks,
        orderNumber: orders.orderNumber,
        codMinor: orders.codCollectibleMinor,
      })
      .from(verificationTasks)
      .innerJoin(orders, eq(orders.id, verificationTasks.orderId))
      .where(and(eq(verificationTasks.tenantId, tenantId), eq(verificationTasks.id, targetId)))
      .limit(1);

    if (!vTask) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Target COD verification task not found.');
    }

    const attempts = await tx
      .select({
        attempt: verificationAttempts,
        actorName: users.fullName,
      })
      .from(verificationAttempts)
      .leftJoin(users, eq(users.id, verificationAttempts.actorUserId))
      .where(
        and(
          eq(verificationAttempts.tenantId, tenantId),
          eq(verificationAttempts.verificationTaskId, targetId),
        ),
      )
      .orderBy(asc(verificationAttempts.createdAt));

    const latestAttempt = attempts[attempts.length - 1];
    const reviewedUserId =
      vTask.task.assignedUserId ?? latestAttempt?.attempt.actorUserId ?? null;
    if (!reviewedUserId) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'COD verification task has no assigned agent or attempt actor.',
      );
    }

    return {
      reviewedUserId,
      snapshot: {
        readOnly: true,
        targetType: 'COD_CALL',
        targetId,
        title: `COD Verification · ${vTask.orderNumber}`,
        summary: `${vTask.task.attemptCount} attempt(s) · Collectible ${(vTask.codMinor / 100).toFixed(2)} BDT`,
        status: vTask.task.status,
        createdAt: vTask.task.createdAt.toISOString(),
        metadata: {
          orderNumber: vTask.orderNumber,
          attemptCount: vTask.task.attemptCount,
          codCollectibleMinor: vTask.codMinor,
        },
        timeline: attempts.map((a) => ({
          id: a.attempt.id,
          actor: a.actorName ?? 'Agent',
          role: a.attempt.outcome,
          body: a.attempt.notes ?? a.attempt.outcome,
          createdAt: a.attempt.createdAt.toISOString(),
        })),
      },
    };
  }

  async listSampleCandidates(
    tenantId: string,
    dto: RunQaSamplingDto,
  ): Promise<QaSampleCandidateDto[]> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const existingReviews = await tx
        .select({ targetType: qaReviews.targetType, targetId: qaReviews.targetId })
        .from(qaReviews)
        .where(eq(qaReviews.tenantId, tenantId));

      const reviewedSet = new Set(existingReviews.map((r) => `${r.targetType}:${r.targetId}`));
      const candidates: QaSampleCandidateDto[] = [];

      if (!dto.targetType || dto.targetType === 'CONVERSATION') {
        const convoRows = await tx
          .select({
            convo: conversations,
            customerName: customers.displayName,
            agentName: users.fullName,
          })
          .from(conversations)
          .leftJoin(customers, eq(customers.id, conversations.customerId))
          .leftJoin(users, eq(users.id, conversations.assignedUserId))
          .where(
            and(
              eq(conversations.tenantId, tenantId),
              inArray(conversations.status, ['RESOLVED', 'OPEN', 'PENDING']),
            ),
          )
          .orderBy(desc(conversations.updatedAt))
          .limit(dto.limit);

        for (const row of convoRows) {
          if (!row.convo.assignedUserId) continue;
          if (reviewedSet.has(`CONVERSATION:${row.convo.id}`)) continue;
          candidates.push({
            targetType: 'CONVERSATION',
            targetId: row.convo.id,
            reviewedUserId: row.convo.assignedUserId,
            reviewedUserName: row.agentName,
            title: `${row.customerName ?? 'Customer'} — ${row.convo.lastMessagePreview?.slice(0, 48) ?? 'Thread'}`,
            status: row.convo.status,
            occurredAt: (row.convo.resolvedAt ?? row.convo.updatedAt).toISOString(),
            priorityReason:
              row.convo.priority === 'URGENT' || row.convo.priority === 'HIGH'
                ? `High-priority (${row.convo.priority}) conversation sample`
                : 'Periodic conversation sampling queue',
          });
        }
      }

      if (!dto.targetType || dto.targetType === 'ORDER') {
        const orderRows = await tx
          .select({
            order: orders,
            agentName: users.fullName,
          })
          .from(orders)
          .leftJoin(users, eq(users.id, sql`COALESCE(${orders.assignedUserId}, ${orders.createdBy})`))
          .where(eq(orders.tenantId, tenantId))
          .orderBy(desc(orders.createdAt))
          .limit(dto.limit);

        for (const row of orderRows) {
          const reviewedUserId = row.order.assignedUserId ?? row.order.createdBy;
          if (reviewedSet.has(`ORDER:${row.order.id}`)) continue;
          candidates.push({
            targetType: 'ORDER',
            targetId: row.order.id,
            reviewedUserId,
            reviewedUserName: row.agentName,
            title: `Order ${row.order.orderNumber} (${(row.order.totalMinor / 100).toFixed(0)} BDT)`,
            status: row.order.status,
            occurredAt: row.order.createdAt.toISOString(),
            priorityReason:
              row.order.status === 'CANCELLED' || row.order.status === 'RETURNED'
                ? 'Exception order audit (100% sampling rule)'
                : 'Standard order QA check',
          });
        }
      }

      if (!dto.targetType || dto.targetType === 'COD_CALL') {
        const vRows = await tx
          .select({
            task: verificationTasks,
            orderNumber: orders.orderNumber,
            agentName: users.fullName,
          })
          .from(verificationTasks)
          .innerJoin(orders, eq(orders.id, verificationTasks.orderId))
          .leftJoin(users, eq(users.id, verificationTasks.assignedUserId))
          .where(eq(verificationTasks.tenantId, tenantId))
          .orderBy(desc(verificationTasks.updatedAt))
          .limit(dto.limit);

        for (const row of vRows) {
          if (!row.task.assignedUserId) continue;
          if (reviewedSet.has(`COD_CALL:${row.task.id}`)) continue;
          candidates.push({
            targetType: 'COD_CALL',
            targetId: row.task.id,
            reviewedUserId: row.task.assignedUserId,
            reviewedUserName: row.agentName,
            title: `COD Call · ${row.orderNumber}`,
            status: row.task.status,
            occurredAt: row.task.updatedAt.toISOString(),
            priorityReason:
              row.task.status === 'ESCALATED'
                ? 'Escalated COD call audit'
                : 'COD verification quality sample',
          });
        }
      }

      return candidates.slice(0, dto.limit);
    });
  }

  private async hydrateReviewList(
    tx: OperixTx,
    reviewRows: Array<{
      review: typeof qaReviews.$inferSelect;
      checklistVersion: number;
      passThreshold: number;
      templateName: string;
    }>,
    maskStaffIdentity: boolean,
  ): Promise<QaReviewDto[]> {
    if (reviewRows.length === 0) return [];

    const userIds = Array.from(
      new Set(
        reviewRows.flatMap((r) => [r.review.reviewedUserId, r.review.reviewerUserId]),
      ),
    );
    const taskIds = Array.from(
      new Set(
        reviewRows
          .map((r) => r.review.reworkTaskId)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const [userRows, taskRows] = await Promise.all([
      userIds.length > 0
        ? tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : Promise.resolve([]),
      taskIds.length > 0
        ? tx
            .select({ id: tasks.id, status: tasks.status })
            .from(tasks)
            .where(inArray(tasks.id, taskIds))
        : Promise.resolve([]),
    ]);

    const nameMap = new Map(userRows.map((u) => [u.id, u.fullName]));
    const taskStatusMap = new Map(taskRows.map((t) => [t.id, t.status]));

    return reviewRows.map(({ review, checklistVersion, passThreshold, templateName }) => ({
      id: review.id,
      tenantId: review.tenantId,
      checklistId: review.checklistId,
      checklistVersion,
      templateName,
      targetType: review.targetType as QaReviewTarget,
      targetId: review.targetId,
      reviewedUserId: review.reviewedUserId,
      reviewedUserName: maskStaffIdentity
        ? 'Operix Specialist'
        : (nameMap.get(review.reviewedUserId) ?? null),
      reviewerUserId: review.reviewerUserId,
      reviewerUserName: maskStaffIdentity
        ? 'Operix QA Team'
        : (nameMap.get(review.reviewerUserId) ?? null),
      totalScore: review.totalScore,
      passThreshold,
      passed: review.passed,
      severity: review.severity as QaSeverity,
      feedback: maskStaffIdentity ? null : review.feedback,
      reworkTaskId: maskStaffIdentity ? null : review.reworkTaskId,
      reworkTaskStatus:
        maskStaffIdentity || !review.reworkTaskId
          ? null
          : (taskStatusMap.get(review.reworkTaskId) ?? null),
      acknowledgedAt: review.acknowledgedAt ? review.acknowledgedAt.toISOString() : null,
      createdAt: review.createdAt.toISOString(),
    }));
  }

  async listReviews(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: QaReviewsQueryDto,
  ): Promise<PaginatedResult<QaReviewDto>> {
    const scope = principal.effectivePermissions.get('qa.reviews.read');
    let allowedUserIds: string[] | null = null;
    if (scope === 'OWN') {
      allowedUserIds = [principal.userId];
    } else if (scope === 'TEAM') {
      allowedUserIds = await this.resolveTeamMemberUserIds(principal.userId);
    }

    const offset = (query.page - 1) * query.limit;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(qaReviews.tenantId, tenantId)];
      if (allowedUserIds) {
        filters.push(inArray(qaReviews.reviewedUserId, allowedUserIds));
      } else if (query.reviewedUserId) {
        filters.push(eq(qaReviews.reviewedUserId, query.reviewedUserId));
      }
      if (query.targetType) filters.push(eq(qaReviews.targetType, query.targetType));
      if (query.passed !== undefined) filters.push(eq(qaReviews.passed, query.passed));
      if (query.severity) filters.push(eq(qaReviews.severity, query.severity));
      if (query.unacknowledgedOnly) filters.push(isNull(qaReviews.acknowledgedAt));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(ilike(qaTemplates.name, pattern), ilike(qaReviews.feedback, pattern))!,
        );
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(qaReviews)
        .innerJoin(qaChecklists, eq(qaChecklists.id, qaReviews.checklistId))
        .innerJoin(qaTemplates, eq(qaTemplates.id, qaChecklists.templateId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          templateName: qaTemplates.name,
          targetType: qaReviews.targetType,
          totalScore: qaReviews.totalScore,
          totalScorePercent: qaReviews.totalScore,
          passed: qaReviews.passed,
          severity: qaReviews.severity,
          createdAt: qaReviews.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(qaReviews.createdAt),
      );

      const rows = await tx
        .select({
          review: qaReviews,
          checklistVersion: qaChecklists.version,
          passThreshold: qaChecklists.passThreshold,
          templateName: qaTemplates.name,
        })
        .from(qaReviews)
        .innerJoin(qaChecklists, eq(qaChecklists.id, qaReviews.checklistId))
        .innerJoin(qaTemplates, eq(qaTemplates.id, qaChecklists.templateId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.hydrateReviewList(tx, rows, !principal.isPlatformStaff);
      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  async getReviewDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    reviewId: string,
  ): Promise<QaReviewDetailDto> {
    const scope = principal.effectivePermissions.get('qa.reviews.read');
    const teamUserIds =
      scope === 'TEAM' ? await this.resolveTeamMemberUserIds(principal.userId) : null;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select({
          review: qaReviews,
          checklist: qaChecklists,
          templateName: qaTemplates.name,
        })
        .from(qaReviews)
        .innerJoin(qaChecklists, eq(qaChecklists.id, qaReviews.checklistId))
        .innerJoin(qaTemplates, eq(qaTemplates.id, qaChecklists.templateId))
        .where(and(eq(qaReviews.tenantId, tenantId), eq(qaReviews.id, reviewId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'QA review not found.');
      }

      if (scope === 'OWN' && row.review.reviewedUserId !== principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'You may only inspect QA reviews assigned to your own work.',
        );
      }
      if (teamUserIds && !teamUserIds.includes(row.review.reviewedUserId)) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Review lies outside your assigned team members.',
        );
      }

      const [hydrated] = await this.hydrateReviewList(
        tx,
        [
          {
            review: row.review,
            checklistVersion: row.checklist.version,
            passThreshold: row.checklist.passThreshold,
            templateName: row.templateName,
          },
        ],
        !principal.isPlatformStaff,
      );

      const itemRows = await tx
        .select()
        .from(qaReviewItems)
        .where(
          and(eq(qaReviewItems.tenantId, tenantId), eq(qaReviewItems.reviewId, row.review.id)),
        );

      const labelByKey = new Map(
        (row.checklist.criteria as QaChecklistCriterionDto[]).map((c) => [c.key, c.label]),
      );

      const items: QaReviewItemDto[] = itemRows.map((i) => ({
        id: i.id,
        criterionKey: i.criterionKey,
        label: labelByKey.get(i.criterionKey),
        score: i.score,
        maxScore: i.maxScore,
        evidenceNote: !principal.isPlatformStaff ? null : i.evidenceNote,
      }));

      const { snapshot } = await this.loadSourceSnapshotInTx(
        tx,
        tenantId,
        row.review.targetType as QaReviewTarget,
        row.review.targetId,
      );

      if (!principal.isPlatformStaff) {
        snapshot.timeline = snapshot.timeline.filter(
          (t: { role: string }) => t.role !== 'INTERNAL_NOTE',
        );
      }

      return {
        review: hydrated!,
        checklist: this.toChecklistDto(row.checklist),
        items,
        sourceSnapshot: snapshot,
      };
    });
  }

  async submitReview(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: SubmitQaReviewDto;
    ipAddress: string | null;
  }): Promise<QaReviewDetailDto> {
    const submitted = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      // Allow platform-global OR tenant-owned published checklists
      const [checklist] = await tx
        .select({
          checklist: qaChecklists,
          reviewTarget: qaTemplates.reviewTarget,
          templateName: qaTemplates.name,
        })
        .from(qaChecklists)
        .innerJoin(qaTemplates, eq(qaTemplates.id, qaChecklists.templateId))
        .where(eq(qaChecklists.id, input.dto.checklistId))
        .limit(1);

      if (!checklist) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'QA checklist version not found.');
      }
      if (!checklist.checklist.isPublished) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Cannot submit a review against an unpublished draft checklist.',
        );
      }
      if (checklist.reviewTarget !== input.dto.targetType) {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Checklist targets ${checklist.reviewTarget}, not ${input.dto.targetType}.`,
        );
      }

      const criteria = checklist.checklist.criteria as QaChecklistCriterionDto[];
      const criterionByKey = new Map(criteria.map((c) => [c.key, c]));
      const seenKeys = new Set<string>();
      let totalScore = 0;

      for (const item of input.dto.items) {
        if (seenKeys.has(item.criterionKey)) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Duplicate criterion "${item.criterionKey}" in review submission.`,
          );
        }
        seenKeys.add(item.criterionKey);

        const def = criterionByKey.get(item.criterionKey);
        if (!def) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Criterion "${item.criterionKey}" does not exist on checklist version ${checklist.checklist.version}.`,
          );
        }
        if (item.score < 0 || item.score > def.maxScore) {
          throw new DomainException(
            'VALIDATION_ERROR',
            `Score for "${item.criterionKey}" must be between 0 and ${def.maxScore}.`,
          );
        }
        totalScore += item.score;
      }

      if (seenKeys.size !== criteria.length) {
        throw new DomainException(
          'VALIDATION_ERROR',
          `All ${criteria.length} checklist criteria must be scored.`,
        );
      }

      const { reviewedUserId } = await this.loadSourceSnapshotInTx(
        tx,
        input.tenantId,
        input.dto.targetType,
        input.dto.targetId,
      );

      if (reviewedUserId === input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'QA reviewers cannot review their own work.',
        );
      }

      const passed =
        totalScore >= checklist.checklist.passThreshold && input.dto.severity !== 'CRITICAL';

      let reworkTaskId: string | null = null;
      if (!passed || input.dto.createReworkTask) {
        reworkTaskId = await this.tasksService.createTaskInTx(tx, {
          tenantId: input.tenantId,
          createdByUserId: input.principal.userId,
          ipAddress: input.ipAddress,
          notifyEventName: REALTIME_EVENTS.QA_REVIEW_COACHING,
          dto: {
            title: `QA Coaching (${totalScore}/100): ${checklist.templateName}`,
            description:
              input.dto.feedback?.trim() ||
              `Review target ${input.dto.targetType} scored ${totalScore}/100 (pass threshold ${checklist.checklist.passThreshold}). Acknowledge review & address findings.`,
            taskType: 'QA_REWORK',
            priority:
              input.dto.severity === 'CRITICAL' || input.dto.severity === 'HIGH'
                ? 'URGENT'
                : 'HIGH',
            assignedUserId: reviewedUserId,
            relatedEntityType: 'qa_review_target',
            relatedEntityId: input.dto.targetId,
            dueAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
            internalOnly: false,
          },
        });
      }

      const [reviewRow] = await tx
        .insert(qaReviews)
        .values({
          tenantId: input.tenantId,
          checklistId: checklist.checklist.id,
          targetType: input.dto.targetType,
          targetId: input.dto.targetId,
          reviewedUserId,
          reviewerUserId: input.principal.userId,
          totalScore,
          passed,
          severity: input.dto.severity,
          feedback: input.dto.feedback?.trim() ?? null,
          reworkTaskId,
        })
        .returning();

      if (!reviewRow) throw new Error('Failed inserting QA review');

      await tx.insert(qaReviewItems).values(
        input.dto.items.map((item) => {
          const def = criterionByKey.get(item.criterionKey)!;
          return {
            tenantId: input.tenantId,
            reviewId: reviewRow.id,
            criterionKey: item.criterionKey,
            score: item.score,
            maxScore: def.maxScore,
            evidenceNote: item.evidenceNote?.trim() ?? null,
          };
        }),
      );

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'qa.review_submitted',
        entityType: 'qa_review',
        entityId: reviewRow.id,
        afterData: {
          checklistId: checklist.checklist.id,
          checklistVersion: checklist.checklist.version,
          targetType: input.dto.targetType,
          targetId: input.dto.targetId,
          reviewedUserId,
          totalScore,
          passed,
          severity: input.dto.severity,
          reworkTaskId,
        },
        ipAddress: input.ipAddress,
      });

      let outboxId: string | null = null;
      if (!passed) {
        outboxId = await this.outboxService.writeInTx(tx, {
          tenantId: input.tenantId,
          aggregateType: 'qa_review',
          aggregateId: reviewRow.id,
          eventName: REALTIME_EVENTS.QA_REVIEW_COACHING,
          queueName: NOTIFICATIONS_QUEUE,
          payload: {
            tenantId: input.tenantId,
            reviewId: reviewRow.id,
            recipientUserId: reviewedUserId,
            reworkTaskId,
            totalScore,
          },
        });
      }

      return { reviewId: reviewRow.id, reviewedUserId, passed, reworkTaskId, outboxId };
    });

    if (submitted.outboxId) {
      await this.outboxService.notifyRelayBestEffort(submitted.outboxId);
      await this.realtimeEmitter.emitToTenant(
        input.tenantId,
        REALTIME_EVENTS.QA_REVIEW_COACHING,
        {
          tenantId: input.tenantId,
          reviewId: submitted.reviewId,
          reviewedUserId: submitted.reviewedUserId,
          reworkTaskId: submitted.reworkTaskId,
        },
      );
    }

    return this.getReviewDetail(input.principal, input.tenantId, submitted.reviewId);
  }

  async acknowledgeReview(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    reviewId: string;
    dto: AcknowledgeQaReviewDto;
    ipAddress: string | null;
  }): Promise<QaReviewDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(qaReviews)
        .where(and(eq(qaReviews.tenantId, input.tenantId), eq(qaReviews.id, input.reviewId)))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'QA review not found.');
      }

      if (existing.reviewedUserId !== input.principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Only the reviewed employee may acknowledge this QA review.',
        );
      }

      if (existing.acknowledgedAt) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'QA review has already been acknowledged.',
        );
      }

      const now = new Date();
      await tx
        .update(qaReviews)
        .set({ acknowledgedAt: now })
        .where(and(eq(qaReviews.id, existing.id), eq(qaReviews.tenantId, input.tenantId)));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'qa.review_acknowledged',
        entityType: 'qa_review',
        entityId: existing.id,
        afterData: {
          acknowledgedAt: now.toISOString(),
          comment: input.dto.comment?.trim() ?? null,
        },
        reason: input.dto.comment?.trim() ?? null,
        ipAddress: input.ipAddress,
      });
    });

    const detail = await this.getReviewDetail(input.principal, input.tenantId, input.reviewId);
    return detail.review;
  }

  async getQualitySlaReport(
    principal: AuthenticatedPrincipal,
    tenantId: string,
  ): Promise<QaSlaReportDto> {
    const scope = principal.effectivePermissions.get('qa.reviews.read');
    const teamUserIds =
      scope === 'TEAM' ? await this.resolveTeamMemberUserIds(principal.userId) : null;

    const [qaData, slaMonitor] = await Promise.all([
      this.tenantDb.withTenant(tenantId, async (tx) => {
        const filters = [eq(qaReviews.tenantId, tenantId)];
        if (scope === 'OWN') filters.push(eq(qaReviews.reviewedUserId, principal.userId));
        if (teamUserIds) filters.push(inArray(qaReviews.reviewedUserId, teamUserIds));

        const reviewRows = await tx
          .select()
          .from(qaReviews)
          .where(and(...filters));

        if (reviewRows.length === 0) {
          return {
            reviews: [] as Array<typeof qaReviews.$inferSelect>,
            items: [] as Array<typeof qaReviewItems.$inferSelect>,
            userNames: new Map<string, string>(),
          };
        }

        const itemRows = await tx
          .select()
          .from(qaReviewItems)
          .where(
            and(
              eq(qaReviewItems.tenantId, tenantId),
              inArray(
                qaReviewItems.reviewId,
                reviewRows.map((r) => r.id),
              ),
            ),
          );

        const userRows = await tx
          .select({ id: users.id, fullName: users.fullName })
          .from(users)
          .where(
            inArray(
              users.id,
              Array.from(new Set(reviewRows.map((r) => r.reviewedUserId))),
            ),
          );

        return {
          reviews: reviewRows,
          items: itemRows,
          userNames: new Map(userRows.map((u) => [u.id, u.fullName])),
        };
      }),
      this.slaClockService.listMonitorStatus(tenantId),
    ]);

    const totalReviews = qaData.reviews.length;
    const passedReviews = qaData.reviews.filter((r) => r.passed).length;
    const failedReviews = totalReviews - passedReviews;
    const avgScore =
      totalReviews > 0
        ? Math.round(qaData.reviews.reduce((s, r) => s + r.totalScore, 0) / totalReviews)
        : 0;
    const pendingAcknowledgments = qaData.reviews.filter((r) => !r.acknowledgedAt).length;

    const deductionMap = new Map<string, { points: number; count: number }>();
    for (const item of qaData.items) {
      const deducted = Math.max(0, item.maxScore - item.score);
      if (deducted === 0) continue;
      const cur = deductionMap.get(item.criterionKey) ?? { points: 0, count: 0 };
      cur.points += deducted;
      cur.count += 1;
      deductionMap.set(item.criterionKey, cur);
    }

    const topDeductions = Array.from(deductionMap.entries())
      .map(([criterionKey, stat]) => ({
        criterionKey,
        totalDeductedPoints: stat.points,
        occurrences: stat.count,
      }))
      .sort((a, b) => b.totalDeductedPoints - a.totalDeductedPoints)
      .slice(0, 8);

    const agentMap = new Map<
      string,
      { totalScore: number; count: number; reworkCount: number; ackCount: number }
    >();
    for (const rev of qaData.reviews) {
      const cur = agentMap.get(rev.reviewedUserId) ?? {
        totalScore: 0,
        count: 0,
        reworkCount: 0,
        ackCount: 0,
      };
      cur.totalScore += rev.totalScore;
      cur.count += 1;
      if (rev.reworkTaskId) cur.reworkCount += 1;
      if (rev.acknowledgedAt) cur.ackCount += 1;
      agentMap.set(rev.reviewedUserId, cur);
    }

    const agentTrends = Array.from(agentMap.entries()).map(([userId, stat], idx) => ({
      userId,
      userName: principal.isPlatformStaff
        ? (qaData.userNames.get(userId) ?? 'Staff')
        : `Specialist #${idx + 1}`,
      reviewCount: stat.count,
      averageScore: Math.round(stat.totalScore / stat.count),
      reworkCount: stat.reworkCount,
      acknowledgedCount: stat.ackCount,
    }));

    const totalTracked = slaMonitor.length;
    const metCount = slaMonitor.filter((m) => m.currentState === 'MET').length;
    const warningCount = slaMonitor.filter((m) => m.currentState === 'WARNING').length;
    const breachedCount = slaMonitor.filter((m) => m.currentState === 'BREACHED').length;
    const pausedCount = slaMonitor.filter((m) => m.currentState === 'PAUSED').length;
    const overriddenCount = slaMonitor.filter((m) => m.currentState === 'OVERRIDDEN').length;

    return {
      generatedAt: new Date().toISOString(),
      timezone: DEFAULT_TIMEZONE,
      qaSummary: {
        totalReviews,
        passedReviews,
        failedReviews,
        passRatePercent: totalReviews > 0 ? Math.round((passedReviews / totalReviews) * 100) : 0,
        averageScore: avgScore,
        pendingAcknowledgments,
      },
      topDeductions,
      agentTrends,
      slaSummary: {
        totalTracked,
        metCount,
        warningCount,
        breachedCount,
        pausedCount,
        overriddenCount,
        complianceRatePercent:
          totalTracked > 0
            ? Math.round(((totalTracked - breachedCount) / totalTracked) * 100)
            : 100,
      },
    };
  }
}
