import { Body, Controller, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_TENANT_ID } from '@operix/config';
import { type AiSuggestRequestDto, AiSuggestRequestSchema } from '@operix/contracts';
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
import { AiAssistanceService } from './ai-assistance.service.js';

@ApiTags('Unified Inbox AI Assistance')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('conversations')
export class AiAssistanceController {
  constructor(
    @Inject(AiAssistanceService) private readonly aiAssistanceService: AiAssistanceService,
  ) {}

  @Post(':conversationId/ai-suggest')
  @RequirePermissions('inbox.messages.send')
  @ApiOperation({
    summary:
      'Generate PII-redacted AI draft or thread summary requiring human review (API-068 / ADR-009)',
  })
  async suggestAiReply(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('conversationId', ParseUuidPipe) conversationId: string,
    @Body(new ZodValidationPipe(AiSuggestRequestSchema)) dto: AiSuggestRequestDto,
    @Req() req: Request,
  ) {
    return this.aiAssistanceService.suggestForConversation({
      principal,
      tenantId: tenant.tenantId,
      conversationId,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
