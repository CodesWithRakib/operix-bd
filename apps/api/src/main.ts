import '@operix/config/load-env';
import './instrument.js';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApiApp } from './bootstrap.js';
import { ApiEnvService } from './core/config/core-config.module.js';
import { attachRealtimeAdapter } from './realtime/redis-io.adapter.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  configureApiApp(app);
  await attachRealtimeAdapter(app);

  const envService = app.get(ApiEnvService);
  await app.listen(envService.env.PORT);
}

void bootstrap();
