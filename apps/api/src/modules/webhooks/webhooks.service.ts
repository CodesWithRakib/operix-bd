import { timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  normalizeMetaWebhookPayload,
  sanitizeWebhookPayload,
  type NormalizedMetaExtractedItem,
  type WebhookEventDto,
  type WebhookEventsQueryDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  channelConnections,
  conversations,
  messages,
  securityEvents,
  webhookEvents,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { verifyMetaSignature256 } from '../../integrations/messaging/meta-webhook-security.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import { MessagesService } from '../inbox/messages.service.js';

const DEV_FALLBACK_APP_SECRET = 'dev-meta-app-secret-replace-in-prod-01';
const DEV_FALLBACK_VERIFY_TOKEN = 'operix-meta-verify-dev';

@Injectable()
export class WebhooksService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(MessagesService) private readonly messagesService: MessagesService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  get appSecret(): string {
    if (this.envService.env.META_APP_SECRET) {
      return this.envService.env.META_APP_SECRET;
    }
    if (this.envService.env.NODE_ENV === 'production' || this.envService.env.NODE_ENV === 'staging') {
      throw new DomainException(
        'CHANNEL_NOT_CONNECTED',
        'META_APP_SECRET is required in staging/production to verify webhook signatures.',
      );
    }
    return DEV_FALLBACK_APP_SECRET;
  }

  get verifyToken(): string {
    return this.envService.env.META_WEBHOOK_VERIFY_TOKEN || DEV_FALLBACK_VERIFY_TOKEN;
  }

  verifyChallenge(query: {
    mode?: string;
    verifyToken?: string;
    challenge?: string;
  }): string {
    if (query.mode !== 'subscribe' || !query.verifyToken || !query.challenge) {
      throw new DomainException('PERMISSION_DENIED', 'Invalid webhook verification challenge parameters.');
    }

    const expected = Buffer.from(this.verifyToken, 'utf8');
    const supplied = Buffer.from(query.verifyToken, 'utf8');
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
      throw new DomainException('PERMISSION_DENIED', 'Webhook verify token mismatch.');
    }

    return query.challenge;
  }

  async ingestMetaEvents(input: {
    providerParam: string;
    rawBody: Buffer;
    signatureHeader: string | undefined;
    parsedBody: unknown;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<{
    received: boolean;
    acceptedCount: number;
    deduplicatedCount: number;
    webhookEventIds: string[];
  }> {
    const validSig = verifyMetaSignature256(input.rawBody, input.signatureHeader, this.appSecret);
    if (!validSig) {
      await this.tenantDb.withSystemBypass((tx) =>
        tx.insert(securityEvents).values({
          eventType: 'WEBHOOK_SIGNATURE_INVALID',
          severity: 'HIGH',
          details: {
            provider: input.providerParam,
            hasSignatureHeader: Boolean(input.signatureHeader),
            payloadBytes: input.rawBody.byteLength,
          },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        }),
      );
      throw new DomainException(
        'PERMISSION_DENIED',
        'Invalid webhook X-Hub-Signature-256 signature.',
      );
    }

    const extracted = normalizeMetaWebhookPayload(input.parsedBody, input.providerParam);
    if (extracted.length === 0) {
      return {
        received: true,
        acceptedCount: 0,
        deduplicatedCount: 0,
        webhookEventIds: [],
      };
    }

    const outboxToNotify: string[] = [];
    const webhookEventIds: string[] = [];
    let acceptedCount = 0;
    let deduplicatedCount = 0;

    await this.tenantDb.withSystemBypass(async (tx) => {
      for (const item of extracted) {
        const channel = item.kind === 'INBOUND_EVENT' ? item.event.channel : item.channel;
        const extAccountId =
          item.kind === 'INBOUND_EVENT' ? item.event.externalAccountId : item.externalAccountId;
        const extEventId =
          item.kind === 'INBOUND_EVENT' ? item.event.externalEventId : item.externalEventId;
        const providerName =
          item.kind === 'INBOUND_EVENT' ? item.event.provider : item.provider;

        const [conn] = await tx
          .select({ id: channelConnections.id, tenantId: channelConnections.tenantId })
          .from(channelConnections)
          .where(
            and(
              eq(channelConnections.channel, channel),
              eq(channelConnections.externalAccountId, extAccountId),
            ),
          )
          .limit(1);

        const sanitized = sanitizeWebhookPayload(item) as Record<string, unknown>;

        const inserted = await tx
          .insert(webhookEvents)
          .values({
            provider: providerName,
            externalEventId: extEventId,
            tenantId: conn?.tenantId ?? null,
            signatureValid: true,
            payloadSanitized: sanitized,
            status: conn ? 'QUEUED' : 'IGNORED_DUPLICATE',
            errorMessage: conn ? null : `No channel connection for (${channel}, ${extAccountId})`,
          })
          .onConflictDoNothing({
            target: [webhookEvents.provider, webhookEvents.externalEventId],
          })
          .returning({ id: webhookEvents.id });

        const created = inserted[0];
        if (!created) {
          deduplicatedCount += 1;
          continue;
        }

        webhookEventIds.push(created.id);
        acceptedCount += 1;

        if (conn) {
          const outboxId = await this.outboxService.writeInTx(tx, {
            tenantId: conn.tenantId,
            aggregateType: 'webhook_event',
            aggregateId: created.id,
            eventName: 'webhook.process',
            queueName: 'webhook-ingestion',
            payload: {
              webhookEventId: created.id,
              tenantId: conn.tenantId,
              item,
            },
          });
          outboxToNotify.push(outboxId);

          await this.auditService.record(tx, {
            tenantId: conn.tenantId,
            actorType: 'INTEGRATION_SERVICE',
            action: 'webhook.ingested',
            entityType: 'webhook_event',
            entityId: created.id,
            afterData: { provider: providerName, externalEventId: extEventId, kind: item.kind },
            ipAddress: input.ipAddress,
          });
        }
      }
    });

    for (const evtId of outboxToNotify) {
      await this.outboxService.notifyRelayBestEffort(evtId);
    }

    return {
      received: true,
      acceptedCount,
      deduplicatedCount,
      webhookEventIds,
    };
  }

  /**
   * Executes normalized webhook item immediately (also mirrored by Worker WebhookIngestionProcessor).
   */
  async processNormalizedWebhookItem(
    webhookEventId: string,
    item: NormalizedMetaExtractedItem,
  ): Promise<void> {
    if (item.kind === 'INBOUND_EVENT') {
      await this.messagesService.ingestNormalizedEvent(item.event);
      await this.tenantDb.withSystemBypass((tx) =>
        tx
          .update(webhookEvents)
          .set({ status: 'PROCESSED', processedAt: new Date(), errorMessage: null })
          .where(eq(webhookEvents.id, webhookEventId)),
      );
      return;
    }

    // STATUS_RECEIPT -> update outbound delivery_status & broadcast live
    const statusChanges = await this.tenantDb.withSystemBypass(async (tx) => {
      const [conn] = await tx
        .select({ id: channelConnections.id, tenantId: channelConnections.tenantId })
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.channel, item.channel),
            eq(channelConnections.externalAccountId, item.externalAccountId),
          ),
        )
        .limit(1);

      if (!conn) {
        return [];
      }

      const now = new Date();
      let updatedRows: Array<{
        id: string;
        conversationId: string;
        externalMessageId: string | null;
        sentAt: Date | null;
      }> = [];

      if (item.targetExternalMessageIds.length > 0) {
        updatedRows = await tx
          .update(messages)
          .set({
            deliveryStatus: item.deliveryStatus,
            deliveredAt: item.deliveryStatus === 'DELIVERED' ? now : undefined,
            readAt: item.deliveryStatus === 'READ' ? now : undefined,
            providerErrorCode: item.providerErrorCode,
            providerErrorMessage: item.providerErrorMessage,
          })
          .where(
            and(
              eq(messages.tenantId, conn.tenantId),
              inArray(messages.externalMessageId, item.targetExternalMessageIds),
            ),
          )
          .returning({
            id: messages.id,
            conversationId: messages.conversationId,
            externalMessageId: messages.externalMessageId,
            sentAt: messages.sentAt,
          });
      } else if (item.deliveryStatus === 'READ' && item.watermarkMs && item.externalThreadId) {
        const [convo] = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(
            and(
              eq(conversations.tenantId, conn.tenantId),
              eq(conversations.channelConnectionId, conn.id),
              eq(conversations.externalThreadId, item.externalThreadId),
            ),
          )
          .limit(1);

        if (convo) {
          const watermarkDate = new Date(item.watermarkMs);
          updatedRows = await tx
            .update(messages)
            .set({ deliveryStatus: 'READ', readAt: now })
            .where(
              and(
                eq(messages.tenantId, conn.tenantId),
                eq(messages.conversationId, convo.id),
                eq(messages.direction, 'OUTBOUND'),
                inArray(messages.deliveryStatus, ['SENT', 'DELIVERED']),
                lte(messages.createdAt, watermarkDate),
              ),
            )
            .returning({
              id: messages.id,
              conversationId: messages.conversationId,
              externalMessageId: messages.externalMessageId,
              sentAt: messages.sentAt,
            });
        }
      }

      await tx
        .update(webhookEvents)
        .set({ status: 'PROCESSED', processedAt: now, errorMessage: null })
        .where(eq(webhookEvents.id, webhookEventId));

      return updatedRows.map((r) => ({
        tenantId: conn.tenantId,
        conversationId: r.conversationId,
        messageId: r.id,
        deliveryStatus: item.deliveryStatus,
        externalMessageId: r.externalMessageId,
        providerErrorCode: item.providerErrorCode,
        providerErrorMessage: item.providerErrorMessage,
        sentAt: r.sentAt?.toISOString() ?? null,
      }));
    });

    for (const evt of statusChanges) {
      await this.realtimeEmitter.emitMessageStatusChanged(evt);
    }
  }

  async listPlatformWebhookEvents(
    query: WebhookEventsQueryDto,
  ): Promise<PaginatedResult<WebhookEventDto>> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (query.provider) {
        filters.push(eq(webhookEvents.provider, query.provider));
      }
      if (query.status) {
        filters.push(eq(webhookEvents.status, query.status));
      }
      if (query.tenantId) {
        filters.push(eq(webhookEvents.tenantId, query.tenantId));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(webhookEvents.provider, pattern),
            ilike(webhookEvents.externalEventId, pattern),
            ilike(webhookEvents.errorMessage, pattern),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(webhookEvents)
        .where(whereClause);

      const total = countRow?.total ?? 0;
      const offset = (query.page - 1) * query.limit;

      const orderExprs = resolveSortOrder(
        {
          provider: webhookEvents.provider,
          externalEventId: webhookEvents.externalEventId,
          status: webhookEvents.status,
          signatureValid: webhookEvents.signatureValid,
          receivedAt: webhookEvents.receivedAt,
          processedAt: webhookEvents.processedAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(webhookEvents.receivedAt),
      );

      const rows = await tx
        .select()
        .from(webhookEvents)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const data: WebhookEventDto[] = rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        externalEventId: r.externalEventId,
        tenantId: r.tenantId,
        signatureValid: r.signatureValid,
        status: r.status,
        errorMessage: r.errorMessage,
        payloadSanitized: (r.payloadSanitized ?? {}) as Record<string, unknown>,
        receivedAt: r.receivedAt.toISOString(),
        processedAt: r.processedAt?.toISOString() ?? null,
      }));

      return new PaginatedResult(data, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }
}
