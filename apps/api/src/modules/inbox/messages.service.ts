import { Inject, Injectable } from '@nestjs/common';
import {
  decodeMessageCursor,
  encodeMessageCursor,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type AttachmentInputDto,
  type ChannelType,
  type ConnectionStatus,
  type ConversationStatus,
  type DeliveryStatus,
  type MessageAttachmentDto,
  type MessageDirection,
  type MessageDto,
  type MessageSenderType,
  type MessagesCursorQueryDto,
  type MessageType,
  type NormalizedWebhookEvent,
  type PresignAttachmentDto,
  type PresignAttachmentResponseDto,
  type SendMessageDto,
} from '@operix/contracts';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  channelConnections,
  conversations,
  messageAttachments,
  messages,
  subscriptions,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { CustomersService } from '../customers/customers.service.js';
import { SlaClockService } from '../quality/sla-clock.service.js';
import { UsageMeteringService } from '../subscriptions/usage-metering.service.js';
import { ConversationsService } from './conversations.service.js';
import { MessagingPolicyService } from './messaging-policy.service.js';

@Injectable()
export class MessagesService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(ConversationsService) private readonly conversationsService: ConversationsService,
    @Inject(MessagingPolicyService) private readonly policyService: MessagingPolicyService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(CustomersService) private readonly customersService: CustomersService,
    @Inject(UsageMeteringService) private readonly usageMetering: UsageMeteringService,
    @Inject(SlaClockService) private readonly slaClockService: SlaClockService,
  ) {}

  private async loadSignedAttachmentsMap(
    tx: OperixTx,
    tenantId: string,
    messageIds: string[],
  ): Promise<Map<string, MessageAttachmentDto[]>> {
    const map = new Map<string, MessageAttachmentDto[]>();
    if (messageIds.length === 0) {
      return map;
    }

    const rows = await tx
      .select()
      .from(messageAttachments)
      .where(
        and(
          eq(messageAttachments.tenantId, tenantId),
          inArray(messageAttachments.messageId, messageIds),
        ),
      )
      .orderBy(asc(messageAttachments.createdAt));

    for (const row of rows) {
      const signedUrl = await this.storageService.createSignedDownloadUrl(row.storageObjectKey);
      const list = map.get(row.messageId) ?? [];
      list.push({
        id: row.id,
        fileName: row.fileName,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        storageObjectKey: row.storageObjectKey,
        signedUrl,
      });
      map.set(row.messageId, list);
    }
    return map;
  }

  private toMessageDto(
    row: {
      id: string;
      tenantId: string;
      conversationId: string;
      externalMessageId: string | null;
      direction: string;
      senderType: string;
      messageType: string;
      body: string | null;
      replyToMessageId: string | null;
      deliveryStatus: string;
      sentByUserId: string | null;
      sentByUserName: string | null;
      providerErrorCode: string | null;
      providerErrorMessage: string | null;
      sentAt: Date | null;
      deliveredAt: Date | null;
      readAt: Date | null;
      createdAt: Date;
    },
    attachments: MessageAttachmentDto[],
  ): MessageDto {
    return {
      id: row.id,
      tenantId: row.tenantId,
      conversationId: row.conversationId,
      externalMessageId: row.externalMessageId,
      direction: row.direction as MessageDirection,
      senderType: row.senderType as MessageSenderType,
      messageType: row.messageType as MessageType,
      body: row.body,
      replyToMessageId: row.replyToMessageId,
      deliveryStatus: row.deliveryStatus as DeliveryStatus,
      sentByUserId: row.sentByUserId,
      sentByUserName: row.sentByUserName,
      providerErrorCode: row.providerErrorCode,
      providerErrorMessage: row.providerErrorMessage,
      attachments,
      sentAt: row.sentAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      readAt: row.readAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listMessages(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    conversationId: string,
    query: MessagesCursorQueryDto,
  ): Promise<PaginatedResult<MessageDto>> {
    const parsedCursor = query.cursor ? decodeMessageCursor(query.cursor) : null;
    if (query.cursor && !parsedCursor) {
      throw new DomainException('VALIDATION_ERROR', 'Malformed message pagination cursor.');
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, conversationId)))
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found.');
      }

      await this.conversationsService.assertPortalInboxVisibleInTx(tx, tenantId, principal);

      this.conversationsService.assertConversationAccess(
        principal,
        'inbox.conversations.read',
        convo.assignedUserId,
      );

      const filters = [
        eq(messages.tenantId, tenantId),
        eq(messages.conversationId, conversationId),
      ];

      if (query.afterMessageId) {
        const [anchor] = await tx
          .select({ createdAt: messages.createdAt, id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.tenantId, tenantId),
              eq(messages.conversationId, conversationId),
              eq(messages.id, query.afterMessageId),
            ),
          )
          .limit(1);
        if (anchor) {
          filters.push(
            sql`(${messages.createdAt}, ${messages.id}) > (${anchor.createdAt}, ${anchor.id}::uuid)`,
          );
        }
      } else if (parsedCursor) {
        const cursorDate = new Date(parsedCursor.createdAt);
        if (query.direction === 'forward') {
          filters.push(
            sql`(${messages.createdAt}, ${messages.id}) > (${cursorDate}, ${parsedCursor.id}::uuid)`,
          );
        } else {
          filters.push(
            sql`(${messages.createdAt}, ${messages.id}) < (${cursorDate}, ${parsedCursor.id}::uuid)`,
          );
        }
      }

      const isForward = query.direction === 'forward' || Boolean(query.afterMessageId);
      const rawRows = await tx
        .select({
          id: messages.id,
          tenantId: messages.tenantId,
          conversationId: messages.conversationId,
          externalMessageId: messages.externalMessageId,
          direction: messages.direction,
          senderType: messages.senderType,
          messageType: messages.messageType,
          body: messages.body,
          replyToMessageId: messages.replyToMessageId,
          deliveryStatus: messages.deliveryStatus,
          sentByUserId: messages.sentByUserId,
          sentByUserName: users.fullName,
          providerErrorCode: messages.providerErrorCode,
          providerErrorMessage: messages.providerErrorMessage,
          sentAt: messages.sentAt,
          deliveredAt: messages.deliveredAt,
          readAt: messages.readAt,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .leftJoin(users, eq(users.id, messages.sentByUserId))
        .where(and(...filters))
        .orderBy(
          isForward ? asc(messages.createdAt) : desc(messages.createdAt),
          isForward ? asc(messages.id) : desc(messages.id),
        )
        .limit(query.limit + 1);

      const hasMore = rawRows.length > query.limit;
      const sliced = hasMore ? rawRows.slice(0, query.limit) : rawRows;
      const orderedRows = isForward ? sliced : [...sliced].reverse();

      const boundaryRow = isForward ? orderedRows[orderedRows.length - 1] : orderedRows[0];
      const nextCursor =
        hasMore && boundaryRow
          ? encodeMessageCursor({ createdAt: boundaryRow.createdAt, id: boundaryRow.id })
          : null;

      const attachmentsMap = await this.loadSignedAttachmentsMap(
        tx,
        tenantId,
        orderedRows.map((r) => r.id),
      );

      const data = orderedRows.map((row) =>
        this.toMessageDto(row, attachmentsMap.get(row.id) ?? []),
      );

      return new PaginatedResult(data, {
        type: 'cursor',
        limit: query.limit,
        nextCursor,
        hasMore,
      });
    });
  }

  async presignAttachment(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: PresignAttachmentDto;
  }): Promise<PresignAttachmentResponseDto> {
    await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        )
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found.');
      }

      await this.conversationsService.assertPortalInboxVisibleInTx(tx, input.tenantId, input.principal);

      this.conversationsService.assertConversationAccess(
        input.principal,
        'inbox.messages.send',
        convo.assignedUserId,
      );
    });

    return this.storageService.createPresignedUpload({
      tenantId: input.tenantId,
      fileName: input.dto.fileName,
      mimeType: input.dto.mimeType,
      sizeBytes: input.dto.sizeBytes,
    });
  }

  private async normalizeAndValidateAttachments(
    tenantId: string,
    dto: SendMessageDto,
  ): Promise<
    Array<{
      objectKey: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      checksumSha256: string;
    }>
  > {
    const requestedInputs: AttachmentInputDto[] = [];
    if (dto.attachments && dto.attachments.length > 0) {
      requestedInputs.push(...dto.attachments);
    } else if (dto.attachmentKeys && dto.attachmentKeys.length > 0) {
      for (const objectKey of dto.attachmentKeys) {
        const localObj = this.storageService.getLocalObject(objectKey);
        requestedInputs.push({
          objectKey,
          fileName: objectKey.split('/').pop() || 'attachment',
          mimeType: (localObj?.mimeType ?? 'image/png') as AttachmentInputDto['mimeType'],
          sizeBytes: localObj?.sizeBytes ?? 1,
        });
      }
    }

    if (requestedInputs.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `A maximum of ${MAX_ATTACHMENTS_PER_MESSAGE} attachments may be sent per message.`,
      );
    }

    const verified: Array<{
      objectKey: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      checksumSha256: string;
    }> = [];

    for (const item of requestedInputs) {
      const check = await this.storageService.validateUploadedAttachment({
        tenantId,
        objectKey: item.objectKey,
        declaredMimeType: item.mimeType,
      });
      verified.push({
        objectKey: item.objectKey,
        fileName: item.fileName,
        mimeType: check.mimeType,
        sizeBytes: check.sizeBytes,
        checksumSha256: check.checksumSha256,
      });
    }

    return verified;
  }

  async sendMessage(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: SendMessageDto;
    ipAddress: string | null;
  }): Promise<MessageDto> {
    const verifiedAttachments = await this.normalizeAndValidateAttachments(
      input.tenantId,
      input.dto,
    );

    const committed = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          channelConnectionId: conversations.channelConnectionId,
          channel: channelConnections.channel,
          externalAccountId: channelConnections.externalAccountId,
          connectionStatus: channelConnections.status,
          externalThreadId: conversations.externalThreadId,
          status: conversations.status,
          assignedUserId: conversations.assignedUserId,
          lastCustomerMessageAt: conversations.lastCustomerMessageAt,
          firstResponseAt: conversations.firstResponseAt,
        })
        .from(conversations)
        .innerJoin(
          channelConnections,
          eq(channelConnections.id, conversations.channelConnectionId),
        )
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        )
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found in active tenant.');
      }

      this.conversationsService.assertConversationAccess(
        input.principal,
        'inbox.messages.send',
        convo.assignedUserId,
      );

      this.policyService.assertCanSendOutbound({
        channel: convo.channel as ChannelType,
        connectionStatus: convo.connectionStatus as ConnectionStatus,
        messageType: input.dto.type,
        lastCustomerMessageAt: convo.lastCustomerMessageAt,
        useHumanAgentTag: input.dto.useHumanAgentTag,
        hasTemplateName: Boolean(input.dto.templateName),
      });

      const bodyText =
        input.dto.text?.trim() ??
        (input.dto.templateName ? `[Template: ${input.dto.templateName}]` : null);

      const now = new Date();
      const [insertedMsg] = await tx
        .insert(messages)
        .values({
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          direction: 'OUTBOUND',
          senderType: 'AGENT',
          messageType: input.dto.type,
          body: bodyText,
          replyToMessageId: input.dto.replyToMessageId ?? null,
          deliveryStatus: 'QUEUED',
          sentByUserId: input.principal.userId,
          createdAt: now,
        })
        .returning();

      if (!insertedMsg) {
        throw new Error('Failed to persist queued message');
      }

      const attachmentDtos: MessageAttachmentDto[] = [];
      for (const att of verifiedAttachments) {
        const [insertedAtt] = await tx
          .insert(messageAttachments)
          .values({
            tenantId: input.tenantId,
            messageId: insertedMsg.id,
            fileName: att.fileName,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            storageObjectKey: att.objectKey,
            checksumSha256: att.checksumSha256,
          })
          .returning();

        if (insertedAtt) {
          attachmentDtos.push({
            id: insertedAtt.id,
            fileName: insertedAtt.fileName,
            mimeType: insertedAtt.mimeType,
            sizeBytes: insertedAtt.sizeBytes,
            storageObjectKey: insertedAtt.storageObjectKey,
            signedUrl: await this.storageService.createSignedDownloadUrl(insertedAtt.storageObjectKey),
          });
        }
      }

      const previewSource =
        bodyText ?? (attachmentDtos.length > 0 ? `[Attachment: ${attachmentDtos[0]!.fileName}]` : '');

      await tx
        .update(conversations)
        .set({
          lastMessageAt: now,
          lastMessagePreview: previewSource.slice(0, 280),
          unreadCount: 0,
          firstResponseAt: convo.firstResponseAt ?? now,
          status: convo.status === 'PENDING' ? 'OPEN' : (convo.status as ConversationStatus),
          updatedAt: now,
        })
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        );

      const outboxEventId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'message',
        aggregateId: insertedMsg.id,
        eventName: 'message.send',
        queueName: 'message-outbound',
        payload: {
          messageId: insertedMsg.id,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          channelConnectionId: convo.channelConnectionId,
          channel: convo.channel,
          externalAccountId: convo.externalAccountId,
          externalThreadId: convo.externalThreadId,
          messageType: input.dto.type,
          body: bodyText,
          templateName: input.dto.templateName ?? null,
          templateVars: input.dto.templateVars ?? null,
          useHumanAgentTag: Boolean(input.dto.useHumanAgentTag),
          attachments: verifiedAttachments.map((a) => ({
            objectKey: a.objectKey,
            fileName: a.fileName,
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
          })),
        },
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.message_queued',
        entityType: 'message',
        entityId: insertedMsg.id,
        afterData: {
          conversationId: input.conversationId,
          channel: convo.channel,
          messageType: input.dto.type,
          attachmentCount: attachmentDtos.length,
        },
        ipAddress: input.ipAddress,
      });

      const dto = this.toMessageDto(
        {
          ...insertedMsg,
          sentByUserName: input.principal.fullName,
        },
        attachmentDtos,
      );

      return { dto, outboxEventId };
    });

    await this.outboxService.notifyRelayBestEffort(committed.outboxEventId);
    await this.realtimeEmitter.emitMessageReceived({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      message: committed.dto,
    });

    return committed.dto;
  }

  async retryMessage(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    messageId: string;
    ipAddress: string | null;
  }): Promise<MessageDto> {
    const committed = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [convo] = await tx
        .select({
          id: conversations.id,
          channelConnectionId: conversations.channelConnectionId,
          channel: channelConnections.channel,
          externalAccountId: channelConnections.externalAccountId,
          connectionStatus: channelConnections.status,
          externalThreadId: conversations.externalThreadId,
          assignedUserId: conversations.assignedUserId,
          lastCustomerMessageAt: conversations.lastCustomerMessageAt,
        })
        .from(conversations)
        .innerJoin(
          channelConnections,
          eq(channelConnections.id, conversations.channelConnectionId),
        )
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        )
        .limit(1);

      if (!convo) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found.');
      }

      await this.conversationsService.assertPortalInboxVisibleInTx(tx, input.tenantId, input.principal);

      this.conversationsService.assertConversationAccess(
        input.principal,
        'inbox.messages.send',
        convo.assignedUserId,
      );

      const [existingMsg] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.tenantId, input.tenantId),
            eq(messages.conversationId, input.conversationId),
            eq(messages.id, input.messageId),
          ),
        )
        .limit(1);

      if (!existingMsg) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Message not found.');
      }

      if (
        existingMsg.deliveryStatus !== 'FAILED' &&
        existingMsg.deliveryStatus !== 'UNKNOWN'
      ) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Only FAILED or UNKNOWN messages can be retried (current status: ${existingMsg.deliveryStatus}).`,
        );
      }

      const [updatedMsg] = await tx
        .update(messages)
        .set({
          deliveryStatus: 'QUEUED',
          providerErrorCode: null,
          providerErrorMessage: null,
        })
        .where(eq(messages.id, existingMsg.id))
        .returning();

      if (!updatedMsg) {
        throw new Error('Failed to requeue message');
      }

      const attachmentsMap = await this.loadSignedAttachmentsMap(tx, input.tenantId, [updatedMsg.id]);
      const atts = attachmentsMap.get(updatedMsg.id) ?? [];

      const outboxEventId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'message',
        aggregateId: updatedMsg.id,
        eventName: 'message.send',
        queueName: 'message-outbound',
        payload: {
          messageId: updatedMsg.id,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          channelConnectionId: convo.channelConnectionId,
          channel: convo.channel,
          externalAccountId: convo.externalAccountId,
          externalThreadId: convo.externalThreadId,
          messageType: updatedMsg.messageType,
          body: updatedMsg.body,
          attachments: atts.map((a) => ({
            objectKey: a.storageObjectKey,
            fileName: a.fileName,
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
          })),
        },
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.message_retried',
        entityType: 'message',
        entityId: updatedMsg.id,
        ipAddress: input.ipAddress,
      });

      return {
        dto: this.toMessageDto({ ...updatedMsg, sentByUserName: input.principal.fullName }, atts),
        outboxEventId,
      };
    });

    await this.outboxService.notifyRelayBestEffort(committed.outboxEventId);
    await this.realtimeEmitter.emitMessageStatusChanged({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      messageId: committed.dto.id,
      deliveryStatus: 'QUEUED',
      externalMessageId: committed.dto.externalMessageId,
      providerErrorCode: null,
      providerErrorMessage: null,
      sentAt: committed.dto.sentAt,
    });

    return committed.dto;
  }

  /**
   * Handoff entrypoint for Phase 07/08 channel webhooks & loopback ingestion tests.
   */
  async ingestNormalizedEvent(event: NormalizedWebhookEvent): Promise<{
    tenantId: string;
    conversationId: string;
    messageId: string | null;
    deduplicated: boolean;
  }> {
    const [connection] = await this.tenantDb.withSystemBypass((tx) =>
      tx
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.channel, event.channel),
            eq(channelConnections.externalAccountId, event.externalAccountId),
          ),
        )
        .limit(1),
    );

    if (!connection) {
      throw new DomainException(
        'CHANNEL_NOT_CONNECTED',
        `No tenant channel connection matches (${event.channel}, ${event.externalAccountId}).`,
      );
    }

    const result = await this.tenantDb.withTenant(connection.tenantId, async (tx) => {
      const occurredAt = new Date(event.occurredAt);

      const { customer } = await this.customersService.findOrCreateByExternalIdentity({
        tenantId: connection.tenantId,
        channel: event.channel,
        externalUserId: event.externalUserId,
        displayName: event.senderDisplayName ?? undefined,
        avatarUrl: event.senderAvatarUrl ?? undefined,
        phone: event.senderPhone ?? undefined,
        tx,
      });

      let [convo] = await tx
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.tenantId, connection.tenantId),
            eq(conversations.channelConnectionId, connection.id),
            eq(conversations.externalThreadId, event.externalThreadId),
          ),
        )
        .limit(1);

      let conversationCreated = false;
      if (!convo) {
        const [createdConvo] = await tx
          .insert(conversations)
          .values({
            tenantId: connection.tenantId,
            channelConnectionId: connection.id,
            customerId: customer.id,
            externalThreadId: event.externalThreadId,
            status: 'OPEN',
            priority: 'NORMAL',
            unreadCount: event.eventType === 'MESSAGE_RECEIVED' ? 1 : 0,
            lastMessagePreview: event.body?.slice(0, 280) ?? null,
            lastCustomerMessageAt: event.eventType === 'MESSAGE_RECEIVED' ? occurredAt : null,
            lastMessageAt: occurredAt,
          })
          .returning();
        if (!createdConvo) {
          throw new Error('Failed to upsert inbound conversation');
        }
        convo = createdConvo;
        conversationCreated = true;
      }

      if (conversationCreated) {
        const [activeSub] = await tx
          .select({ id: subscriptions.id })
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.tenantId, connection.tenantId),
              inArray(subscriptions.status, ['TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE']),
            ),
          )
          .orderBy(desc(subscriptions.createdAt))
          .limit(1);

        if (activeSub) {
          await this.usageMetering.recordUsageInTx(tx, {
            tenantId: connection.tenantId,
            subscriptionId: activeSub.id,
            metricKey: 'CONVERSATIONS',
            sourceEntityType: 'conversation',
            sourceEntityId: convo.id,
          });
        }
      }

      if (event.externalMessageId) {
        const [dup] = await tx
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.tenantId, connection.tenantId),
              eq(messages.conversationId, convo.id),
              eq(messages.externalMessageId, event.externalMessageId),
            ),
          )
          .limit(1);
        if (dup && event.eventType === 'MESSAGE_RECEIVED') {
          return {
            tenantId: connection.tenantId,
            conversationId: convo.id,
            messageId: dup.id,
            deduplicated: true,
            dto: null,
          };
        }
      }

      const [insertedMsg] = await tx
        .insert(messages)
        .values({
          tenantId: connection.tenantId,
          conversationId: convo.id,
          externalMessageId: event.externalMessageId ?? null,
          direction: event.eventType === 'ECHO' ? 'OUTBOUND' : 'INBOUND',
          senderType: event.eventType === 'ECHO' ? 'AGENT' : 'CUSTOMER',
          messageType: event.messageType,
          body: event.body ?? null,
          deliveryStatus: 'DELIVERED',
          deliveredAt: occurredAt,
          providerPayload: event.rawSanitized ?? null,
          createdAt: occurredAt,
        })
        .returning();

      if (!insertedMsg) {
        throw new Error('Failed to insert normalized inbound message');
      }

      if (event.eventType === 'MESSAGE_RECEIVED') {
        const shouldReopen = convo.status === 'RESOLVED' || convo.status === 'ARCHIVED';
        await tx
          .update(conversations)
          .set({
            status: shouldReopen ? 'OPEN' : (convo.status as ConversationStatus),
            resolvedAt: shouldReopen ? null : convo.resolvedAt,
            unreadCount: convo.unreadCount + 1,
            lastCustomerMessageAt: occurredAt,
            lastMessageAt: occurredAt,
            lastMessagePreview: event.body?.slice(0, 280) ?? convo.lastMessagePreview,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, convo.id));

        if (conversationCreated || shouldReopen) {
          await this.slaClockService.recordLifecycleEventInTx(tx, {
            tenantId: connection.tenantId,
            targetType: 'INBOX_RT',
            priority: convo.priority,
            entityType: 'conversation',
            entityId: convo.id,
            eventType: conversationCreated ? 'STARTED' : 'RESUMED',
            actorUserId: null,
          });
        }
      }

      return {
        tenantId: connection.tenantId,
        conversationId: convo.id,
        messageId: insertedMsg.id,
        deduplicated: false,
        dto: this.toMessageDto({ ...insertedMsg, sentByUserName: null }, []),
      };
    });

    if (result.dto && !result.deduplicated) {
      await this.realtimeEmitter.emitMessageReceived({
        tenantId: result.tenantId,
        conversationId: result.conversationId,
        message: result.dto,
      });
    }

    return {
      tenantId: result.tenantId,
      conversationId: result.conversationId,
      messageId: result.messageId,
      deduplicated: result.deduplicated,
    };
  }
}
