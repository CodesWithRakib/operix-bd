import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  type AssignVerificationTaskDto,
  AssignVerificationTaskSchema,
  type LogVerificationAttemptDto,
  LogVerificationAttemptSchema,
  type ScheduleCallbackDto,
  ScheduleCallbackSchema,
  type VerificationTasksQueryDto,
  VerificationTasksQuerySchema,
} from '@operix/contracts';
import type { Request } from 'express';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  CurrentUser,
  RequireEntitlement,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { VerificationService } from './verification.service.js';

@ApiTags('COD Verification Queue')
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('verification-tasks')
export class VerificationController {
  constructor(
    @Inject(VerificationService) private readonly verificationService: VerificationService,
  ) {}

  @Get()
  @RequirePermissions('verification.tasks.read')
  @ApiOperation({
    summary: 'List tenant COD verification queue sorted by due callbacks first (API-087)',
  })
  async listTasks(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(VerificationTasksQuerySchema)) query: VerificationTasksQueryDto,
  ) {
    return this.verificationService.listTasks(principal, tenant.tenantId, query);
  }

  @Post(':taskId/assign')
  @RequirePermissions('verification.tasks.assign')
  @ApiOperation({ summary: 'Assign COD verification task to authorized agent (API-088)' })
  async assignTask(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('taskId', ParseUuidPipe) taskId: string,
    @Body(new ZodValidationPipe(AssignVerificationTaskSchema)) dto: AssignVerificationTaskDto,
    @Req() req: Request,
  ) {
    return this.verificationService.assignTask({
      principal,
      tenantId: tenant.tenantId,
      taskId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post(':taskId/attempts')
  @RequirePermissions('verification.attempts.create')
  @RequireEntitlement({ featureKey: 'cod.verification', quotaMetric: 'COD_CALLS' })
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary:
      'Log immutable COD verification attempt, transition order or schedule delayed callback (API-089)',
  })
  async logAttempt(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('taskId', ParseUuidPipe) taskId: string,
    @Body(new ZodValidationPipe(LogVerificationAttemptSchema)) dto: LogVerificationAttemptDto,
    @Req() req: Request,
  ) {
    return this.verificationService.logAttempt({
      principal,
      tenantId: tenant.tenantId,
      taskId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post(':taskId/callback')
  @RequirePermissions('verification.attempts.create')
  @ApiOperation({
    summary: 'Schedule or reschedule a delayed COD verification callback job (API-090)',
  })
  async scheduleCallback(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('taskId', ParseUuidPipe) taskId: string,
    @Body(new ZodValidationPipe(ScheduleCallbackSchema)) dto: ScheduleCallbackDto,
    @Req() req: Request,
  ) {
    return this.verificationService.scheduleCallback({
      principal,
      tenantId: tenant.tenantId,
      taskId,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
