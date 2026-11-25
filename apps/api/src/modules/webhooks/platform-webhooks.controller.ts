import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { WebhookEventsQuerySchema, type WebhookEventsQueryDto } from '@operix/contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AllowPlatformOnly, RequirePermissions } from '../access-control/auth.decorators.js';
import { WebhooksService } from './webhooks.service.js';

@ApiTags('Platform Webhooks')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('platform/webhooks')
export class PlatformWebhooksController {
  constructor(@Inject(WebhooksService) private readonly webhooksService: WebhooksService) {}

  @Get()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'List sanitized platform webhook ingestion telemetry (UI-082 base)' })
  async listPlatformWebhookEvents(
    @Query(new ZodValidationPipe(WebhookEventsQuerySchema)) query: WebhookEventsQueryDto,
  ) {
    return this.webhooksService.listPlatformWebhookEvents(query);
  }
}
