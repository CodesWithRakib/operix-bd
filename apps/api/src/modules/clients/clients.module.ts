import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { ReturnsModule } from '../returns/returns.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { ClientsController, PortalMembersController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';
import { OnboardingService } from './onboarding.service.js';
import { PortalApprovalsController } from './portal-approvals.controller.js';
import { PortalApprovalsService } from './portal-approvals.service.js';
import { PortalMembersService } from './portal-members.service.js';

@Module({
  imports: [SubscriptionsModule, OrdersModule, ReturnsModule],
  controllers: [ClientsController, PortalMembersController, PortalApprovalsController],
  providers: [ClientsService, OnboardingService, PortalMembersService, PortalApprovalsService],
  exports: [ClientsService, OnboardingService, PortalMembersService, PortalApprovalsService],
})
export class ClientsModule {}
