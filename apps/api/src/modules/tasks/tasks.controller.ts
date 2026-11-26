import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AssignTaskSchema,
  type AssignTaskDto,
  CompleteTaskSchema,
  type CompleteTaskDto,
  CreateTaskCommentSchema,
  type CreateTaskCommentDto,
  CreateTaskSchema,
  type CreateTaskDto,
  TasksQuerySchema,
  type TasksQueryDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { TasksService } from './tasks.service.js';

@ApiTags('Operational Tasks')
@ApiBearerAuth()
@AllowPlatformOnly()
@ApiHeader({ name: 'X-Tenant-Id', required: false })
@Controller('tasks')
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasksService: TasksService) {}

  @Get('assignable-staff')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'List active staff eligible for task assignment' })
  async listAssignableStaff(@Req() req: AuthenticatedRequest) {
    return this.tasksService.listAssignableStaff(req.tenantContext?.tenantId ?? null);
  }

  @Get()
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'List operational tasks within tenant or internal scope (API-116)' })
  async listTasks(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
    @Query(new ZodValidationPipe(TasksQuerySchema)) query: TasksQueryDto,
  ) {
    return this.tasksService.listTasks(principal, req.tenantContext?.tenantId ?? null, query);
  }

  @Get(':taskId')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Get task details and comment history (API-116)' })
  async getTaskDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
  ) {
    return this.tasksService.getTaskDetail(principal, req.tenantContext?.tenantId ?? null, taskId);
  }

  @Post()
  @RequirePermissions('tasks.create')
  @ApiOperation({ summary: 'Create operational task (API-116)' })
  async createTask(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(CreateTaskSchema)) body: CreateTaskDto,
  ) {
    return this.tasksService.createTask({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':taskId/assign')
  @RequirePermissions('tasks.assign')
  @ApiOperation({ summary: 'Assign or reassign task to eligible staff user (API-117)' })
  async assignTask(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(AssignTaskSchema)) body: AssignTaskDto,
  ) {
    return this.tasksService.assignTask({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      taskId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':taskId/complete')
  @RequirePermissions('tasks.complete')
  @ApiOperation({ summary: 'Transition status or complete task cleanly (API-117)' })
  async completeTask(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(CompleteTaskSchema)) body: CompleteTaskDto,
  ) {
    return this.tasksService.completeTask({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      taskId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':taskId/comments')
  @RequirePermissions('tasks.read')
  @ApiOperation({ summary: 'Append comment to operational task (API-117)' })
  async addComment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(CreateTaskCommentSchema)) body: CreateTaskCommentDto,
  ) {
    return this.tasksService.addComment({
      principal,
      tenantId: req.tenantContext?.tenantId ?? null,
      taskId,
      dto: body,
      ipAddress: (req as unknown as Request).ip || null,
    });
  }
}
