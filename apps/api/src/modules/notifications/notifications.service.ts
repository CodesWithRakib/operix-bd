import { Inject, Injectable, Logger } from '@nestjs/common';
import { NOTIFICATIONS_QUEUE } from '@operix/config';
import {
  assertPiiSafePreview,
  NotificationCategorySchema,
  type NotificationChannel,
  type NotificationDeliveryDto,
  type NotificationDeliveriesQueryDto,
  type NotificationDto,
  type NotificationPrefDto,
  type NotificationSeverity,
  type NotificationsQueryDto,
  type NotificationTemplateDto,
  type NotificationTemplatesQueryDto,
  type UpdateNotificationPrefsDto,
  type UpsertNotificationTemplateDto,
} from '@operix/contracts';
import { and, asc, desc, eq, gt, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildPaginationMeta,
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  notificationDeliveries,
  notificationPreferences,
  notifications,
  notificationTemplates,
  tenants,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import { BtrcSmsAdapter } from '../../integrations/comms/btrc-sms.adapter.js';
import { EmailAdapter } from '../../integrations/comms/email.adapter.js';
import { WebPushAdapter } from '../../integrations/comms/web-push.adapter.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { QuietHoursService } from './quiet-hours.service.js';
import { TemplateRendererService } from './template-renderer.service.js';

interface CursorPayload {
  createdAt: string;
  id: string;
}

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id }),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(raw: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<CursorPayload>;
    if (
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      Number.isNaN(Date.parse(parsed.createdAt))
    ) {
      throw new Error('Malformed cursor');
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new DomainException('VALIDATION_ERROR', 'Invalid notification pagination cursor.');
  }
}

export interface DispatchNotificationInput {
  tenantId: string | null;
  recipientUserId: string;
  category?: string;
  severity?: NotificationSeverity;
  eventKey: string;
  vars?: Record<string, string | number | boolean | null | undefined>;
  fallbackTitle: string;
  fallbackBody: string;
  actionUrl?: string | null;
  dedupKey?: string | null;
  locale?: 'en' | 'bn';
  channels?: NotificationChannel[];
  smsRecipient?: {
    subjectType?: 'CLIENT' | 'CUSTOMER' | 'VISITOR';
    subjectId?: string | null;
    msisdn?: string | null;
  };
  deliverInline?: boolean;
}

function mapNotificationRow(row: typeof notifications.$inferSelect): NotificationDto {
  return {
    id: row.id,
    tenantId: row.tenantId,
    recipientUserId: row.recipientUserId,
    category: row.category,
    severity: row.severity as NotificationSeverity,
    eventKey: row.eventKey,
    title: row.title,
    body: row.body,
    actionUrl: row.actionUrl,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(QuietHoursService) private readonly quietHours: QuietHoursService,
    @Inject(TemplateRendererService) private readonly templateRenderer: TemplateRendererService,
    @Inject(EmailAdapter) private readonly emailAdapter: EmailAdapter,
    @Inject(BtrcSmsAdapter) private readonly smsAdapter: BtrcSmsAdapter,
    @Inject(WebPushAdapter) private readonly webPushAdapter: WebPushAdapter,
  ) {}

  async dispatch(input: DispatchNotificationInput): Promise<{
    deduplicated: boolean;
    notification: NotificationDto | null;
  }> {
    const severity: NotificationSeverity = input.severity ?? 'NORMAL';
    const category = input.category ?? 'GENERAL';
    const vars = input.vars ?? {};
    const channels: NotificationChannel[] =
      input.channels && input.channels.length > 0 ? input.channels : ['IN_APP'];

    let resolvedLocale: 'en' | 'bn' = input.locale ?? 'en';
    if (!input.locale && input.tenantId) {
      const [tenantRow] = await this.tenantDb.withSystemBypass((tx) =>
        tx
          .select({ locale: tenants.locale })
          .from(tenants)
          .where(eq(tenants.id, input.tenantId!))
          .limit(1),
      );
      if (tenantRow?.locale === 'bn') {
        resolvedLocale = 'bn';
      }
    }

    const renderedInApp = await this.templateRenderer.render({
      tenantId: input.tenantId,
      eventKey: input.eventKey,
      channel: 'IN_APP',
      locale: resolvedLocale,
      vars,
      fallbackSubject: input.fallbackTitle,
      fallbackBody: input.fallbackBody,
    });

    const decision = await this.quietHours.evaluateUserPolicy({
      userId: input.recipientUserId,
      tenantId: input.tenantId,
      category,
      severity,
    });

    const txResult = await this.tenantDb.withSystemBypass(async (tx) => {
      const [inserted] = await tx
        .insert(notifications)
        .values({
          tenantId: input.tenantId,
          recipientUserId: input.recipientUserId,
          category,
          severity,
          eventKey: input.eventKey,
          title: (renderedInApp.subject ?? input.fallbackTitle).slice(0, 200),
          body: renderedInApp.body,
          actionUrl: input.actionUrl ?? null,
          dedupKey: input.dedupKey ?? null,
        })
        .onConflictDoNothing()
        .returning();

      if (!inserted) {
        return {
          deduplicated: true as const,
          notification: null,
          unreadCount: 0,
          recipientEmail: null as string | null,
          outboxIds: [] as string[],
          inlineChannels: [] as NotificationChannel[],
        };
      }

      const [unreadRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(notifications)
        .where(
          and(
            eq(notifications.recipientUserId, input.recipientUserId),
            isNull(notifications.readAt),
          ),
        );

      const [recipientUser] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.recipientUserId))
        .limit(1);

      await tx.insert(notificationDeliveries).values({
        tenantId: input.tenantId,
        notificationId: inserted.id,
        channel: 'IN_APP',
        provider: 'SOCKET_IO_REDIS',
        status: decision.inAppAllowed ? 'DELIVERED' : 'UNKNOWN',
        errorMessage: decision.inAppAllowed ? null : 'Suppressed by user IN_APP preference',
        sentAt: decision.inAppAllowed ? new Date() : null,
      });

      const outboxIds: string[] = [];
      const inlineChannels: NotificationChannel[] = [];

      for (const ch of channels) {
        if (ch === 'IN_APP') continue;

        const suppression = this.quietHours.shouldSuppressChannel({
          channel: ch,
          decision,
        });
        if (suppression.suppressed) {
          await tx.insert(notificationDeliveries).values({
            tenantId: input.tenantId,
            notificationId: inserted.id,
            channel: ch,
            provider: 'QUIET_HOURS_POLICY',
            status: 'UNKNOWN',
            errorMessage: suppression.reason,
          });
          continue;
        }

        if (input.deliverInline) {
          inlineChannels.push(ch);
        } else {
          const outboxId = await this.outboxService.writeInTx(tx, {
            tenantId: input.tenantId,
            aggregateType: 'notification',
            aggregateId: inserted.id,
            eventName: `notify.${ch.toLowerCase()}`,
            queueName: NOTIFICATIONS_QUEUE,
            payload: {
              notificationId: inserted.id,
              tenantId: input.tenantId,
              recipientUserId: input.recipientUserId,
              recipientEmail: recipientUser?.email ?? null,
              channel: ch,
              eventKey: input.eventKey,
              locale: resolvedLocale,
              severity,
              vars,
              title: inserted.title,
              body: inserted.body,
              actionUrl: inserted.actionUrl,
              smsRecipient: input.smsRecipient ?? null,
              pushSubscription: decision.pushSubscription,
            },
          });
          outboxIds.push(outboxId);
        }
      }

      return {
        deduplicated: false as const,
        notification: mapNotificationRow(inserted),
        unreadCount: unreadRow?.total ?? 1,
        recipientEmail: recipientUser?.email ?? null,
        outboxIds,
        inlineChannels,
      };
    });

    if (txResult.deduplicated || !txResult.notification) {
      return { deduplicated: true, notification: null };
    }

    for (const outboxId of txResult.outboxIds) {
      await this.outboxService.notifyRelayBestEffort(outboxId);
    }

    if (decision.inAppAllowed) {
      await this.realtimeEmitter
        .emitNotificationCreated(input.recipientUserId, {
          notification: txResult.notification,
          unreadCount: txResult.unreadCount,
        })
        .catch(() => undefined);
    }

    for (const ch of txResult.inlineChannels) {
      await this.deliverInlineChannel({
        channel: ch,
        notification: txResult.notification,
        locale: resolvedLocale,
        vars,
        recipientEmail: txResult.recipientEmail,
        pushSubscription: decision.pushSubscription,
        smsRecipient: input.smsRecipient,
      });
    }

    return {
      deduplicated: false,
      notification: txResult.notification,
    };
  }

  private async deliverInlineChannel(input: {
    channel: NotificationChannel;
    notification: NotificationDto;
    locale: 'en' | 'bn';
    vars: Record<string, string | number | boolean | null | undefined>;
    recipientEmail: string | null;
    pushSubscription: ReturnType<typeof Object> | null;
    smsRecipient?: DispatchNotificationInput['smsRecipient'];
  }): Promise<void> {
    try {
      const rendered = await this.templateRenderer.render({
        tenantId: input.notification.tenantId,
        eventKey: input.notification.eventKey,
        channel: input.channel,
        locale: input.locale,
        vars: input.vars,
        fallbackSubject: input.notification.title,
        fallbackBody: input.notification.body,
      });

      if (input.channel === 'EMAIL') {
        const res = input.recipientEmail
          ? await this.emailAdapter.sendEmail({
              to: input.recipientEmail,
              subject: rendered.subject ?? input.notification.title,
              html: rendered.htmlBody ?? rendered.body,
              text: rendered.body,
            })
          : {
              status: 'FAILED' as const,
              provider: 'SMTP_EMAIL',
              providerMessageId: null,
              errorMessage: 'Recipient email address missing',
            };

        await this.tenantDb.withSystemBypass((tx) =>
          tx.insert(notificationDeliveries).values({
            tenantId: input.notification.tenantId,
            notificationId: input.notification.id,
            channel: 'EMAIL',
            provider: res.provider,
            providerMessageId: res.providerMessageId,
            status: res.status,
            errorMessage: res.errorMessage,
            sentAt: res.status === 'SENT' ? new Date() : null,
          }),
        );
        return;
      }

      if (input.channel === 'WEB_PUSH') {
        const res = await this.webPushAdapter.sendPush({
          subscription: input.pushSubscription as never,
          title: rendered.subject ?? input.notification.title,
          body: rendered.body,
          actionUrl: input.notification.actionUrl,
        });

        await this.tenantDb.withSystemBypass((tx) =>
          tx.insert(notificationDeliveries).values({
            tenantId: input.notification.tenantId,
            notificationId: input.notification.id,
            channel: 'WEB_PUSH',
            provider: res.provider,
            providerMessageId: res.providerMessageId,
            status: res.status,
            errorMessage: res.errorMessage,
            sentAt: res.status === 'SENT' ? new Date() : null,
          }),
        );
        return;
      }

      if (input.channel === 'SMS') {
        const res = await this.smsAdapter.sendSms({
          tenantId: input.notification.tenantId,
          subjectType: input.smsRecipient?.subjectType ?? 'CUSTOMER',
          subjectId: input.smsRecipient?.subjectId ?? null,
          msisdn: input.smsRecipient?.msisdn ?? '',
          message: rendered.body,
        });

        await this.tenantDb.withSystemBypass((tx) =>
          tx.insert(notificationDeliveries).values({
            tenantId: input.notification.tenantId,
            notificationId: input.notification.id,
            channel: 'SMS',
            provider: res.provider,
            providerMessageId: res.providerMessageId,
            status: res.status,
            errorMessage: res.errorMessage,
            sentAt: res.status === 'SENT' ? new Date() : null,
          }),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        { notificationId: input.notification.id, channel: input.channel, err: msg },
        'External notification delivery failed cleanly without propagating error',
      );
      await this.tenantDb
        .withSystemBypass((tx) =>
          tx.insert(notificationDeliveries).values({
            tenantId: input.notification.tenantId,
            notificationId: input.notification.id,
            channel: input.channel,
            provider: input.channel,
            status: 'FAILED',
            errorMessage: msg.slice(0, 500),
          }),
        )
        .catch(() => undefined);
    }
  }

  async listNotifications(
    principal: AuthenticatedPrincipal,
    query: NotificationsQueryDto,
  ): Promise<PaginatedResult<NotificationDto>> {
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    return this.tenantDb.withUser(principal.userId, async (tx) => {
      const filters: SQL[] = [eq(notifications.recipientUserId, principal.userId)];

      if (query.unreadOnly) {
        filters.push(isNull(notifications.readAt));
      }
      if (query.category) {
        filters.push(eq(notifications.category, query.category));
      }
      if (query.updatedAfter) {
        filters.push(gt(notifications.createdAt, new Date(query.updatedAfter)));
      }
      if (cursor) {
        const cursorDate = new Date(cursor.createdAt);
        filters.push(
          sql`(${notifications.createdAt}, ${notifications.id}) < (${cursorDate}, ${cursor.id}::uuid)`,
        );
      }

      const rows = await tx
        .select()
        .from(notifications)
        .where(and(...filters))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const last = sliced[sliced.length - 1];

      return new PaginatedResult(sliced.map(mapNotificationRow), {
        type: 'cursor',
        limit: query.limit,
        hasMore,
        nextCursor: hasMore && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null,
      });
    });
  }

  async getUnreadCount(principal: AuthenticatedPrincipal): Promise<{ unreadCount: number }> {
    return this.tenantDb.withUser(principal.userId, async (tx) => {
      const [row] = await tx
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.recipientUserId, principal.userId), isNull(notifications.readAt)));
      return { unreadCount: row?.cnt ?? 0 };
    });
  }

  async markRead(
    principal: AuthenticatedPrincipal,
    notificationId: string,
  ): Promise<NotificationDto> {
    return this.tenantDb.withUser(principal.userId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.id, notificationId),
            eq(notifications.recipientUserId, principal.userId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Notification not found.');
      }

      if (existing.readAt) {
        return mapNotificationRow(existing);
      }

      const [updated] = await tx
        .update(notifications)
        .set({ readAt: new Date() })
        .where(eq(notifications.id, existing.id))
        .returning();

      return mapNotificationRow(updated ?? existing);
    });
  }

  async markAllRead(principal: AuthenticatedPrincipal): Promise<{ updatedCount: number }> {
    return this.tenantDb.withUser(principal.userId, async (tx) => {
      const updated = await tx
        .update(notifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(notifications.recipientUserId, principal.userId),
            isNull(notifications.readAt),
          ),
        )
        .returning({ id: notifications.id });

      return { updatedCount: updated.length };
    });
  }

  async listDeliveries(
    principal: AuthenticatedPrincipal,
    query: NotificationDeliveriesQueryDto,
  ): Promise<PaginatedResult<NotificationDeliveryDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withUser(principal.userId, async (tx) => {
      const filters: SQL[] = [eq(notifications.recipientUserId, principal.userId)];
      if (query.notificationId) {
        filters.push(eq(notificationDeliveries.notificationId, query.notificationId));
      }
      if (query.channel) {
        filters.push(eq(notificationDeliveries.channel, query.channel));
      }
      if (query.status) {
        filters.push(eq(notificationDeliveries.status, query.status as never));
      }

      const whereClause = and(...filters);

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(notificationDeliveries)
        .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          createdAt: notificationDeliveries.createdAt,
          channel: notificationDeliveries.channel,
          status: notificationDeliveries.status,
          provider: notificationDeliveries.provider,
          sentAt: notificationDeliveries.sentAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(notificationDeliveries.createdAt),
      );

      const rows = await tx
        .select({ delivery: notificationDeliveries })
        .from(notificationDeliveries)
        .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items: NotificationDeliveryDto[] = rows.map(({ delivery }) => ({
        id: delivery.id,
        notificationId: delivery.notificationId,
        channel: delivery.channel as NotificationDeliveryDto['channel'],
        provider: delivery.provider,
        providerMessageId: delivery.providerMessageId,
        status: delivery.status,
        errorMessage: delivery.errorMessage,
        sentAt: delivery.sentAt ? delivery.sentAt.toISOString() : null,
        createdAt: delivery.createdAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }

  async getPreferences(principal: AuthenticatedPrincipal): Promise<NotificationPrefDto[]> {
    const rows = await this.tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, principal.userId)),
    );

    const byCategory = new Map(rows.map((r) => [r.category, r]));
    const generalRow = byCategory.get('GENERAL');
    const nowIso = new Date().toISOString();

    return NotificationCategorySchema.options.map((cat) => {
      const row = byCategory.get(cat);
      return {
        id: row?.id ?? `default-${cat}`,
        userId: principal.userId,
        category: cat,
        inAppEnabled: row ? row.inAppEnabled : true,
        emailEnabled: row ? row.emailEnabled : true,
        pushEnabled: row ? row.pushEnabled : false,
        quietHoursStart: row?.quietHoursStart ? String(row.quietHoursStart).slice(0, 5) : null,
        quietHoursEnd: row?.quietHoursEnd ? String(row.quietHoursEnd).slice(0, 5) : null,
        hasPushSubscription: Boolean(
          row?.pushSubscriptionJson ?? generalRow?.pushSubscriptionJson,
        ),
        updatedAt: row ? row.updatedAt.toISOString() : nowIso,
      };
    });
  }

  async updatePreferences(input: {
    principal: AuthenticatedPrincipal;
    dto: UpdateNotificationPrefsDto;
    ipAddress: string | null;
  }): Promise<NotificationPrefDto[]> {
    await this.tenantDb.withSystemBypass(async (tx) => {
      const now = new Date();

      for (const item of input.dto.preferences) {
        const pushSub =
          item.category === 'GENERAL' && input.dto.pushSubscription !== undefined
            ? input.dto.pushSubscription
            : undefined;

        const [existing] = await tx
          .select()
          .from(notificationPreferences)
          .where(
            and(
              eq(notificationPreferences.userId, input.principal.userId),
              eq(notificationPreferences.category, item.category),
            ),
          )
          .limit(1);

        if (existing) {
          await tx
            .update(notificationPreferences)
            .set({
              inAppEnabled: item.inAppEnabled,
              emailEnabled: item.emailEnabled,
              pushEnabled: item.pushEnabled,
              quietHoursStart: item.quietHoursStart ?? null,
              quietHoursEnd: item.quietHoursEnd ?? null,
              ...(pushSub !== undefined ? { pushSubscriptionJson: pushSub } : {}),
              updatedAt: now,
            })
            .where(eq(notificationPreferences.id, existing.id));
        } else {
          await tx.insert(notificationPreferences).values({
            userId: input.principal.userId,
            category: item.category,
            inAppEnabled: item.inAppEnabled,
            emailEnabled: item.emailEnabled,
            pushEnabled: item.pushEnabled,
            quietHoursStart: item.quietHoursStart ?? null,
            quietHoursEnd: item.quietHoursEnd ?? null,
            pushSubscriptionJson: pushSub ?? null,
            updatedAt: now,
          });
        }
      }

      if (
        input.dto.pushSubscription !== undefined &&
        !input.dto.preferences.some((p) => p.category === 'GENERAL')
      ) {
        const [generalRow] = await tx
          .select()
          .from(notificationPreferences)
          .where(
            and(
              eq(notificationPreferences.userId, input.principal.userId),
              eq(notificationPreferences.category, 'GENERAL'),
            ),
          )
          .limit(1);

        if (generalRow) {
          await tx
            .update(notificationPreferences)
            .set({ pushSubscriptionJson: input.dto.pushSubscription, updatedAt: now })
            .where(eq(notificationPreferences.id, generalRow.id));
        } else {
          await tx.insert(notificationPreferences).values({
            userId: input.principal.userId,
            category: 'GENERAL',
            pushSubscriptionJson: input.dto.pushSubscription,
            updatedAt: now,
          });
        }
      }

      await this.auditService.record(tx, {
        tenantId: input.principal.activeTenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'notifications.prefs_updated',
        entityType: 'notification_preferences',
        entityId: input.principal.userId,
        afterData: {
          categoriesUpdated: input.dto.preferences.map((p) => p.category),
          hasPushSubscriptionUpdate: input.dto.pushSubscription !== undefined,
        },
        ipAddress: input.ipAddress,
      });
    });

    return this.getPreferences(input.principal);
  }

  async listTemplates(
    principal: AuthenticatedPrincipal,
    query: NotificationTemplatesQueryDto = { page: 1, limit: 25, sortOrder: 'desc' },
  ): Promise<PaginatedResult<NotificationTemplateDto>> {
    const scopeTenantId = principal.activeTenantId;
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [
        scopeTenantId
          ? or(
              eq(notificationTemplates.tenantId, scopeTenantId),
              isNull(notificationTemplates.tenantId),
            )!
          : isNull(notificationTemplates.tenantId),
      ];
      if (query.channel) {
        filters.push(eq(notificationTemplates.channel, query.channel));
      }
      if (query.locale) {
        filters.push(eq(notificationTemplates.locale, query.locale));
      }
      if (query.isActive !== undefined) {
        filters.push(eq(notificationTemplates.isActive, query.isActive));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(notificationTemplates.eventKey, pattern),
            ilike(notificationTemplates.subject, pattern),
            ilike(notificationTemplates.bodyTemplate, pattern),
          )!,
        );
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(notificationTemplates)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          eventKey: notificationTemplates.eventKey,
          channel: notificationTemplates.channel,
          locale: notificationTemplates.locale,
          isActive: notificationTemplates.isActive,
          updatedAt: notificationTemplates.updatedAt,
        },
        query.sortBy,
        query.sortOrder,
        asc(notificationTemplates.eventKey),
        asc(notificationTemplates.channel),
        asc(notificationTemplates.locale),
      );

      const rows = await tx
        .select()
        .from(notificationTemplates)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.id,
          tenantId: r.tenantId,
          eventKey: r.eventKey,
          channel: r.channel as NotificationTemplateDto['channel'],
          locale: r.locale,
          subject: r.subject,
          bodyTemplate: r.bodyTemplate,
          isActive: r.isActive,
          updatedAt: r.updatedAt.toISOString(),
        })),
        buildPaginationMeta(query.page, query.limit, total),
      );
    });
  }

  async upsertTemplate(input: {
    principal: AuthenticatedPrincipal;
    dto: UpsertNotificationTemplateDto;
    ipAddress: string | null;
  }): Promise<NotificationTemplateDto> {
    try {
      assertPiiSafePreview({
        channel: input.dto.channel,
        subject: input.dto.subject ?? null,
        bodyTemplate: input.dto.bodyTemplate,
      });
    } catch (err) {
      throw new DomainException(
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Notification template failed PII preview check.',
      );
    }

    const targetTenantId =
      input.dto.tenantId !== undefined ? input.dto.tenantId : input.principal.activeTenantId;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx
        .select()
        .from(notificationTemplates)
        .where(
          and(
            targetTenantId
              ? eq(notificationTemplates.tenantId, targetTenantId)
              : isNull(notificationTemplates.tenantId),
            eq(notificationTemplates.eventKey, input.dto.eventKey),
            eq(notificationTemplates.channel, input.dto.channel),
            eq(notificationTemplates.locale, input.dto.locale),
          ),
        )
        .limit(1);

      const now = new Date();
      let saved: typeof notificationTemplates.$inferSelect | undefined;
      if (existing) {
        [saved] = await tx
          .update(notificationTemplates)
          .set({
            subject: input.dto.subject ?? null,
            bodyTemplate: input.dto.bodyTemplate,
            isActive: input.dto.isActive,
            updatedAt: now,
          })
          .where(eq(notificationTemplates.id, existing.id))
          .returning();
      } else {
        [saved] = await tx
          .insert(notificationTemplates)
          .values({
            tenantId: targetTenantId ?? null,
            eventKey: input.dto.eventKey,
            channel: input.dto.channel,
            locale: input.dto.locale,
            subject: input.dto.subject ?? null,
            bodyTemplate: input.dto.bodyTemplate,
            isActive: input.dto.isActive,
            updatedAt: now,
          })
          .returning();
      }

      if (!saved) {
        throw new Error('Failed upserting notification template');
      }

      await this.auditService.record(tx, {
        tenantId: saved.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'notifications.template_updated',
        entityType: 'notification_template',
        entityId: saved.id,
        afterData: {
          eventKey: saved.eventKey,
          channel: saved.channel,
          locale: saved.locale,
        },
        ipAddress: input.ipAddress,
      });

      return {
        id: saved.id,
        tenantId: saved.tenantId,
        eventKey: saved.eventKey,
        channel: saved.channel as NotificationTemplateDto['channel'],
        locale: saved.locale,
        subject: saved.subject,
        bodyTemplate: saved.bodyTemplate,
        isActive: saved.isActive,
        updatedAt: saved.updatedAt.toISOString(),
      };
    });
  }
}
