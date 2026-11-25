import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LoggerModule } from 'nestjs-pino';
import { CoreConfigModule, ApiEnvService } from './core/config/core-config.module.js';
import { correlationMiddleware, PINO_REDACT_PATHS } from './core/observability/correlation.js';
import { HealthModule } from './modules/health/health.module.js';

@Module({
  imports: [
    CoreConfigModule,
    LoggerModule.forRootAsync({
      inject: [ApiEnvService],
      useFactory: (envService: ApiEnvService) => ({
        pinoHttp: {
          level: envService.env.LOG_LEVEL,
          redact: PINO_REDACT_PATHS,
          genReqId: (req) => {
            const incoming = req.headers['x-request-id'];
            return typeof incoming === 'string' && incoming.trim().length > 0 ? incoming.trim() : randomUUID();
          },
          transport:
            envService.env.NODE_ENV === 'development'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
        },
      }),
    }),
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(correlationMiddleware).forRoutes('*');
  }
}
