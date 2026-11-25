import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { OrderImportService } from './order-import.service.js';
import { OrderPricingService } from './order-pricing.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [CatalogModule, SubscriptionsModule],
  controllers: [OrdersController],
  providers: [OrderPricingService, OrdersService, OrderImportService],
  exports: [OrdersService, OrderPricingService],
})
export class OrdersModule {}
