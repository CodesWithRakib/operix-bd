import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { RiskAdvisorService } from '../verification/risk-advisor.service.js';
import { VerificationLifecycleService } from '../verification/verification-lifecycle.service.js';
import { OrderImportService } from './order-import.service.js';
import { OrderPricingService } from './order-pricing.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [CatalogModule, SubscriptionsModule],
  controllers: [OrdersController],
  providers: [
    OrderPricingService,
    RiskAdvisorService,
    VerificationLifecycleService,
    OrdersService,
    OrderImportService,
  ],
  exports: [OrdersService, OrderPricingService, RiskAdvisorService, VerificationLifecycleService],
})
export class OrdersModule {}
