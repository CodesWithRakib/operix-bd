import { Injectable, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { parseWorkerEnv, type WorkerEnv } from '@operix/config';
import { pino } from 'pino';
import { CourierProcessor } from './courier.processor.js';
import { AutomationProcessor } from './automation.processor.js';
import { BillingSchedulerProcessor } from './billing-scheduler.processor.js';
import { MessageOutboundProcessor } from './message-outbound.processor.js';
import { NotificationsProcessor } from './notifications.processor.js';
import { OutboxRelayProcessor } from './outbox-relay.processor.js';
import { QaSamplingProcessor } from './qa-sampling.processor.js';
import { ReportExportProcessor } from './report-export.processor.js';
import { SlaMonitorProcessor } from './sla-monitor.processor.js';
import { VerificationProcessor } from './verification.processor.js';
import { WebhookIngestionProcessor } from './webhook-ingestion.processor.js';

@Injectable()
export class WorkerHeartbeatService implements OnModuleInit, OnModuleDestroy {
  readonly env: WorkerEnv = parseWorkerEnv(process.env);
  private readonly logger = pino({ level: this.env.LOG_LEVEL, name: 'operix-worker' });
  private shuttingDown = false;

  onModuleInit(): void {
    this.logger.info({ nodeEnv: this.env.NODE_ENV }, 'Operix worker foundation initialized');
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
    this.logger.info('Operix worker graceful shutdown completed');
  }

  isHealthy(): boolean {
    return !this.shuttingDown;
  }
}

@Module({
  providers: [
    WorkerHeartbeatService,
    OutboxRelayProcessor,
    MessageOutboundProcessor,
    WebhookIngestionProcessor,
    VerificationProcessor,
    CourierProcessor,
    AutomationProcessor,
    NotificationsProcessor,
    SlaMonitorProcessor,
    QaSamplingProcessor,
    ReportExportProcessor,
    BillingSchedulerProcessor,
  ],
  exports: [
    WorkerHeartbeatService,
    OutboxRelayProcessor,
    MessageOutboundProcessor,
    WebhookIngestionProcessor,
    VerificationProcessor,
    CourierProcessor,
    AutomationProcessor,
    NotificationsProcessor,
    SlaMonitorProcessor,
    QaSamplingProcessor,
    ReportExportProcessor,
    BillingSchedulerProcessor,
  ],
})
export class WorkerModule {}
