import { Module } from '@nestjs/common';
import { WidgetAdapter } from '../../integrations/messaging/widget.adapter.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { PortalWidgetController } from './portal-widget.controller.js';
import { WidgetAuthGuard } from './widget-auth.guard.js';
import { WidgetGatewayService } from './widget-gateway.service.js';
import { WidgetTokenService } from './widget-token.service.js';
import { WidgetController } from './widget.controller.js';
import { WidgetGateway } from './widget.gateway.js';

@Module({
  imports: [InboxModule],
  controllers: [WidgetController, PortalWidgetController],
  providers: [
    WidgetTokenService,
    WidgetAuthGuard,
    WidgetGatewayService,
    WidgetGateway,
    WidgetAdapter,
  ],
  exports: [WidgetTokenService, WidgetGatewayService, WidgetAdapter],
})
export class WidgetGatewayModule {}
