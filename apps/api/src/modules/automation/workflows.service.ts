import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateWorkflowDto,
  ToggleWorkflowDto,
  UpdateWorkflowDto,
  WorkflowDefinitionDto,
  WorkflowDetailDto,
  WorkflowDto,
  WorkflowVersionStatus,
} from '@operix/contracts';
import { and, desc, eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { automationVersions, automationWorkflows } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class WorkflowsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listWorkflows(tenantId: string): Promise<WorkflowDto[]> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const workflows = await tx
        .select()
        .from(automationWorkflows)
        .where(eq(automationWorkflows.tenantId, tenantId))
        .orderBy(desc(automationWorkflows.updatedAt));

      if (workflows.length === 0) return [];

      const versions = await tx
        .select()
        .from(automationVersions)
        .where(eq(automationVersions.tenantId, tenantId))
        .orderBy(desc(automationVersions.version));

      const versionsByWorkflow = new Map<string, Array<typeof automationVersions.$inferSelect>>();
      for (const ver of versions) {
        const list = versionsByWorkflow.get(ver.workflowId) ?? [];
        list.push(ver);
        versionsByWorkflow.set(ver.workflowId, list);
      }

      return workflows.map((wf) => {
        const wfVersions = versionsByWorkflow.get(wf.id) ?? [];
        const latest = wfVersions[0];
        const activeVer = wfVersions.find((v) => v.id === wf.activeVersionId) ?? null;
        return {
          id: wf.id,
          tenantId: wf.tenantId,
          name: wf.name,
          triggerEvent: wf.triggerEvent,
          activeVersionId: wf.activeVersionId,
          activeVersion: activeVer?.version ?? null,
          latestVersion: latest?.version ?? 1,
          latestStatus: (latest?.status ?? 'DRAFT') as WorkflowVersionStatus,
          isEnabled: wf.isEnabled,
          createdBy: wf.createdBy,
          createdAt: wf.createdAt.toISOString(),
          updatedAt: wf.updatedAt.toISOString(),
        };
      });
    });
  }

  async getWorkflowDetail(tenantId: string, workflowId: string): Promise<WorkflowDetailDto> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [wf] = await tx
        .select()
        .from(automationWorkflows)
        .where(and(eq(automationWorkflows.tenantId, tenantId), eq(automationWorkflows.id, workflowId)))
        .limit(1);
      if (!wf) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Automation workflow not found.');
      }

      const versions = await tx
        .select()
        .from(automationVersions)
        .where(
          and(
            eq(automationVersions.tenantId, tenantId),
            eq(automationVersions.workflowId, workflowId),
          ),
        )
        .orderBy(desc(automationVersions.version));

      const latest = versions[0];
      const activeVer = versions.find((v) => v.id === wf.activeVersionId) ?? null;

      return {
        id: wf.id,
        tenantId: wf.tenantId,
        name: wf.name,
        triggerEvent: wf.triggerEvent,
        activeVersionId: wf.activeVersionId,
        activeVersion: activeVer?.version ?? null,
        latestVersion: latest?.version ?? 1,
        latestStatus: (latest?.status ?? 'DRAFT') as WorkflowVersionStatus,
        isEnabled: wf.isEnabled,
        createdBy: wf.createdBy,
        createdAt: wf.createdAt.toISOString(),
        updatedAt: wf.updatedAt.toISOString(),
        versions: versions.map((v) => ({
          id: v.id,
          workflowId: v.workflowId,
          version: v.version,
          definitionJson: v.definitionJson as WorkflowDefinitionDto,
          status: v.status as WorkflowVersionStatus,
          activatedBy: v.activatedBy,
          activatedAt: v.activatedAt ? v.activatedAt.toISOString() : null,
          createdAt: v.createdAt.toISOString(),
        })),
      };
    });
  }

  async createWorkflow(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateWorkflowDto;
    ipAddress: string | null;
  }): Promise<WorkflowDetailDto> {
    const workflowId = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [wf] = await tx
        .insert(automationWorkflows)
        .values({
          tenantId: input.tenantId,
          name: input.dto.name,
          triggerEvent: input.dto.triggerEvent,
          isEnabled: false,
          createdBy: input.principal.userId,
        })
        .returning({ id: automationWorkflows.id });
      if (!wf) throw new Error('Failed creating automation workflow');

      await tx.insert(automationVersions).values({
        tenantId: input.tenantId,
        workflowId: wf.id,
        version: 1,
        definitionJson: input.dto.definitionJson as unknown as Record<string, unknown>,
        status: 'DRAFT',
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'automation.workflow_created',
        entityType: 'automation_workflow',
        entityId: wf.id,
        afterData: { name: input.dto.name, triggerEvent: input.dto.triggerEvent, version: 1 },
        ipAddress: input.ipAddress,
      });

      return wf.id;
    });

    return this.getWorkflowDetail(input.tenantId, workflowId);
  }

  /**
   * Editing an ACTIVE/ARCHIVED version ID directly is strictly rejected (422) for immutability (TEST-093).
   */
  async rejectOrEditVersion(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    workflowId: string;
    versionId: string;
    dto: UpdateWorkflowDto;
    ipAddress: string | null;
  }): Promise<WorkflowDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [ver] = await tx
        .select()
        .from(automationVersions)
        .where(
          and(
            eq(automationVersions.tenantId, input.tenantId),
            eq(automationVersions.workflowId, input.workflowId),
            eq(automationVersions.id, input.versionId),
          ),
        )
        .limit(1);

      if (!ver) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Workflow version not found.');
      }
      if (ver.status !== 'DRAFT') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Workflow version v${ver.version} (${ver.status}) is immutable and cannot be edited directly. Clone a new draft version instead.`,
        );
      }

      if (input.dto.definitionJson) {
        await tx
          .update(automationVersions)
          .set({
            definitionJson: input.dto.definitionJson as unknown as Record<string, unknown>,
          })
          .where(eq(automationVersions.id, ver.id));
      }

      if (input.dto.name || input.dto.triggerEvent) {
        await tx
          .update(automationWorkflows)
          .set({
            ...(input.dto.name ? { name: input.dto.name } : {}),
            ...(input.dto.triggerEvent ? { triggerEvent: input.dto.triggerEvent } : {}),
            updatedAt: new Date(),
          })
          .where(eq(automationWorkflows.id, input.workflowId));
      }
    });

    return this.getWorkflowDetail(input.tenantId, input.workflowId);
  }

  /**
   * Updates draft version if latest is DRAFT, or clones latest into version + 1 DRAFT cleanly (REQ-091).
   */
  async updateWorkflowCloneDraft(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    workflowId: string;
    dto: UpdateWorkflowDto;
    ipAddress: string | null;
  }): Promise<WorkflowDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [wf] = await tx
        .select()
        .from(automationWorkflows)
        .where(
          and(
            eq(automationWorkflows.tenantId, input.tenantId),
            eq(automationWorkflows.id, input.workflowId),
          ),
        )
        .limit(1);
      if (!wf) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Automation workflow not found.');
      }

      const [latest] = await tx
        .select()
        .from(automationVersions)
        .where(
          and(
            eq(automationVersions.tenantId, input.tenantId),
            eq(automationVersions.workflowId, wf.id),
          ),
        )
        .orderBy(desc(automationVersions.version))
        .limit(1);

      if (!latest) {
        throw new Error('Workflow has no versions');
      }

      if (input.dto.definitionJson) {
        if (latest.status === 'DRAFT') {
          await tx
            .update(automationVersions)
            .set({
              definitionJson: input.dto.definitionJson as unknown as Record<string, unknown>,
            })
            .where(eq(automationVersions.id, latest.id));
        } else {
          await tx.insert(automationVersions).values({
            tenantId: input.tenantId,
            workflowId: wf.id,
            version: latest.version + 1,
            definitionJson: input.dto.definitionJson as unknown as Record<string, unknown>,
            status: 'DRAFT',
          });
        }
      }

      await tx
        .update(automationWorkflows)
        .set({
          ...(input.dto.name ? { name: input.dto.name } : {}),
          ...(input.dto.triggerEvent ? { triggerEvent: input.dto.triggerEvent } : {}),
          updatedAt: new Date(),
        })
        .where(eq(automationWorkflows.id, wf.id));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'automation.workflow_draft_saved',
        entityType: 'automation_workflow',
        entityId: wf.id,
        afterData: {
          clonedFromVersion: latest.status !== 'DRAFT' ? latest.version : null,
        },
        ipAddress: input.ipAddress,
      });
    });

    return this.getWorkflowDetail(input.tenantId, input.workflowId);
  }

  async activateWorkflow(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    workflowId: string;
    versionId?: string;
    ipAddress: string | null;
  }): Promise<WorkflowDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [wf] = await tx
        .select()
        .from(automationWorkflows)
        .where(
          and(
            eq(automationWorkflows.tenantId, input.tenantId),
            eq(automationWorkflows.id, input.workflowId),
          ),
        )
        .limit(1);
      if (!wf) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Automation workflow not found.');
      }

      const versions = await tx
        .select()
        .from(automationVersions)
        .where(
          and(
            eq(automationVersions.tenantId, input.tenantId),
            eq(automationVersions.workflowId, wf.id),
          ),
        )
        .orderBy(desc(automationVersions.version));

      const targetVersion = input.versionId
        ? versions.find((v) => v.id === input.versionId)
        : versions.find((v) => v.status === 'DRAFT') ?? versions[0];

      if (!targetVersion) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Workflow version not found for activation.');
      }

      // Archive currently active version(s)
      await tx
        .update(automationVersions)
        .set({ status: 'ARCHIVED' })
        .where(
          and(
            eq(automationVersions.tenantId, input.tenantId),
            eq(automationVersions.workflowId, wf.id),
            eq(automationVersions.status, 'ACTIVE'),
          ),
        );

      const now = new Date();
      await tx
        .update(automationVersions)
        .set({
          status: 'ACTIVE',
          activatedBy: input.principal.userId,
          activatedAt: now,
        })
        .where(eq(automationVersions.id, targetVersion.id));

      await tx
        .update(automationWorkflows)
        .set({
          activeVersionId: targetVersion.id,
          isEnabled: true,
          updatedAt: now,
        })
        .where(eq(automationWorkflows.id, wf.id));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'automation.workflow_activated',
        entityType: 'automation_workflow',
        entityId: wf.id,
        afterData: {
          versionId: targetVersion.id,
          version: targetVersion.version,
        },
        ipAddress: input.ipAddress,
      });
    });

    return this.getWorkflowDetail(input.tenantId, input.workflowId);
  }

  async toggleWorkflow(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    workflowId: string;
    dto: ToggleWorkflowDto;
    ipAddress: string | null;
  }): Promise<WorkflowDetailDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [wf] = await tx
        .select()
        .from(automationWorkflows)
        .where(
          and(
            eq(automationWorkflows.tenantId, input.tenantId),
            eq(automationWorkflows.id, input.workflowId),
          ),
        )
        .limit(1);
      if (!wf) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Automation workflow not found.');
      }
      if (input.dto.isEnabled && !wf.activeVersionId) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Activate a version before enabling this workflow.',
        );
      }

      await tx
        .update(automationWorkflows)
        .set({ isEnabled: input.dto.isEnabled, updatedAt: new Date() })
        .where(eq(automationWorkflows.id, wf.id));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'automation.workflow_toggled',
        entityType: 'automation_workflow',
        entityId: wf.id,
        beforeData: { isEnabled: wf.isEnabled },
        afterData: { isEnabled: input.dto.isEnabled },
        ipAddress: input.ipAddress,
      });
    });

    return this.getWorkflowDetail(input.tenantId, input.workflowId);
  }
}
