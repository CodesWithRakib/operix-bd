import { Module } from '@nestjs/common';
import { CourierRegistryService } from './courier-registry.service.js';
import { CourierWebhooksController } from './courier-webhooks.controller.js';
import { CourierController } from './courier.controller.js';
import { CourierService } from './courier.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { SettlementsService } from './settlements.service.js';

@Module({
  controllers: [CourierController, CourierWebhooksController],
  providers: [
    CourierRegistryService,
    CourierService,
    ReconciliationService,
    SettlementsService,
  ],
  exports: [CourierRegistryService, CourierService, ReconciliationService, SettlementsService],
})
export class CourierModule {}
