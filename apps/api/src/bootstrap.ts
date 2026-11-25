import { type INestApplication, type NestInterceptor } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { API_PREFIX } from '@operix/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter.js';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor.js';
import { ApiEnvService } from './core/config/core-config.module.js';
import { IdempotencyInterceptor } from './core/idempotency/idempotency.module.js';

export function configureApiApp(app: INestApplication): void {
  const envService = app.get(ApiEnvService);

  app.setGlobalPrefix(API_PREFIX);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: envService.env.CORS_ORIGINS,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Id', 'X-Request-Id', 'X-CSRF-Token', 'Idempotency-Key'],
  });

  const interceptors: NestInterceptor[] = [new ResponseEnvelopeInterceptor()];
  try {
    interceptors.push(app.get(IdempotencyInterceptor, { strict: false }));
  } catch {
    // Minimal test modules that omit IdempotencyModule skip idempotency interceptor
  }
  app.useGlobalInterceptors(...interceptors);
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks();

  if (envService.env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Operix BD API')
      .setDescription('Multi-tenant managed e-commerce operations platform API v1')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }
}
