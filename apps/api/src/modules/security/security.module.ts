import { Module } from '@nestjs/common';
import { ApiKeysController } from './api-keys.controller.js';
import { ApiKeysService } from './api-keys.service.js';
import { ConsentsController } from './consents.controller.js';
import { ConsentsService } from './consents.service.js';
import { DataRequestsController } from './data-requests.controller.js';
import { DataRequestsService } from './data-requests.service.js';

@Module({
  controllers: [DataRequestsController, ApiKeysController, ConsentsController],
  providers: [DataRequestsService, ApiKeysService, ConsentsService],
  exports: [DataRequestsService, ApiKeysService, ConsentsService],
})
export class SecurityModule {}
