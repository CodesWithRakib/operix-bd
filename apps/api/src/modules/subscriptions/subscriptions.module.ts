import { Module } from '@nestjs/common';
import { PlansService } from './plans.service.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionsService } from './subscriptions.service.js';
import { UsageMeteringService } from './usage-metering.service.js';

@Module({
  controllers: [SubscriptionsController],
  providers: [PlansService, SubscriptionsService, UsageMeteringService],
  exports: [PlansService, SubscriptionsService, UsageMeteringService],
})
export class SubscriptionsModule {}
