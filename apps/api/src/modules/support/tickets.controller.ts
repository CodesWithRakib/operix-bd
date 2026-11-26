import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  AssignTicketSchema,
  type AssignTicketDto,
  CreateTicketSchema,
  type CreateTicketDto,
  PostTicketMessageSchema,
  type PostTicketMessageDto,
  PresignAttachmentSchema,
  type PresignAttachmentDto,
  SubmitCsatSchema,
  type SubmitCsatDto,
  TicketsQuerySchema,
  type TicketsQueryDto,
  UpdateTicketStatusSchema,
  type UpdateTicketStatusDto,
} from '@operix/contracts';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { TicketsService } from './tickets.service.js';

@ApiTags('Client Support & Tickets')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: false })
@Controller('tickets')
export class TicketsController {
  constructor(@Inject(TicketsService) private readonly ticketsService: TicketsService) {}

  @Get()
  @RequirePermissions('support.tickets.read')
  @ApiOperation({ summary: 'List support tickets within staff or tenant portal scope (API-140)' })
  async listTickets(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(TicketsQuerySchema)) query: TicketsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.listTickets(
      principal,
      req.tenantContext?.tenantId ?? null,
      query,
    );
  }

  @Get('assignees')
  @AllowPlatformOnly()
  @RequirePermissions('support.tickets.manage')
  @ApiOperation({ summary: 'List active Operix support staff assignable to tickets' })
  async listAssignees(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.listAssignableStaff(
      principal,
      req.tenantContext?.tenantId ?? undefined,
    );
  }

  @Post('attachments/presign')
  @RequireTenantScope()
  @RequirePermissions('support.tickets.reply')
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiOperation({ summary: 'Presign ticket attachment upload (R2 / local)' })
  async presignAttachment(
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(PresignAttachmentSchema)) body: PresignAttachmentDto,
  ) {
    return this.ticketsService.presignAttachment(tenant.tenantId, body);
  }

  @Post()
  @RequireTenantScope()
  @RequirePermissions('support.tickets.reply')
  @Idempotent()
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create a tenant support ticket and start SLA clock (API-140)' })
  async createTicket(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateTicketSchema)) body: CreateTicketDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.createTicket({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':id')
  @RequirePermissions('support.tickets.read')
  @ApiOperation({
    summary: 'Get ticket thread and timeline (strictly strips internal notes for clients) (API-140)',
  })
  async getTicketDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUuidPipe) ticketId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.getTicketDetail(
      principal,
      req.tenantContext?.tenantId ?? null,
      ticketId,
    );
  }

  @Post(':ticketId/messages')
  @RequirePermissions('support.tickets.reply')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Post public ticket reply or staff-only internal note (API-141)',
  })
  async postMessage(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('ticketId', ParseUuidPipe) ticketId: string,
    @Body(new ZodValidationPipe(PostTicketMessageSchema)) body: PostTicketMessageDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.postMessage({
      principal,
      tenantContextId: req.tenantContext?.tenantId ?? null,
      ticketId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':ticketId/assign')
  @AllowPlatformOnly()
  @RequirePermissions('support.tickets.manage')
  @ApiOperation({ summary: 'Assign support ticket to an Operix staff user (API-141)' })
  async assignTicket(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('ticketId', ParseUuidPipe) ticketId: string,
    @Body(new ZodValidationPipe(AssignTicketSchema)) body: AssignTicketDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.assignTicket({
      principal,
      tenantContextId: req.tenantContext?.tenantId ?? null,
      ticketId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':ticketId/status')
  @AllowPlatformOnly()
  @RequirePermissions('support.tickets.manage')
  @ApiOperation({
    summary: 'Update support ticket status/priority and pause/resume SLA clock (API-141)',
  })
  async updateStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('ticketId', ParseUuidPipe) ticketId: string,
    @Body(new ZodValidationPipe(UpdateTicketStatusSchema)) body: UpdateTicketStatusDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.updateStatus({
      principal,
      tenantContextId: req.tenantContext?.tenantId ?? null,
      ticketId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':ticketId/csat')
  @RequirePermissions('support.tickets.reply')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Submit once-only 1-5 post-resolution CSAT rating and close ticket (API-141)',
  })
  async submitCsat(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('ticketId', ParseUuidPipe) ticketId: string,
    @Body(new ZodValidationPipe(SubmitCsatSchema)) body: SubmitCsatDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.ticketsService.submitCsat({
      principal,
      tenantContextId: req.tenantContext?.tenantId ?? null,
      ticketId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
