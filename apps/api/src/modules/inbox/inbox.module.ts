import { Module } from '@nestjs/common';
import { CustomersModule } from '../customers/customers.module.js';
import { QualityModule } from '../quality/quality.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { AttachmentsLocalController } from './attachments-local.controller.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';
import { InternalNotesService } from './internal-notes.service.js';
import {
  createMessagingProviderMap,
  LoopbackMessagingProvider,
} from './loopback-messaging.provider.js';
import { MessagesService } from './messages.service.js';
import { MessagingPolicyService } from './messaging-policy.service.js';
import { MESSAGING_PROVIDER_REGISTRY } from './messaging-provider.interface.js';
import { SavedRepliesController } from './saved-replies.controller.js';
import { SavedRepliesService } from './saved-replies.service.js';

@Module({
  imports: [CustomersModule, SubscriptionsModule, QualityModule],
  controllers: [ConversationsController, SavedRepliesController, AttachmentsLocalController],
  providers: [
    MessagingPolicyService,
    LoopbackMessagingProvider,
    {
      provide: MESSAGING_PROVIDER_REGISTRY,
      inject: [LoopbackMessagingProvider],
      useFactory: createMessagingProviderMap,
    },
    ConversationsService,
    MessagesService,
    InternalNotesService,
    SavedRepliesService,
  ],
  exports: [
    ConversationsService,
    MessagesService,
    InternalNotesService,
    SavedRepliesService,
    MessagingPolicyService,
    MESSAGING_PROVIDER_REGISTRY,
  ],
})
export class InboxModule {}
