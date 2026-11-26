import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_TENANT_ID } from '@operix/config';
import {
  type CreateWorkflowDto,
  CreateWorkflowSchema,
  type RetryWorkflowRunDto,
  RetryWorkflowRunSchema,
  type ToggleWorkflowDto,
  ToggleWorkflowSchema,
  type TriggerWorkflowManualDto,
  TriggerWorkflowManualSchema,
  type UpdateWorkflowDto,
  UpdateWorkflowSchema,
  type WorkflowRunsQueryDto,
  WorkflowRunsQuerySchema,
} from '@operix/contracts';
import type { Request } from 'express';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  CurrentUser,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { WorkflowRunnerService } from './workflow-runner.service.js';
import { WorkflowsService } from './workflows.service.js';

@ApiTags('Automation Workflows')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('workflows')
export class WorkflowsController {
  constructor(
    @Inject(WorkflowsService) private readonly workflowsService: WorkflowsService,
    @Inject(WorkflowRunnerService) private readonly runnerService: WorkflowRunnerService,
  ) {}

  @Get()
  @RequirePermissions('automation.workflows.read')
  @ApiOperation({ summary: 'List tenant automation workflows with version status (API-135)' })
  async listWorkflows(@TenantContext() tenant: TenantContextData) {
    return this.workflowsService.listWorkflows(tenant.tenantId);
  }

  @Get('runs')
  @RequirePermissions('automation.workflows.read')
  @ApiOperation({ summary: 'List workflow execution runs & dead-letter failures (API-136)' })
  async listAllRuns(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(WorkflowRunsQuerySchema)) query: WorkflowRunsQueryDto,
  ) {
    return this.runnerService.listRuns(tenant.tenantId, query);
  }

  @Get('runs/:runId')
  @RequirePermissions('automation.workflows.read')
  @ApiOperation({ summary: 'Inspect automation run input snapshot and step logs (API-136)' })
  async getRunDetail(
    @TenantContext() tenant: TenantContextData,
    @Param('runId', ParseUuidPipe) runId: string,
  ) {
    return this.runnerService.getRunDetail(tenant.tenantId, runId);
  }

  @Post('runs/:runId/retry')
  @RequirePermissions('automation.runs.retry')
  @ApiOperation({ summary: 'Retry FAILED or DEAD_LETTERED automation workflow run (API-136)' })
  async retryRun(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('runId', ParseUuidPipe) runId: string,
    @Body(new ZodValidationPipe(RetryWorkflowRunSchema)) dto: RetryWorkflowRunDto,
    @Req() req: Request,
  ) {
    return this.runnerService.retryRun({
      principal,
      tenantId: tenant.tenantId,
      runId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('evaluate-trigger')
  @RequirePermissions('automation.workflows.manage')
  @ApiOperation({
    summary: 'Evaluate trigger event against active workflows with max depth <= 5 guard',
  })
  async evaluateTrigger(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body()
    body: {
      triggerEvent: string;
    } & TriggerWorkflowManualDto,
  ) {
    const parsedDto = TriggerWorkflowManualSchema.parse({
      payload: body.payload ?? {},
      depth: body.depth ?? 1,
      simulateStepFailure: body.simulateStepFailure,
    });
    return this.runnerService.evaluateAndRunForEvent({
      tenantId: tenant.tenantId,
      triggerEvent: String(body.triggerEvent ?? ''),
      payload: parsedDto.payload,
      depth: parsedDto.depth,
      simulateStepFailure: parsedDto.simulateStepFailure,
      actorUserId: principal.userId,
    });
  }

  @Get(':workflowId')
  @RequirePermissions('automation.workflows.read')
  @ApiOperation({ summary: 'Inspect workflow details and immutable version history (API-135)' })
  async getWorkflowDetail(
    @TenantContext() tenant: TenantContextData,
    @Param('workflowId', ParseUuidPipe) workflowId: string,
  ) {
    return this.workflowsService.getWorkflowDetail(tenant.tenantId, workflowId);
  }

  @Get(':workflowId/runs')
  @RequirePermissions('automation.workflows.read')
  @ApiOperation({ summary: 'List runs for a single automation workflow (API-136)' })
  async listWorkflowRuns(
    @TenantContext() tenant: TenantContextData,
    @Param('workflowId', ParseUuidPipe) workflowId: string,
    @Query(new ZodValidationPipe(WorkflowRunsQuerySchema)) query: WorkflowRunsQueryDto,
  ) {
    return this.runnerService.listRuns(tenant.tenantId, {
      ...query,
      workflowId,
    });
  }

  @Post()
  @RequirePermissions('automation.workflows.manage')
  @ApiOperation({ summary: 'Create new workflow with v1 DRAFT (API-135)' })
  async createWorkflow(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateWorkflowSchema)) dto: CreateWorkflowDto,
    @Req() req: Request,
  ) {
    return this.workflowsService.createWorkflow({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':workflowId')
  @RequirePermissions('automation.workflows.manage')
  @ApiOperation({
    summary: 'Update DRAFT or clone new version+1 DRAFT when active version exists (API-135)',
  })
  async updateWorkflowCloneDraft(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('workflowId', ParseUuidPipe) workflowId: string,
    @Body(new ZodValidationPipe(UpdateWorkflowSchema)) dto: UpdateWorkflowDto,
    @Req() req: Request,
  ) {
    return this.workflowsService.updateWorkflowCloneDraft({
      principal,
      tenantId: tenant.tenantId,
      workflowId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':workflowId/versions/:versionId')
  @RequirePermissions('automation.workflows.manage')
  @ApiOperation({
    summary: 'Edit specific DRAFT version (strictly returns 422 on ACTIVE/ARCHIVED versions)',
  })
  async patchWorkflowVersion(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('workflowId', ParseUuidPipe) workflowId: string,
    @Param('versionId', ParseUuidPipe) versionId: string,
    @Body(new ZodValidationPipe(UpdateWorkflowSchema)) dto: UpdateWorkflowDto,
    @Req() req: Request,
  ) {
    return this.workflowsService.rejectOrEditVersion({
      principal,
      tenantId: tenant.tenantId,
      workflowId,
      versionId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post(':workflowId/activate')
  @RequirePermissions('automation.workflows.manage')
  @ApiOperation({ summary: 'Activate workflow draft version & archive previous ACTIVE version (API-135)' })
  async activateWorkflow(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('workflowId', ParseUuidPipe) workflowId: string,
    @Body() body: { versionId?: string },
    @Req() req: Request,
  ) {
    return this.workflowsService.activateWorkflow({
      principal,
      tenantId: tenant.tenantId,
      workflowId,
      versionId: body?.versionId,
      ipAddress: req.ip || null,
    });
  }

  @Post(':workflowId/toggle')
  @RequirePermissions('automation.workflows.manage')
  @ApiOperation({ summary: 'Enable or disable active workflow execution (API-135)' })
  async toggleWorkflow(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('workflowId', ParseUuidPipe) workflowId: string,
    @Body(new ZodValidationPipe(ToggleWorkflowSchema)) dto: ToggleWorkflowDto,
    @Req() req: Request,
  ) {
    return this.workflowsService.toggleWorkflow({
      principal,
      tenantId: tenant.tenantId,
      workflowId,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
