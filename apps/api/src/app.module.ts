import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { SentryModule } from '@sentry/nestjs/setup';
import { randomUUID } from 'node:crypto';
import { LoggerModule } from 'nestjs-pino';
import { EntitlementGuard } from './common/guards/entitlement.guard.js';
import { TenantMembershipGuard } from './common/guards/tenant-membership.guard.js';
import { MaintenanceGuard } from './modules/platform/maintenance.guard.js';
import { PlatformModule } from './modules/platform/platform.module.js';
import { AuditModule } from './core/audit/audit.module.js';
import { CoreConfigModule, ApiEnvService } from './core/config/core-config.module.js';
import { CryptoModule } from './core/crypto/crypto.module.js';
import { DatabaseModule } from './core/database/database.module.js';
import { IdempotencyModule } from './core/idempotency/idempotency.module.js';
import { MailerModule } from './core/mailer/mailer.module.js';
import {
  correlationMiddleware,
  PINO_REDACT_PATHS,
  scrubPinoPayload,
} from './core/observability/correlation.js';
import { OutboxModule } from './core/outbox/outbox.module.js';
import { RedisModule } from './core/redis/redis.module.js';
import { StorageModule } from './core/storage/storage.module.js';
import { AccessControlModule } from './modules/access-control/access-control.module.js';
import { CsrfGuard } from './modules/access-control/guards/csrf.guard.js';
import { JwtAuthGuard } from './modules/access-control/guards/jwt-auth.guard.js';
import { PermissionGuard } from './modules/access-control/guards/permission.guard.js';
import { AdminUsersModule } from './modules/admin-users/admin-users.module.js';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module.js';
import { AutomationModule } from './modules/automation/automation.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ChannelsModule } from './modules/channels/channels.module.js';
import { ClientsModule } from './modules/clients/clients.module.js';
import { CourierModule } from './modules/courier/courier.module.js';
import { CrmModule } from './modules/crm/crm.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InboxModule } from './modules/inbox/inbox.module.js';
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js';
import { MarketingModule } from './modules/marketing/marketing.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { QualityModule } from './modules/quality/quality.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { ReturnsModule } from './modules/returns/returns.module.js';
import { SecurityModule } from './modules/security/security.module.js';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { VerificationModule } from './modules/verification/verification.module.js';
import { WebhooksModule } from './modules/webhooks/webhooks.module.js';
import { WidgetGatewayModule } from './modules/widget-gateway/widget-gateway.module.js';
import { WorkforceModule } from './modules/workforce/workforce.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({
  imports: [
    SentryModule.forRoot(),
    CoreConfigModule,
    LoggerModule.forRootAsync({
      inject: [ApiEnvService],
      useFactory: (envService: ApiEnvService) => ({
        pinoHttp: {
          level: envService.env.LOG_LEVEL,
          redact: PINO_REDACT_PATHS,
          formatters: {
            log: (obj: Record<string, unknown>) => scrubPinoPayload(obj),
          },
          genReqId: (req) => {
            const incoming = req.headers['x-request-id'];
            return typeof incoming === 'string' && incoming.trim().length > 0
              ? incoming.trim()
              : randomUUID();
          },
          transport:
            envService.env.NODE_ENV === 'development'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
        },
      }),
    }),
    DatabaseModule,
    RedisModule,
    StorageModule,
    CryptoModule,
    AuditModule,
    OutboxModule,
    IdempotencyModule,
    MailerModule,
    AccessControlModule,
    RealtimeModule,
    AuthModule,
    AdminUsersModule,
    AuditLogsModule,
    SubscriptionsModule,
    ClientsModule,
    CrmModule,
    CustomersModule,
    InboxModule,
    ChannelsModule,
    CatalogModule,
    OrdersModule,
    VerificationModule,
    CourierModule,
    ReturnsModule,
    KnowledgeModule,
    AutomationModule,
    WorkforceModule,
    TasksModule,
    QualityModule,
    ReportsModule,
    FinanceModule,
    SupportModule,
    WebhooksModule,
    WidgetGatewayModule,
    MarketingModule,
    HealthModule,
    PlatformModule,
    NotificationsModule,
    SecurityModule,
  ],
  providers: [
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useExisting: CsrfGuard },
    { provide: APP_GUARD, useExisting: TenantMembershipGuard },
    { provide: APP_GUARD, useExisting: PermissionGuard },
    { provide: APP_GUARD, useExisting: EntitlementGuard },
    { provide: APP_GUARD, useExisting: MaintenanceGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(correlationMiddleware).forRoutes('*');
  }
}
