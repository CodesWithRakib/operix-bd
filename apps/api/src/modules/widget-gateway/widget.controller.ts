import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_TENANT_ID } from '@operix/config';
import {
  PublicWidgetConfigQuerySchema,
  SendWidgetMessageSchema,
  WidgetMessagesQuerySchema,
  WidgetSessionRequestSchema,
  type PublicWidgetConfigQueryDto,
  type SendWidgetMessageDto,
  type WidgetMessagesQueryDto,
  type WidgetSessionRequestDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Public } from '../access-control/auth.decorators.js';
import { WidgetAuthGuard, type WidgetAuthenticatedRequest } from './widget-auth.guard.js';
import { WidgetGatewayService } from './widget-gateway.service.js';

@ApiTags('Website Live Chat Widget')
@Public()
@Controller('widget')
export class WidgetController {
  constructor(
    @Inject(WidgetGatewayService) private readonly widgetService: WidgetGatewayService,
  ) {}

  @Get('config')
  @ApiOperation({
    summary: 'Fetch public widget theme & localized greeting after verifying Origin allowlist (API-047)',
  })
  async getPublicConfig(
    @Query(new ZodValidationPipe(PublicWidgetConfigQuerySchema)) query: PublicWidgetConfigQueryDto,
    @Req() req: Request,
  ) {
    return this.widgetService.getPublicConfig({
      widgetKey: query.widgetKey,
      originHeader: req.header('origin'),
      refererHeader: req.header('referer'),
    });
  }

  @Post('session')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Initialize or resume visitor chat session after explicit consent & Origin check (API-048)',
  })
  async createSession(
    @Body(new ZodValidationPipe(WidgetSessionRequestSchema)) body: WidgetSessionRequestDto,
    @Req() req: Request,
  ) {
    return this.widgetService.createOrResumeSession({
      dto: body,
      originHeader: req.header('origin'),
      refererHeader: req.header('referer'),
      ipAddress: req.ip || null,
    });
  }

  @Get('messages')
  @UseGuards(WidgetAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List cursor-paginated chat messages scoped exclusively to authenticated visitor thread (API-049)',
  })
  async listMessages(
    @Req() req: WidgetAuthenticatedRequest,
    @Query(new ZodValidationPipe(WidgetMessagesQuerySchema)) query: WidgetMessagesQueryDto,
    @Query('conversationId') conversationIdParam?: string,
  ) {
    return this.widgetService.listVisitorMessages({
      visitor: req.widgetVisitor!,
      query,
      requestedTenantHeader: req.header(HEADER_TENANT_ID),
      requestedConvoQuery: conversationIdParam,
    });
  }

  @Post('messages')
  @UseGuards(WidgetAuthGuard)
  @ApiBearerAuth()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Send rate-limited visitor message into Unified Inbox conversation (API-049)',
  })
  async sendMessage(
    @Req() req: WidgetAuthenticatedRequest,
    @Body(new ZodValidationPipe(SendWidgetMessageSchema)) body: SendWidgetMessageDto,
    @Query('conversationId') conversationIdParam?: string,
  ) {
    return this.widgetService.postVisitorMessage({
      visitor: req.widgetVisitor!,
      dto: body,
      originHeader: req.header('origin'),
      refererHeader: req.header('referer'),
      requestedTenantHeader: req.header(HEADER_TENANT_ID),
      requestedConvoQuery: conversationIdParam,
    });
  }
}
