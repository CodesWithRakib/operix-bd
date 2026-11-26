import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { RefundCalculatorService } from './refund-calculator.service.js';
import { RefundsService } from './refunds.service.js';
import { ReturnsController } from './returns.controller.js';
import { ReturnsService } from './returns.service.js';

@Module({
  imports: [OrdersModule, CatalogModule, SubscriptionsModule],
  controllers: [ReturnsController],
  providers: [RefundCalculatorService, RefundsService, ReturnsService],
  exports: [RefundCalculatorService, RefundsService, ReturnsService],
})
export class ReturnsModule {}
