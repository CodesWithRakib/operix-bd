import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  WIDGET_MESSAGE_RATE_LIMIT_MAX,
  WIDGET_RATE_LIMIT_WINDOW_SECONDS,
  WIDGET_SESSION_RATE_LIMIT_MAX,
  WIDGET_VISITOR_JWT_TTL_SECONDS,
} from '@operix/config';
import {
  generateWidgetPublicKey,
  isOriginAllowed,
  normalizeOriginHeader,
  validateAllowedWidgetOrigin,
  type PublicWidgetConfigDto,
  type SendWidgetMessageDto,
  type SendWidgetMessageResponseDto,
  type UpdateWidgetConfigDto,
  type WidgetConfigDto,
  type WidgetMessageDto,
  type WidgetMessagesQueryDto,
  type WidgetSessionRequestDto,
  type WidgetSessionResponseDto,
} from '@operix/contracts';
import { and, desc, eq, inArray, lt, ne, or } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import {
  channelConnections,
  chatWidgetConfigs,
  chatWidgetVisitors,
  conversations,
  messages,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { MessagesService } from '../inbox/messages.service.js';
import { WidgetTokenService, type WidgetVisitorPrincipal } from './widget-token.service.js';

@Injectable()
export class WidgetGatewayService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(MessagesService) private readonly messagesService: MessagesService,
    @Inject(WidgetTokenService) private readonly tokenService: WidgetTokenService,
  ) {}

  private buildEmbedScript(widgetKey: string): string {
    const cdnUrl = this.envService.env.WIDGET_CDN_URL.replace(/\/+$/, '');
    const apiBase = `${this.envService.env.API_PUBLIC_URL.replace(/\/+$/, '')}/api/v1`;
    return `<script src="${cdnUrl}" data-widget-key="${widgetKey}" data-api-url="${apiBase}" defer></script>`;
  }

  private resolveRequestOrigin(originHeader?: string, refererHeader?: string): string | null {
    if (originHeader) {
      return normalizeOriginHeader(originHeader);
    }
    if (refererHeader) {
      return normalizeOriginHeader(refererHeader);
    }
    return null;
  }

  private assertOriginAllowed(
    origin: string | null,
    allowedOrigins: readonly string[],
  ): void {
    if (!isOriginAllowed(origin, allowedOrigins)) {
      throw new DomainException(
        'PERMISSION_DENIED',
        `Origin "${origin ?? 'missing'}" is not authorized for this website chat widget.`,
      );
    }
  }

  private async lookupWidgetByKey(widgetKey: string): Promise<{
    config: typeof chatWidgetConfigs.$inferSelect;
    channelConnection: typeof channelConnections.$inferSelect;
  }> {
    const found = await this.tenantDb.withSystemBypass(async (tx) => {
      const rows = await tx
        .select({
          config: chatWidgetConfigs,
          channelConnection: channelConnections,
        })
        .from(chatWidgetConfigs)
        .innerJoin(
          channelConnections,
          eq(channelConnections.id, chatWidgetConfigs.channelConnectionId),
        )
        .where(eq(chatWidgetConfigs.widgetKey, widgetKey))
        .limit(1);

      return rows[0] ?? null;
    });

    if (!found) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Website chat widget key not found.');
    }
    return found;
  }

  async getPublicConfig(input: {
    widgetKey: string;
    originHeader?: string;
    refererHeader?: string;
  }): Promise<PublicWidgetConfigDto> {
    const { config, channelConnection } = await this.lookupWidgetByKey(input.widgetKey);
    const origin = this.resolveRequestOrigin(input.originHeader, input.refererHeader);
    this.assertOriginAllowed(origin, config.allowedOrigins);

    if (!config.isEnabled || channelConnection.status === 'DISCONNECTED') {
      throw new DomainException('CHANNEL_NOT_CONNECTED', 'Website chat widget is currently disabled.');
    }

    return {
      widgetKey: config.widgetKey,
      isEnabled: config.isEnabled,
      brandColor: config.brandColor,
      welcomeMessageBn: config.welcomeMessageBn,
      welcomeMessageEn: config.welcomeMessageEn,
    };
  }

  async createOrResumeSession(input: {
    dto: WidgetSessionRequestDto;
    originHeader?: string;
    refererHeader?: string;
    ipAddress: string | null;
  }): Promise<WidgetSessionResponseDto> {
    const { config, channelConnection } = await this.lookupWidgetByKey(input.dto.widgetKey);
    const origin = this.resolveRequestOrigin(input.originHeader, input.refererHeader);
    this.assertOriginAllowed(origin, config.allowedOrigins);

    if (!config.isEnabled || channelConnection.status === 'DISCONNECTED') {
      throw new DomainException('CHANNEL_NOT_CONNECTED', 'Website chat widget is currently disabled.');
    }

    await this.tokenService.consumeRateLimit({
      bucketKey: `session:${config.tenantId}:${input.ipAddress ?? 'unknown'}`,
      maxRequests: WIDGET_SESSION_RATE_LIMIT_MAX,
      windowSeconds: WIDGET_RATE_LIMIT_WINDOW_SECONDS,
    });

    const visitorTokenId = input.dto.visitorTokenId?.trim() || `vis_${randomUUID()}`;
    const phoneEncrypted = input.dto.phone ? this.aes.encrypt(input.dto.phone, 'pii') : null;

    const result = await this.tenantDb.withTenant(config.tenantId, async (tx) => {
      const now = new Date();
      const [existing] = await tx
        .select()
        .from(chatWidgetVisitors)
        .where(
          and(
            eq(chatWidgetVisitors.tenantId, config.tenantId),
            eq(chatWidgetVisitors.visitorTokenId, visitorTokenId),
          ),
        )
        .limit(1);

      let visitorRow: typeof chatWidgetVisitors.$inferSelect;
      if (existing) {
        const [updated] = await tx
          .update(chatWidgetVisitors)
          .set({
            displayName: input.dto.displayName ?? existing.displayName,
            phoneEncrypted: phoneEncrypted ?? existing.phoneEncrypted,
            consentGiven: true,
            lastSeenAt: now,
          })
          .where(eq(chatWidgetVisitors.id, existing.id))
          .returning();
        if (!updated) {
          throw new Error('Failed to update widget visitor session');
        }
        visitorRow = updated;
      } else {
        const [created] = await tx
          .insert(chatWidgetVisitors)
          .values({
            tenantId: config.tenantId,
            visitorTokenId,
            displayName: input.dto.displayName ?? null,
            phoneEncrypted,
            consentGiven: true,
            lastSeenAt: now,
          })
          .returning();
        if (!created) {
          throw new Error('Failed to create widget visitor session');
        }
        visitorRow = created;
      }

      const [existingConvo] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.tenantId, config.tenantId),
            eq(conversations.channelConnectionId, config.channelConnectionId),
            eq(conversations.externalThreadId, visitorTokenId),
            ne(conversations.status, 'ARCHIVED'),
          ),
        )
        .orderBy(desc(conversations.lastMessageAt))
        .limit(1);

      return {
        visitorId: visitorRow.id,
        displayName: visitorRow.displayName,
        conversationId: existingConvo?.id ?? null,
      };
    });

    const visitorJwt = await this.tokenService.signVisitorJwt({
      visitorId: result.visitorId,
      visitorTokenId,
      tenantId: config.tenantId,
      conversationId: result.conversationId,
      displayName: result.displayName,
    });

    return {
      visitorJwt,
      visitorTokenId,
      conversationId: result.conversationId,
      expiresInSeconds: WIDGET_VISITOR_JWT_TTL_SECONDS,
    };
  }

  private assertScopeConsistency(
    visitor: WidgetVisitorPrincipal,
    requestedTenantHeader?: string,
    requestedConvoQuery?: string,
  ): void {
    if (requestedTenantHeader && requestedTenantHeader !== visitor.tenantId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Widget visitor session cannot access a different tenant workspace.',
      );
    }
    if (
      requestedConvoQuery &&
      visitor.conversationId &&
      requestedConvoQuery !== visitor.conversationId
    ) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Widget visitor session cannot access another conversation thread.',
      );
    }
  }

  async listVisitorMessages(input: {
    visitor: WidgetVisitorPrincipal;
    query: WidgetMessagesQueryDto;
    requestedTenantHeader?: string;
    requestedConvoQuery?: string;
  }): Promise<PaginatedResult<WidgetMessageDto>> {
    this.assertScopeConsistency(
      input.visitor,
      input.requestedTenantHeader,
      input.requestedConvoQuery,
    );

    if (!input.visitor.conversationId) {
      if (input.requestedConvoQuery) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Widget visitor session does not own the requested conversation.',
        );
      }
      return new PaginatedResult([], {
        type: 'cursor',
        limit: input.query.limit,
        nextCursor: null,
        hasMore: false,
      });
    }

    return this.tenantDb.withTenant(input.visitor.tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          externalThreadId: conversations.externalThreadId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.tenantId, input.visitor.tenantId),
            eq(conversations.id, input.visitor.conversationId!),
            eq(conversations.externalThreadId, input.visitor.visitorTokenId),
          ),
        )
        .limit(1);

      if (!convo) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Conversation does not belong to active visitor session.',
        );
      }

      const filters = [
        eq(messages.tenantId, input.visitor.tenantId),
        eq(messages.conversationId, convo.id),
        or(
          eq(messages.direction, 'INBOUND'),
          and(
            eq(messages.direction, 'OUTBOUND'),
            inArray(messages.deliveryStatus, ['QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ']),
          ),
        )!,
      ];

      if (input.query.cursor) {
        const cursorDate = new Date(input.query.cursor);
        if (!Number.isNaN(cursorDate.getTime())) {
          filters.push(lt(messages.createdAt, cursorDate));
        }
      }

      const rowsDesc = await tx
        .select()
        .from(messages)
        .where(and(...filters))
        .orderBy(desc(messages.createdAt))
        .limit(input.query.limit + 1);

      const hasMore = rowsDesc.length > input.query.limit;
      const sliced = rowsDesc.slice(0, input.query.limit);
      const nextCursor =
        hasMore && sliced.length > 0 ? sliced[sliced.length - 1]!.createdAt.toISOString() : null;

      const items: WidgetMessageDto[] = sliced.reverse().map((m) => ({
        id: m.id,
        conversationId: m.conversationId,
        direction: m.direction,
        senderType: m.senderType,
        body: m.body,
        deliveryStatus: m.deliveryStatus,
        tempId: m.direction === 'INBOUND' ? m.externalMessageId : null,
        createdAt: m.createdAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'cursor',
        limit: input.query.limit,
        nextCursor,
        hasMore,
      });
    });
  }

  async postVisitorMessage(input: {
    visitor: WidgetVisitorPrincipal;
    dto: SendWidgetMessageDto;
    originHeader?: string;
    refererHeader?: string;
    requestedTenantHeader?: string;
    requestedConvoQuery?: string;
  }): Promise<SendWidgetMessageResponseDto> {
    this.assertScopeConsistency(
      input.visitor,
      input.requestedTenantHeader,
      input.requestedConvoQuery,
    );

    const origin = this.resolveRequestOrigin(input.originHeader, input.refererHeader);

    const context = await this.tenantDb.withTenant(input.visitor.tenantId, async (tx) => {
      const [cfgRow] = await tx
        .select({
          config: chatWidgetConfigs,
          channelConnection: channelConnections,
        })
        .from(chatWidgetConfigs)
        .innerJoin(
          channelConnections,
          eq(channelConnections.id, chatWidgetConfigs.channelConnectionId),
        )
        .where(eq(chatWidgetConfigs.tenantId, input.visitor.tenantId))
        .limit(1);

      if (!cfgRow || !cfgRow.config.isEnabled || cfgRow.channelConnection.status === 'DISCONNECTED') {
        throw new DomainException('CHANNEL_NOT_CONNECTED', 'Website chat widget is currently disabled.');
      }

      if (origin) {
        this.assertOriginAllowed(origin, cfgRow.config.allowedOrigins);
      }

      const [visitorRow] = await tx
        .select()
        .from(chatWidgetVisitors)
        .where(
          and(
            eq(chatWidgetVisitors.tenantId, input.visitor.tenantId),
            eq(chatWidgetVisitors.visitorTokenId, input.visitor.visitorTokenId),
          ),
        )
        .limit(1);

      if (!visitorRow || !visitorRow.consentGiven) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Explicit visitor consent is required to send messages.',
        );
      }

      await tx
        .update(chatWidgetVisitors)
        .set({ lastSeenAt: new Date() })
        .where(eq(chatWidgetVisitors.id, visitorRow.id));

      return {
        config: cfgRow.config,
        externalAccountId: cfgRow.channelConnection.externalAccountId,
        visitorRow,
      };
    });

    await this.tokenService.consumeRateLimit({
      bucketKey: `msg:${input.visitor.tenantId}:${input.visitor.visitorTokenId}`,
      maxRequests: WIDGET_MESSAGE_RATE_LIMIT_MAX,
      windowSeconds: WIDGET_RATE_LIMIT_WINDOW_SECONDS,
    });

    const senderPhone = context.visitorRow.phoneEncrypted
      ? this.aes.decrypt(context.visitorRow.phoneEncrypted, 'pii')
      : undefined;

    const ingested = await this.messagesService.ingestNormalizedEvent({
      provider: 'WEBSITE_CHAT',
      channel: 'WEBSITE_CHAT',
      externalAccountId: context.externalAccountId,
      externalEventId: `widget:${input.visitor.visitorTokenId}:${input.dto.tempId}`,
      eventType: 'MESSAGE_RECEIVED',
      externalThreadId: input.visitor.visitorTokenId,
      externalUserId: input.visitor.visitorTokenId,
      externalMessageId: input.dto.tempId,
      senderDisplayName: context.visitorRow.displayName ?? 'Website Visitor',
      senderPhone: senderPhone ?? null,
      messageType: 'TEXT',
      body: input.dto.text,
      attachments: [],
      occurredAt: new Date().toISOString(),
      rawSanitized: { tempId: input.dto.tempId, origin },
    });

    if (!ingested.messageId) {
      throw new Error('Failed to persist website widget message');
    }

    const msgDto = await this.tenantDb.withTenant(input.visitor.tenantId, async (tx) => {
      const [msgRow] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.tenantId, input.visitor.tenantId),
            eq(messages.id, ingested.messageId!),
          ),
        )
        .limit(1);

      if (!msgRow) {
        throw new Error('Saved widget message not found');
      }

      const dto: WidgetMessageDto = {
        id: msgRow.id,
        conversationId: msgRow.conversationId,
        direction: msgRow.direction,
        senderType: msgRow.senderType,
        body: msgRow.body,
        deliveryStatus: msgRow.deliveryStatus,
        tempId: input.dto.tempId,
        createdAt: msgRow.createdAt.toISOString(),
      };
      return dto;
    });

    const refreshedVisitorJwt =
      input.visitor.conversationId !== ingested.conversationId
        ? await this.tokenService.signVisitorJwt({
            visitorId: input.visitor.visitorId,
            visitorTokenId: input.visitor.visitorTokenId,
            tenantId: input.visitor.tenantId,
            conversationId: ingested.conversationId,
            displayName: context.visitorRow.displayName,
          })
        : null;

    return {
      message: msgDto,
      conversationId: ingested.conversationId,
      refreshedVisitorJwt,
    };
  }

  private async ensureTenantWidgetConfigTx(tenantId: string) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(chatWidgetConfigs)
        .where(eq(chatWidgetConfigs.tenantId, tenantId))
        .limit(1);

      if (existing) {
        return existing;
      }

      const extAccountId = `widget_${tenantId}`;
      let [conn] = await tx
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.tenantId, tenantId),
            eq(channelConnections.channel, 'WEBSITE_CHAT'),
          ),
        )
        .limit(1);

      if (!conn) {
        const [createdConn] = await tx
          .insert(channelConnections)
          .values({
            tenantId,
            channel: 'WEBSITE_CHAT',
            externalAccountId: extAccountId,
            displayName: 'Website Live Chat Widget',
            status: 'ACTIVE',
            metadata: { adapter: 'WIDGET_GATEWAY' },
            lastSyncedAt: new Date(),
          })
          .returning();
        if (!createdConn) {
          throw new Error('Failed to provision WEBSITE_CHAT channel connection');
        }
        conn = createdConn;
      }

      const defaultOrigins: string[] = [];
      if (this.envService.env.NODE_ENV !== 'production') {
        defaultOrigins.push('http://localhost:5000');
      }

      const [created] = await tx
        .insert(chatWidgetConfigs)
        .values({
          tenantId,
          widgetKey: generateWidgetPublicKey(),
          channelConnectionId: conn.id,
          allowedOrigins: defaultOrigins,
          brandColor: '#0F172A',
          welcomeMessageBn: 'আসসালামু আলাইকুম! আমাদের স্টোর লাইভ চ্যাটে আপনাকে স্বাগতম। কীভাবে সাহায্য করতে পারি?',
          welcomeMessageEn: 'Assalamu alaikum! Welcome to our live store chat. How can we assist today?',
          isEnabled: true,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to provision chat_widget_configs row');
      }

      return created;
    });
  }

  async getTenantWidgetConfig(tenantId: string): Promise<WidgetConfigDto> {
    const row = await this.ensureTenantWidgetConfigTx(tenantId);
    return {
      id: row.id,
      tenantId: row.tenantId,
      channelConnectionId: row.channelConnectionId,
      widgetKey: row.widgetKey,
      allowedOrigins: row.allowedOrigins ?? [],
      brandColor: row.brandColor,
      welcomeMessageBn: row.welcomeMessageBn,
      welcomeMessageEn: row.welcomeMessageEn,
      isEnabled: row.isEnabled,
      embedScript: this.buildEmbedScript(row.widgetKey),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async updateTenantWidgetConfig(input: {
    tenantId: string;
    actorUserId: string;
    dto: UpdateWidgetConfigDto;
    ipAddress: string | null;
  }): Promise<WidgetConfigDto> {
    const allowHttpLocalhost = this.envService.env.NODE_ENV !== 'production';
    const normalizedOrigins: string[] = [];
    for (const raw of input.dto.allowedOrigins) {
      let validated: string;
      try {
        validated = validateAllowedWidgetOrigin(raw, allowHttpLocalhost);
      } catch (err) {
        throw new DomainException(
          'VALIDATION_ERROR',
          err instanceof Error ? err.message : `Invalid origin "${raw}"`,
          { fieldErrors: { allowedOrigins: [err instanceof Error ? err.message : 'Invalid origin'] } },
        );
      }
      if (!normalizedOrigins.includes(validated)) {
        normalizedOrigins.push(validated);
      }
    }

    const existing = await this.ensureTenantWidgetConfigTx(input.tenantId);

    const updated = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const now = new Date();
      const [row] = await tx
        .update(chatWidgetConfigs)
        .set({
          allowedOrigins: normalizedOrigins,
          brandColor: input.dto.brandColor.toUpperCase(),
          welcomeMessageBn: input.dto.welcomeMessageBn,
          welcomeMessageEn: input.dto.welcomeMessageEn,
          isEnabled: input.dto.isEnabled,
          updatedAt: now,
        })
        .where(eq(chatWidgetConfigs.id, existing.id))
        .returning();

      if (!row) {
        throw new Error('Failed to update chat_widget_configs');
      }

      await tx
        .update(channelConnections)
        .set({
          status: input.dto.isEnabled ? 'ACTIVE' : 'DISCONNECTED',
          updatedAt: now,
        })
        .where(eq(channelConnections.id, existing.channelConnectionId));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        actorType: 'USER',
        action: 'widget.config_updated',
        entityType: 'chat_widget_config',
        entityId: row.id,
        beforeData: {
          allowedOrigins: existing.allowedOrigins,
          brandColor: existing.brandColor,
          isEnabled: existing.isEnabled,
        },
        afterData: {
          allowedOrigins: normalizedOrigins,
          brandColor: row.brandColor,
          isEnabled: row.isEnabled,
        },
        ipAddress: input.ipAddress,
      });

      return row;
    });

    return {
      id: updated.id,
      tenantId: updated.tenantId,
      channelConnectionId: updated.channelConnectionId,
      widgetKey: updated.widgetKey,
      allowedOrigins: updated.allowedOrigins ?? [],
      brandColor: updated.brandColor,
      welcomeMessageBn: updated.welcomeMessageBn,
      welcomeMessageEn: updated.welcomeMessageEn,
      isEnabled: updated.isEnabled,
      embedScript: this.buildEmbedScript(updated.widgetKey),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }
}
