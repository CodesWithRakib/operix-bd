import { Module } from '@nestjs/common';
import { BtrcSmsAdapter } from '../../integrations/comms/btrc-sms.adapter.js';
import { EmailAdapter } from '../../integrations/comms/email.adapter.js';
import { WebPushAdapter } from '../../integrations/comms/web-push.adapter.js';
import { PlatformModule } from '../platform/platform.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { QuietHoursService } from './quiet-hours.service.js';
import { TemplateRendererService } from './template-renderer.service.js';

@Module({
  imports: [PlatformModule],
  controllers: [NotificationsController],
  providers: [
    EmailAdapter,
    BtrcSmsAdapter,
    WebPushAdapter,
    QuietHoursService,
    TemplateRendererService,
    NotificationsService,
  ],
  exports: [
    NotificationsService,
    QuietHoursService,
    TemplateRendererService,
    EmailAdapter,
    BtrcSmsAdapter,
    WebPushAdapter,
  ],
})
export class NotificationsModule {}
