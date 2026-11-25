import { Global, Injectable, Module } from '@nestjs/common';
import { type ApiEnv, parseApiEnv } from '@operix/config';

@Injectable()
export class ApiEnvService {
  readonly env: ApiEnv;

  constructor() {
    this.env = parseApiEnv(process.env);
  }
}

@Global()
@Module({
  providers: [ApiEnvService],
  exports: [ApiEnvService],
})
export class CoreConfigModule {}
