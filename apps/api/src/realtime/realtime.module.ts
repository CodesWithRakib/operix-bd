import { Global, Module } from '@nestjs/common';
import { AccessControlModule } from '../modules/access-control/access-control.module.js';
import { RealtimeEmitterService } from './realtime-emitter.service.js';
import { RealtimeGateway } from './realtime.gateway.js';
import { SocketAuthService } from './socket-auth.service.js';

@Global()
@Module({
  imports: [AccessControlModule],
  providers: [SocketAuthService, RealtimeEmitterService, RealtimeGateway],
  exports: [RealtimeEmitterService, SocketAuthService],
})
export class RealtimeModule {}
