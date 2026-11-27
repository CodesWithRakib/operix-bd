import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AUTOMATION_EXECUTION_QUEUE, AUTOMATION_MAX_DEPTH } from '@operix/config';
import {
  checkAutomationLoopDepth,
  evaluateWorkflowConditions,
  type AutomationRunStatus,
  type RetryWorkflowRunDto,
  type WorkflowDefinitionDto,
  type WorkflowRunDetailDto,
  type WorkflowRunDto,
  type WorkflowRunsQueryDto,
} from '@operix/contracts';
import { and, count, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  automationRuns,
  automationRunSteps,
  automationVersions,
  automationWorkflows,
  clientApprovals,
  conversations,
  conversationTags,
  tasks,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class WorkflowRunnerService {
  private readonly logger = new Logger(WorkflowRunnerService.name);

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  async listRuns(
    tenantId: string,
    query: WorkflowRunsQueryDto,
  ): Promise<PaginatedResult<WorkflowRunDto>> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const conds: SQL[] = [eq(automationRuns.tenantId, tenantId)];
      if (query.status) {
        conds.push(eq(automationRuns.status, query.status));
      }
      if (query.workflowId) {
        conds.push(eq(automationVersions.workflowId, query.workflowId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        conds.push(
          or(
            ilike(automationWorkflows.name, pattern),
            ilike(automationRuns.errorMessage, pattern),
          )!,
        );
      }

      const [{ total }] = (await tx
        .select({ total: count() })
        .from(automationRuns)
        .innerJoin(
          automationVersions,
          eq(automationVersions.id, automationRuns.workflowVersionId),
        )
        .innerJoin(
          automationWorkflows,
          eq(automationWorkflows.id, automationVersions.workflowId),
        )
        .where(and(...conds))) as [{ total: number }];

      const offset = (query.page - 1) * query.limit;
      const orderExprs = resolveSortOrder(
        {
          workflowName: automationWorkflows.name,
          status: automationRuns.status,
          depth: automationRuns.depth,
          startedAt: automationRuns.startedAt,
          finishedAt: automationRuns.finishedAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(automationRuns.startedAt),
      );

      const rows = await tx
        .select({
          run: automationRuns,
          versionNumber: automationVersions.version,
          workflowId: automationWorkflows.id,
          workflowName: automationWorkflows.name,
        })
        .from(automationRuns)
        .innerJoin(
          automationVersions,
          eq(automationVersions.id, automationRuns.workflowVersionId),
        )
        .innerJoin(
          automationWorkflows,
          eq(automationWorkflows.id, automationVersions.workflowId),
        )
        .where(and(...conds))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items: WorkflowRunDto[] = rows.map((r) => ({
        id: r.run.id,
        tenantId: r.run.tenantId,
        workflowId: r.workflowId,
        workflowName: r.workflowName,
        workflowVersionId: r.run.workflowVersionId,
        versionNumber: r.versionNumber,
        triggerEventId: r.run.triggerEventId,
        depth: r.run.depth,
        status: r.run.status as AutomationRunStatus,
        inputSnapshot: r.run.inputSnapshot,
        errorMessage: r.run.errorMessage,
        startedAt: r.run.startedAt.toISOString(),
        finishedAt: r.run.finishedAt ? r.run.finishedAt.toISOString() : null,
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total: Number(total),
        totalPages: Math.max(1, Math.ceil(Number(total) / query.limit)),
      });
    });
  }

  async getRunDetail(tenantId: string, runId: string): Promise<WorkflowRunDetailDto> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select({
          run: automationRuns,
          versionNumber: automationVersions.version,
          workflowId: automationWorkflows.id,
          workflowName: automationWorkflows.name,
        })
        .from(automationRuns)
        .innerJoin(
          automationVersions,
          eq(automationVersions.id, automationRuns.workflowVersionId),
        )
        .innerJoin(
          automationWorkflows,
          eq(automationWorkflows.id, automationVersions.workflowId),
        )
        .where(and(eq(automationRuns.tenantId, tenantId), eq(automationRuns.id, runId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Automation run not found.');
      }

      const steps = await tx
        .select()
        .from(automationRunSteps)
        .where(
          and(
            eq(automationRunSteps.tenantId, tenantId),
            eq(automationRunSteps.runId, runId),
          ),
        )
        .orderBy(automationRunSteps.stepIndex);

      return {
        run: {
          id: row.run.id,
          tenantId: row.run.tenantId,
          workflowId: row.workflowId,
          workflowName: row.workflowName,
          workflowVersionId: row.run.workflowVersionId,
          versionNumber: row.versionNumber,
          triggerEventId: row.run.triggerEventId,
          depth: row.run.depth,
          status: row.run.status as AutomationRunStatus,
          inputSnapshot: row.run.inputSnapshot,
          errorMessage: row.run.errorMessage,
          startedAt: row.run.startedAt.toISOString(),
          finishedAt: row.run.finishedAt ? row.run.finishedAt.toISOString() : null,
        },
        steps: steps.map((s) => ({
          id: s.id,
          runId: s.runId,
          stepIndex: s.stepIndex,
          actionType: s.actionType,
          status: s.status,
          outputSnapshot: s.outputSnapshot,
          errorMessage: s.errorMessage,
          executedAt: s.executedAt.toISOString(),
        })),
      };
    });
  }

  /**
   * Executes matching enabled workflows deterministically, enforcing max recursion depth <= 5 (TEST-091).
   */
  async evaluateAndRunForEvent(input: {
    tenantId: string;
    triggerEvent: string;
    triggerEventId?: string;
    payload: Record<string, unknown>;
    depth?: number;
    simulateStepFailure?: boolean;
    actorUserId?: string | null;
  }): Promise<{
    abortedLoopGuard: boolean;
    maxDepth: number;
    executedRunIds: string[];
  }> {
    const depth = input.depth ?? 1;
    const loopCheck = checkAutomationLoopDepth(depth);
    if (!loopCheck.allowed) {
      this.logger.warn(
        { tenantId: input.tenantId, triggerEvent: input.triggerEvent, depth },
        'LOOP_GUARD_ABORT: automation depth exceeds maximum limit',
      );
      await this.tenantDb.withTenant(input.tenantId, async (tx) => {
        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.actorUserId ?? null,
          actorType: 'SYSTEM_WORKER',
          action: 'automation.loop_guard_aborted',
          entityType: 'automation_workflow',
          entityId: input.triggerEventId ?? randomUUID(),
          afterData: {
            reasonCode: 'LOOP_GUARD_ABORT',
            triggerEvent: input.triggerEvent,
            depth,
            maxDepth: AUTOMATION_MAX_DEPTH,
          },
        });
      });
      return {
        abortedLoopGuard: true,
        maxDepth: AUTOMATION_MAX_DEPTH,
        executedRunIds: [],
      };
    }

    const triggerEventId = input.triggerEventId ?? randomUUID();

    const executedRunIds = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const candidates = await tx
        .select({
          workflow: automationWorkflows,
          version: automationVersions,
        })
        .from(automationWorkflows)
        .innerJoin(
          automationVersions,
          eq(automationVersions.id, automationWorkflows.activeVersionId),
        )
        .where(
          and(
            eq(automationWorkflows.tenantId, input.tenantId),
            eq(automationWorkflows.triggerEvent, input.triggerEvent),
            eq(automationWorkflows.isEnabled, true),
            eq(automationVersions.status, 'ACTIVE'),
          ),
        );

      const ids: string[] = [];

      for (const candidate of candidates) {
        const definition = candidate.version.definitionJson as WorkflowDefinitionDto;
        if (!evaluateWorkflowConditions(definition, input.payload)) {
          continue;
        }

        const [run] = await tx
          .insert(automationRuns)
          .values({
            tenantId: input.tenantId,
            workflowVersionId: candidate.version.id,
            triggerEventId,
            depth,
            status: 'RUNNING',
            inputSnapshot: input.payload,
          })
          .returning({ id: automationRuns.id });
        if (!run) continue;
        ids.push(run.id);

        let failedReason: string | null = null;

        for (let i = 0; i < definition.actions.length; i++) {
          const action = definition.actions[i]!;
          try {
            if (input.simulateStepFailure && i === definition.actions.length - 1) {
              throw new Error('Simulated downstream step error for DLQ retry testing');
            }
            const outSnapshot = await this.executeActionStepInTx(tx, {
              tenantId: input.tenantId,
              runId: run.id,
              actionType: action.type,
              config: action.config,
              payload: input.payload,
              actorUserId: input.actorUserId ?? candidate.workflow.createdBy,
            });
            await tx.insert(automationRunSteps).values({
              tenantId: input.tenantId,
              runId: run.id,
              stepIndex: i,
              actionType: action.type,
              status: 'SUCCEEDED',
              outputSnapshot: outSnapshot,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            failedReason = msg;
            await tx.insert(automationRunSteps).values({
              tenantId: input.tenantId,
              runId: run.id,
              stepIndex: i,
              actionType: action.type,
              status: 'FAILED',
              errorMessage: msg,
            });
            break;
          }
        }

        await tx
          .update(automationRuns)
          .set({
            status: failedReason ? 'DEAD_LETTERED' : 'SUCCEEDED',
            errorMessage: failedReason,
            finishedAt: new Date(),
          })
          .where(eq(automationRuns.id, run.id));

        if (failedReason) {
          const outboxId = await this.outboxService.writeInTx(tx, {
            tenantId: input.tenantId,
            aggregateType: 'automation_run',
            aggregateId: run.id,
            eventName: 'automation.run_failed',
            payload: {
              runId: run.id,
              workflowId: candidate.workflow.id,
              errorMessage: failedReason,
            },
          });
          await this.outboxService.notifyRelayBestEffort(outboxId);
        }
      }

      return ids;
    });

    return {
      abortedLoopGuard: false,
      maxDepth: AUTOMATION_MAX_DEPTH,
      executedRunIds,
    };
  }

  async retryRun(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    runId: string;
    dto: RetryWorkflowRunDto;
    ipAddress: string | null;
  }): Promise<WorkflowRunDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [row] = await tx
        .select({
          run: automationRuns,
          version: automationVersions,
          workflowId: automationWorkflows.id,
        })
        .from(automationRuns)
        .innerJoin(automationVersions, eq(automationVersions.id, automationRuns.workflowVersionId))
        .innerJoin(automationWorkflows, eq(automationWorkflows.id, automationVersions.workflowId))
        .where(and(eq(automationRuns.tenantId, input.tenantId), eq(automationRuns.id, input.runId)))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Automation run not found.');
      }
      if (row.run.status !== 'FAILED' && row.run.status !== 'DEAD_LETTERED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Only FAILED or DEAD_LETTERED automation runs can be retried (current: ${row.run.status}).`,
        );
      }

      const existingSteps = await tx
        .select()
        .from(automationRunSteps)
        .where(
          and(
            eq(automationRunSteps.tenantId, input.tenantId),
            eq(automationRunSteps.runId, row.run.id),
          ),
        )
        .orderBy(automationRunSteps.stepIndex);

      const failedSteps = existingSteps.filter((s) => s.status === 'FAILED');
      const def = row.version.definitionJson as WorkflowDefinitionDto;

      for (const step of failedSteps) {
        const action = def.actions[step.stepIndex] ?? {
          type: step.actionType,
          config: {},
        };
        const outSnapshot = await this.executeActionStepInTx(tx, {
          tenantId: input.tenantId,
          runId: row.run.id,
          actionType: action.type,
          config: action.config,
          payload: row.run.inputSnapshot,
          actorUserId: input.principal.userId,
        });

        await tx
          .update(automationRunSteps)
          .set({
            status: 'SUCCEEDED',
            outputSnapshot: { ...outSnapshot, retriedAt: new Date().toISOString() },
            errorMessage: null,
            executedAt: new Date(),
          })
          .where(eq(automationRunSteps.id, step.id));
      }

      await tx
        .update(automationRuns)
        .set({
          status: 'SUCCEEDED',
          errorMessage: null,
          finishedAt: new Date(),
        })
        .where(eq(automationRuns.id, row.run.id));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'automation.run_retried',
        entityType: 'automation_run',
        entityId: row.run.id,
        beforeData: { status: row.run.status },
        afterData: { status: 'SUCCEEDED', retriedSteps: failedSteps.length },
        reason: input.dto.reason ?? 'Manual dead-letter run retry',
        ipAddress: input.ipAddress,
      });
    });

    return this.getRunDetail(input.tenantId, input.runId);
  }

  private async executeActionStepInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      runId: string;
      actionType: string;
      config: Record<string, unknown>;
      payload: Record<string, unknown>;
      actorUserId: string;
    },
  ): Promise<Record<string, unknown>> {
    const conversationId =
      typeof input.payload.conversationId === 'string' ? input.payload.conversationId : null;

    if (input.actionType === 'ADD_TAG') {
      const tag = typeof input.config.tag === 'string' ? input.config.tag.trim().toLowerCase() : '';
      if (!tag) {
        throw new Error('ADD_TAG action requires config.tag');
      }
      if (conversationId) {
        const [conv] = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(eq(conversations.tenantId, input.tenantId), eq(conversations.id, conversationId)))
          .limit(1);
        if (conv) {
          await tx
            .insert(conversationTags)
            .values({
              tenantId: input.tenantId,
              conversationId,
              tag,
              addedBy: input.actorUserId,
            })
            .onConflictDoNothing();
        }
      }
      return { applied: true, tag, conversationId };
    }

    if (input.actionType === 'REQUEST_APPROVAL') {
      const [approval] = await tx
        .insert(clientApprovals)
        .values({
          tenantId: input.tenantId,
          entityType: 'automation_run',
          entityId: input.runId,
          approvalType: 'AUTOMATION_REVIEW',
          status: 'PENDING',
          requestedBy: input.actorUserId,
          payloadSnapshot: {
            summary: input.config.summary ?? 'Workflow approval request',
          },
        })
        .returning({ id: clientApprovals.id });
      return { approvalId: approval?.id ?? null };
    }

    let createdTaskId: string | null = null;
    if (input.actionType === 'CREATE_FOLLOWUP' || input.actionType === 'ASSIGN_TASK') {
      const note =
        typeof input.config.note === 'string' && input.config.note.trim().length > 0
          ? input.config.note.trim()
          : `Automated ${input.actionType.toLowerCase()} task`;
      const assigneeId =
        typeof input.config.assignedUserId === 'string' ? input.config.assignedUserId : null;
      const [createdTask] = await tx
        .insert(tasks)
        .values({
          tenantId: input.tenantId,
          title: note.slice(0, 190),
          description: note,
          taskType: input.actionType === 'CREATE_FOLLOWUP' ? 'FOLLOW_UP' : 'GENERAL',
          priority: 'NORMAL',
          status: 'OPEN',
          assignedUserId: assigneeId,
          createdBy: input.actorUserId,
          relatedEntityType: conversationId ? 'conversation' : null,
          relatedEntityId: conversationId,
        })
        .returning({ id: tasks.id });
      createdTaskId = createdTask?.id ?? null;
    }

    const outboxId = await this.outboxService.writeInTx(tx, {
      tenantId: input.tenantId,
      aggregateType: 'automation_run',
      aggregateId: input.runId,
      eventName: `automation.action.${input.actionType.toLowerCase()}`,
      queueName: AUTOMATION_EXECUTION_QUEUE,
      payload: {
        actionType: input.actionType,
        config: input.config,
        taskId: createdTaskId,
        contextSummary: {
          conversationId,
          orderId: typeof input.payload.orderId === 'string' ? input.payload.orderId : null,
        },
      },
    });

    return {
      dispatched: true,
      outboxId,
      taskId: createdTaskId,
      actionType: input.actionType,
      note: typeof input.config.note === 'string' ? input.config.note : null,
    };
  }
}
