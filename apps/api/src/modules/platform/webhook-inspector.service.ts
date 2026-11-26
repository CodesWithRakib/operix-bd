import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type {
  ReplayWebhookDto,
  WebhookEventDto,
  WebhookEventsQueryDto,
} from '@operix/contracts';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { webhookEvents } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { WebhooksService } from '../webhooks/webhooks.service.js';

export const WEBHOOK_INGESTION_QUEUE = 'webhook-ingestion' as const;

@Injectable()
export class WebhookInspectorService implements OnModuleDestroy {
  private readonly webhookQueue: Queue;

  constructor(
    @Inject(WebhooksService) private readonly webhooksService: WebhooksService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(ApiEnvService) envService: ApiEnvService,
  ) {
    this.webhookQueue = new Queue(WEBHOOK_INGESTION_QUEUE, {
      connection: {
        url: envService.env.REDIS_URL,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: (times: number) => (times <= 1 ? 100 : null),
      },
    });
    this.webhookQueue.on('error', () => {
      // Redis unavailability falls back to outbox_events table safely
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.webhookQueue.close().catch(() => undefined);
  }

  async listWebhooks(query: WebhookEventsQueryDto): Promise<PaginatedResult<WebhookEventDto>> {
    return this.webhooksService.listPlatformWebhookEvents(query);
  }

  async replayWebhook(input: {
    eventId: string;
    dto: ReplayWebhookDto;
    principal: AuthenticatedPrincipal;
    ipAddress: string | null;
  }): Promise<WebhookEventDto> {
    const reason = input.dto.reason.trim();
    if (reason.length < 10) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Webhook replay requires a clear operator reason (minimum 10 characters).',
      );
    }

    const { dto, outboxId, payloadItem, tenantId } = await this.tenantDb.withSystemBypass(
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(webhookEvents)
          .where(eq(webhookEvents.id, input.eventId))
          .for('update');

        if (!existing) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Webhook event not found.');
        }

        if (!existing.signatureValid) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Refusing to replay webhook event with signature_valid = false.',
          );
        }

        if (existing.status === 'PROCESSED') {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            'Webhook event is already PROCESSED and cannot be replayed.',
          );
        }

        const [updated] = await tx
          .update(webhookEvents)
          .set({
            status: 'QUEUED',
            errorMessage: null,
            processedAt: null,
          })
          .where(eq(webhookEvents.id, existing.id))
          .returning();

        if (!updated) {
          throw new Error('Failed queuing webhook event for replay');
        }

        const outboxEventId = await this.outboxService.writeInTx(tx, {
          tenantId: updated.tenantId,
          aggregateType: 'webhook_event',
          aggregateId: updated.id,
          eventName: 'webhook.process',
          queueName: WEBHOOK_INGESTION_QUEUE,
          payload: {
            webhookEventId: updated.id,
            tenantId: updated.tenantId,
            isReplay: true,
            item: updated.payloadSanitized,
          },
        });

        await this.auditService.record(tx, {
          tenantId: updated.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'platform.webhook_replayed',
          entityType: 'webhook_event',
          entityId: updated.id,
          beforeData: { status: existing.status, errorMessage: existing.errorMessage },
          afterData: {
            status: updated.status,
            provider: updated.provider,
            externalEventId: updated.externalEventId,
            isReplay: true,
          },
          reason,
          ipAddress: input.ipAddress,
        });

        return {
          outboxId: outboxEventId,
          payloadItem: updated.payloadSanitized,
          tenantId: updated.tenantId,
          dto: {
            id: updated.id,
            provider: updated.provider,
            externalEventId: updated.externalEventId,
            tenantId: updated.tenantId,
            signatureValid: updated.signatureValid,
            status: updated.status,
            errorMessage: updated.errorMessage,
            payloadSanitized: (updated.payloadSanitized ?? {}) as Record<string, unknown>,
            receivedAt: updated.receivedAt.toISOString(),
            processedAt: updated.processedAt?.toISOString() ?? null,
          } satisfies WebhookEventDto,
        };
      },
    );

    await this.outboxService.notifyRelayBestEffort(outboxId);
    try {
      await this.webhookQueue.add(
        'webhook.replay',
        {
          outboxEventId: outboxId,
          tenantId,
          aggregateType: 'webhook_event',
          aggregateId: dto.id,
          payload: {
            webhookEventId: dto.id,
            tenantId,
            isReplay: true,
            item: payloadItem,
          },
        },
        {
          jobId: `replay-${dto.id}-${dto.status}`,
          attempts: 3,
          removeOnComplete: true,
        },
      );
    } catch {
      // Relay queue & outbox row remain authoritative when Redis is unreachable
    }

    return dto;
  }
}
