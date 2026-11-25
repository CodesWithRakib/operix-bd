import { Module } from '@nestjs/common';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { ClientsController, PortalMembersController } from './clients.controller.js';
import { ClientsService } from './clients.service.js';
import { OnboardingService } from './onboarding.service.js';
import { PortalMembersService } from './portal-members.service.js';

@Module({
  imports: [SubscriptionsModule],
  controllers: [ClientsController, PortalMembersController],
  providers: [ClientsService, OnboardingService, PortalMembersService],
  exports: [ClientsService, OnboardingService, PortalMembersService],
})
export class ClientsModule {}
