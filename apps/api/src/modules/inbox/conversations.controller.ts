import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  AssignConversationSchema,
  type AssignConversationDto,
  ConversationsQuerySchema,
  type ConversationsQueryDto,
  CreateInternalNoteSchema,
  type CreateInternalNoteDto,
  MessagesCursorQuerySchema,
  type MessagesCursorQueryDto,
  OffsetPaginationQuerySchema,
  type OffsetPaginationQuery,
  PresignAttachmentSchema,
  type PresignAttachmentDto,
  ReopenConversationSchema,
  type ReopenConversationDto,
  ResolveConversationSchema,
  type ResolveConversationDto,
  SendMessageSchema,
  type SendMessageDto,
  UpdateConversationTagsSchema,
  type UpdateConversationTagsDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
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
import { ConversationsService } from './conversations.service.js';
import { InternalNotesService } from './internal-notes.service.js';
import { MessagesService } from './messages.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, label: string): string {
  if (!UUID_REGEX.test(value)) {
    throw new DomainException('VALIDATION_ERROR', `Invalid ${label} UUID parameter.`);
  }
  return value;
}

@ApiTags('Unified Inbox')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('conversations')
export class ConversationsController {
  constructor(
    @Inject(ConversationsService) private readonly conversationsService: ConversationsService,
    @Inject(MessagesService) private readonly messagesService: MessagesService,
    @Inject(InternalNotesService) private readonly notesService: InternalNotesService,
  ) {}

  @Get()
  @RequirePermissions('inbox.conversations.read')
  @ApiOperation({ summary: 'List tenant conversations with queue & channel filters (API-056)' })
  async listConversations(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(ConversationsQuerySchema)) query: ConversationsQueryDto,
  ) {
    return this.conversationsService.listConversations(principal, tenant.tenantId, query);
  }

  @Get('assignable-agents')
  @RequirePermissions('inbox.conversations.read')
  @ApiOperation({ summary: 'List active agents assignable to tenant conversations' })
  async listAssignableAgents(@TenantContext() tenant: TenantContextData) {
    return this.conversationsService.listAssignableAgents(tenant.tenantId);
  }

  @Get(':conversationId')
  @RequirePermissions('inbox.conversations.read')
  @ApiOperation({ summary: 'Get conversation detail, customer summary, tags & 24h window (API-057)' })
  async getConversationDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
  ) {
    return this.conversationsService.getConversationDetail(
      principal,
      tenant.tenantId,
      assertUuid(conversationId, 'conversationId'),
    );
  }

  @Post(':conversationId/assign')
  @RequirePermissions('inbox.conversations.assign')
  @ApiOperation({ summary: 'Assign or unassign conversation agent/team (API-058)' })
  async assignConversation(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(AssignConversationSchema)) body: AssignConversationDto,
    @Req() req: Request,
  ) {
    return this.conversationsService.assignConversation({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':conversationId/resolve')
  @RequirePermissions('inbox.conversations.resolve')
  @ApiOperation({ summary: 'Resolve conversation & record resolution timestamp (API-059)' })
  async resolveConversation(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(ResolveConversationSchema)) body: ResolveConversationDto,
    @Req() req: Request,
  ) {
    return this.conversationsService.resolveConversation({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':conversationId/reopen')
  @RequirePermissions('inbox.conversations.resolve')
  @ApiOperation({ summary: 'Reopen resolved or archived conversation (API-060)' })
  async reopenConversation(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(ReopenConversationSchema)) body: ReopenConversationDto,
    @Req() req: Request,
  ) {
    return this.conversationsService.reopenConversation({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':conversationId/tags')
  @RequirePermissions('inbox.conversations.resolve')
  @ApiOperation({ summary: 'Replace conversation tags (max 15 tags) (API-061)' })
  async updateTags(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(UpdateConversationTagsSchema)) body: UpdateConversationTagsDto,
    @Req() req: Request,
  ) {
    return this.conversationsService.updateTags({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':conversationId/messages')
  @RequirePermissions('inbox.conversations.read')
  @ApiOperation({ summary: 'List cursor-paginated customer messages (excludes internal notes) (API-062)' })
  async listMessages(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Query(new ZodValidationPipe(MessagesCursorQuerySchema)) query: MessagesCursorQueryDto,
  ) {
    return this.messagesService.listMessages(
      principal,
      tenant.tenantId,
      assertUuid(conversationId, 'conversationId'),
      query,
    );
  }

  @Post(':conversationId/messages')
  @RequirePermissions('inbox.messages.send')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary:
      'Queue outbound message with channel/24h window policy enforcement & outbox dispatch (API-063)',
  })
  async sendMessage(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(SendMessageSchema)) body: SendMessageDto,
    @Req() req: Request,
  ) {
    return this.messagesService.sendMessage({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':conversationId/messages/:messageId/retry')
  @RequirePermissions('inbox.messages.send')
  @ApiOperation({ summary: 'Retry a FAILED or UNKNOWN outbound message' })
  async retryMessage(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Req() req: Request,
  ) {
    return this.messagesService.retryMessage({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      messageId: assertUuid(messageId, 'messageId'),
      ipAddress: req.ip || null,
    });
  }

  @Post(':conversationId/attachments/presign')
  @RequirePermissions('inbox.messages.send')
  @ApiOperation({ summary: 'Create presigned attachment PUT URL (allowlist & <= 15 MB) (API-064)' })
  async presignAttachment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(PresignAttachmentSchema)) body: PresignAttachmentDto,
  ) {
    return this.messagesService.presignAttachment({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
    });
  }

  @Get(':conversationId/notes')
  @RequirePermissions('inbox.internal_notes.read')
  @ApiOperation({ summary: 'List staff-only internal notes (403 for all client roles) (API-065)' })
  async listNotes(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Query(new ZodValidationPipe(OffsetPaginationQuerySchema)) query: OffsetPaginationQuery,
  ) {
    return this.notesService.listNotes(
      principal,
      tenant.tenantId,
      assertUuid(conversationId, 'conversationId'),
      query,
    );
  }

  @Post(':conversationId/notes')
  @RequirePermissions('inbox.internal_notes.create')
  @ApiOperation({ summary: 'Create staff-only internal note (never sent to customer) (API-066)' })
  async createNote(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(CreateInternalNoteSchema)) body: CreateInternalNoteDto,
    @Req() req: Request,
  ) {
    return this.notesService.createNote({
      principal,
      tenantId: tenant.tenantId,
      conversationId: assertUuid(conversationId, 'conversationId'),
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
