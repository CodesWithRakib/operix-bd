import { Module } from '@nestjs/common';
import { MetaGraphAdapter } from '../../integrations/messaging/meta-graph.adapter.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { PlatformWebhooksController } from './platform-webhooks.controller.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

@Module({
  imports: [InboxModule],
  controllers: [WebhooksController, PlatformWebhooksController],
  providers: [WebhooksService, MetaGraphAdapter],
  exports: [WebhooksService, MetaGraphAdapter],
})
export class WebhooksModule {}
