import { Module } from '@nestjs/common';
import { MetaOAuthClient } from '../../integrations/messaging/meta-oauth.client.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsService } from './channels.service.js';
import { OAuthEphemeralStore } from './oauth-ephemeral.store.js';

@Module({
  controllers: [ChannelsController],
  providers: [ChannelsService, MetaOAuthClient, OAuthEphemeralStore],
  exports: [ChannelsService],
})
export class ChannelsModule {}
