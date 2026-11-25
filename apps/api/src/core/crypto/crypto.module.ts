import { Global, Module } from '@nestjs/common';
import { AesGcmService } from './aes-gcm.service.js';
import { BlindIndexService } from './blind-index.service.js';

@Global()
@Module({
  providers: [AesGcmService, BlindIndexService],
  exports: [AesGcmService, BlindIndexService],
})
export class CryptoModule {}
