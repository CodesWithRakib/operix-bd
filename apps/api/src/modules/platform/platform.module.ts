import { Module } from '@nestjs/common';
import { CourierModule } from '../courier/courier.module.js';
import { HealthModule } from '../health/health.module.js';
import { WebhooksModule } from '../webhooks/webhooks.module.js';
import { BackupsService } from './backups.service.js';
import { FeatureFlagsService } from './feature-flags.service.js';
import { JobRecoveryService } from './job-recovery.service.js';
import { MaintenanceGuard } from './maintenance.guard.js';
import { PlatformController, PlatformStatusController } from './platform.controller.js';
import { PlatformHealthService } from './platform-health.service.js';
import { WebhookInspectorService } from './webhook-inspector.service.js';

@Module({
  imports: [HealthModule, WebhooksModule, CourierModule],
  controllers: [PlatformController, PlatformStatusController],
  providers: [
    FeatureFlagsService,
    PlatformHealthService,
    WebhookInspectorService,
    JobRecoveryService,
    BackupsService,
    MaintenanceGuard,
  ],
  exports: [FeatureFlagsService, MaintenanceGuard, PlatformHealthService],
})
export class PlatformModule {}
