import {
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { parseWorkerEnv, type WorkerEnv } from '@operix/config';
import { Worker } from 'bullmq';
import { pino } from 'pino';
import { AutomationProcessor } from './automation.processor.js';
import { BillingSchedulerProcessor } from './billing-scheduler.processor.js';
import { DlqListenerService } from './common/dlq-listener.service.js';
import { CourierProcessor } from './courier.processor.js';
import { MessageOutboundProcessor } from './message-outbound.processor.js';
import { NotificationsProcessor } from './notifications.processor.js';
import { OutboxRelayProcessor } from './outbox-relay.processor.js';
import { PrivacyProcessor } from './privacy.processor.js';
import { QaSamplingProcessor } from './qa-sampling.processor.js';
import { ReportExportProcessor } from './report-export.processor.js';
import { RetentionScheduler } from './retention.scheduler.js';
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
    DlqListenerService,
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
    PrivacyProcessor,
    RetentionScheduler,
  ],
  exports: [
    DlqListenerService,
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
    PrivacyProcessor,
    RetentionScheduler,
  ],
})
export class WorkerModule implements OnApplicationBootstrap {
  constructor(
    @Inject(DlqListenerService) private readonly dlqListener: DlqListenerService,
    @Inject(OutboxRelayProcessor) private readonly outboxRelay: OutboxRelayProcessor,
    @Inject(MessageOutboundProcessor) private readonly messageOutbound: MessageOutboundProcessor,
    @Inject(WebhookIngestionProcessor) private readonly webhookIngestion: WebhookIngestionProcessor,
    @Inject(VerificationProcessor) private readonly verification: VerificationProcessor,
    @Inject(CourierProcessor) private readonly courier: CourierProcessor,
    @Inject(AutomationProcessor) private readonly automation: AutomationProcessor,
    @Inject(NotificationsProcessor) private readonly notifications: NotificationsProcessor,
    @Inject(SlaMonitorProcessor) private readonly slaMonitor: SlaMonitorProcessor,
    @Inject(QaSamplingProcessor) private readonly qaSampling: QaSamplingProcessor,
    @Inject(ReportExportProcessor) private readonly reportExport: ReportExportProcessor,
    @Inject(BillingSchedulerProcessor) private readonly billingScheduler: BillingSchedulerProcessor,
    @Inject(PrivacyProcessor) private readonly privacy: PrivacyProcessor,
    @Inject(RetentionScheduler) private readonly retention: RetentionScheduler,
  ) {}

  onApplicationBootstrap(): void {
    const processors: unknown[] = [
      this.outboxRelay,
      this.messageOutbound,
      this.webhookIngestion,
      this.verification,
      this.courier,
      this.automation,
      this.notifications,
      this.slaMonitor,
      this.qaSampling,
      this.reportExport,
      this.billingScheduler,
      this.privacy,
      this.retention,
    ];

    for (const proc of processors) {
      if (!proc || typeof proc !== 'object') continue;
      const record = proc as Record<string, unknown>;
      for (const field of ['worker', 'bookingWorker', 'trackingWorker']) {
        const candidate = record[field];
        if (candidate instanceof Worker) {
          this.dlqListener.attachWorker(candidate.name, candidate);
        }
      }
    }
  }
}
