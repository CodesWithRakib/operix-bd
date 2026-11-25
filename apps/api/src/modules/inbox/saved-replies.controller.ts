import {
  Body,
  Controller,
  Delete,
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
  CreateSavedReplySchema,
  type CreateSavedReplyDto,
  SavedRepliesQuerySchema,
  type SavedRepliesQueryDto,
  UpdateSavedReplySchema,
  type UpdateSavedReplyDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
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
import { SavedRepliesService } from './saved-replies.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@ApiTags('Unified Inbox')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('saved-replies')
export class SavedRepliesController {
  constructor(
    @Inject(SavedRepliesService) private readonly savedRepliesService: SavedRepliesService,
  ) {}

  @Get()
  @RequirePermissions('inbox.conversations.read')
  @ApiOperation({ summary: 'List tenant bilingual saved replies (API-067)' })
  async listSavedReplies(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(SavedRepliesQuerySchema)) query: SavedRepliesQueryDto,
  ) {
    return this.savedRepliesService.listSavedReplies(tenant.tenantId, query);
  }

  @Post()
  @RequirePermissions('inbox.saved_replies.manage')
  @ApiOperation({ summary: 'Create tenant saved reply shortcut (API-067)' })
  async createSavedReply(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateSavedReplySchema)) body: CreateSavedReplyDto,
    @Req() req: Request,
  ) {
    return this.savedRepliesService.createSavedReply({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':id')
  @RequirePermissions('inbox.saved_replies.manage')
  @ApiOperation({ summary: 'Update tenant saved reply shortcut (API-067)' })
  async updateSavedReply(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateSavedReplySchema)) body: UpdateSavedReplyDto,
    @Req() req: Request,
  ) {
    if (!UUID_REGEX.test(id)) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid saved reply ID.');
    }
    return this.savedRepliesService.updateSavedReply({
      principal,
      tenantId: tenant.tenantId,
      id,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Delete(':id')
  @RequirePermissions('inbox.saved_replies.manage')
  @ApiOperation({ summary: 'Soft-delete tenant saved reply shortcut (API-067)' })
  async deleteSavedReply(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    if (!UUID_REGEX.test(id)) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid saved reply ID.');
    }
    return this.savedRepliesService.deleteSavedReply({
      principal,
      tenantId: tenant.tenantId,
      id,
      ipAddress: req.ip || null,
    });
  }
}
