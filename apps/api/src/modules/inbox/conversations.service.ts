import { Inject, Injectable } from '@nestjs/common';
import {
  isValidConversationTransition,
  maskAddressSummary,
  maskEmail,
  type AssignableAgentDto,
  type AssignConversationDto,
  type ChannelType,
  type ConnectionStatus,
  type ConversationDetailDto,
  type ConversationListDto,
  type ConversationStatus,
  type ConversationsQueryDto,
  type CustomerIdentityDto,
  type CustomerSummaryDto,
  type PermissionKey,
  type PriorityLevel,
  type ReopenConversationDto,
  type ResolveConversationDto,
  type ScopeType,
  type UpdateConversationTagsDto,
} from '@operix/contracts';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  hasStaffTenantAccess,
  listAssignableStaffForTenant,
} from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import {
  channelConnections,
  conversationAssignments,
  conversations,
  conversationTags,
  customerIdentities,
  customers,
  orders,
  roles,
  tenantMembers,
  tenantSettings,
  userRoles,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { SlaClockService } from '../quality/sla-clock.service.js';
import { MessagingPolicyService } from './messaging-policy.service.js';

@Injectable()
export class ConversationsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(AesGcmService) private readonly aes: AesGcmService,
    @Inject(MessagingPolicyService) private readonly policyService: MessagingPolicyService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
    @Inject(SlaClockService) private readonly slaClockService: SlaClockService,
  ) {}

  getEffectiveScope(
    principal: AuthenticatedPrincipal,
    permKey: PermissionKey,
  ): ScopeType | null {
    return principal.effectivePermissions.get(permKey) ?? null;
  }

  assertConversationAccess(
    principal: AuthenticatedPrincipal,
    permKey: PermissionKey,
    assignedUserId: string | null,
  ): void {
    const scope = this.getEffectiveScope(principal, permKey);
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', `Missing permission: ${permKey}`);
    }
    if (scope === 'ASSIGNED' && assignedUserId !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Assigned scope only permits access to conversations assigned directly to you.',
      );
    }
  }

  async assertPortalInboxVisibleInTx(
    tx: OperixTx,
    tenantId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<void> {
    const hasClientRole = principal.roles.some((r) => r.roleCategory === 'CLIENT');
    if (principal.isPlatformStaff && !hasClientRole) {
      return;
    }
    const [settings] = await tx
      .select({ portalShowConversations: tenantSettings.portalShowConversations })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);

    if (settings && !settings.portalShowConversations) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Inbox conversations are disabled for client portal visibility in workspace settings.',
      );
    }
  }

  private async loadTagsMap(
    tx: OperixTx,
    tenantId: string,
    conversationIds: string[],
  ): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (conversationIds.length === 0) {
      return map;
    }
    const rows = await tx
      .select({
        conversationId: conversationTags.conversationId,
        tag: conversationTags.tag,
      })
      .from(conversationTags)
      .where(
        and(
          eq(conversationTags.tenantId, tenantId),
          inArray(conversationTags.conversationId, conversationIds),
        ),
      )
      .orderBy(asc(conversationTags.tag));

    for (const r of rows) {
      const arr = map.get(r.conversationId) ?? [];
      arr.push(r.tag);
      map.set(r.conversationId, arr);
    }
    return map;
  }

  private toListDto(
    row: {
      id: string;
      tenantId: string;
      channelConnectionId: string;
      channel: string;
      channelDisplayName: string;
      connectionStatus: string;
      customerId: string;
      customerDisplayName: string;
      customerPhoneMasked: string | null;
      externalThreadId: string;
      status: string;
      priority: string;
      assignedUserId: string | null;
      assignedUserName: string | null;
      assignedTeamId: string | null;
      unreadCount: number;
      lastMessagePreview: string | null;
      lastCustomerMessageAt: Date | null;
      lastMessageAt: Date;
      firstResponseAt: Date | null;
      resolvedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    },
    tags: string[],
  ): ConversationListDto {
    const channel = row.channel as ChannelType;
    const windows = this.policyService.getWindowTimestamps(channel, row.lastCustomerMessageAt);
    return {
      id: row.id,
      tenantId: row.tenantId,
      channelConnectionId: row.channelConnectionId,
      channel,
      channelDisplayName: row.channelDisplayName,
      connectionStatus: row.connectionStatus as ConnectionStatus,
      customerId: row.customerId,
      customerDisplayName: row.customerDisplayName,
      customerPhoneMasked: row.customerPhoneMasked,
      externalThreadId: row.externalThreadId,
      status: row.status as ConversationStatus,
      priority: row.priority as PriorityLevel,
      assignedUserId: row.assignedUserId,
      assignedUserName: row.assignedUserName,
      assignedTeamId: row.assignedTeamId,
      unreadCount: row.unreadCount,
      lastMessagePreview: row.lastMessagePreview,
      lastCustomerMessageAt: row.lastCustomerMessageAt?.toISOString() ?? null,
      lastMessageAt: row.lastMessageAt.toISOString(),
      firstResponseAt: row.firstResponseAt?.toISOString() ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      windowExpiresAt: windows.windowExpiresAt,
      humanAgentEligibleUntil: windows.humanAgentEligibleUntil,
      tags,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listConversations(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: ConversationsQueryDto,
  ): Promise<PaginatedResult<ConversationListDto>> {
    const scope = this.getEffectiveScope(principal, 'inbox.conversations.read');
    if (!scope) {
      throw new DomainException('PERMISSION_DENIED', 'Missing permission: inbox.conversations.read');
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      await this.assertPortalInboxVisibleInTx(tx, tenantId, principal);
      const filters: SQL[] = [eq(conversations.tenantId, tenantId)];

      if (scope === 'ASSIGNED') {
        filters.push(eq(conversations.assignedUserId, principal.userId));
      }

      if (query.queue === 'assigned') {
        if (scope === 'ASSIGNED') {
          filters.push(eq(conversations.assignedUserId, principal.userId));
        } else if (query.assignedUserId) {
          filters.push(eq(conversations.assignedUserId, query.assignedUserId));
        } else {
          filters.push(isNotNull(conversations.assignedUserId));
        }
      } else if (query.queue === 'unassigned') {
        if (scope === 'ASSIGNED') {
          // ASSIGNED-scoped users cannot access unassigned queues
          filters.push(sql`FALSE`);
        } else {
          filters.push(isNull(conversations.assignedUserId));
        }
      } else if (query.assignedUserId && scope !== 'ASSIGNED') {
        filters.push(eq(conversations.assignedUserId, query.assignedUserId));
      }

      if (query.channel) {
        filters.push(eq(channelConnections.channel, query.channel));
      }
      if (query.status) {
        filters.push(eq(conversations.status, query.status));
      }
      if (query.priority) {
        filters.push(eq(conversations.priority, query.priority));
      }
      if (query.unreadOnly) {
        filters.push(gt(conversations.unreadCount, 0));
      }
      if (query.updatedAfter) {
        filters.push(gt(conversations.updatedAt, new Date(query.updatedAfter)));
      }
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(customers.displayName, pattern),
            ilike(conversations.lastMessagePreview, pattern),
            ilike(conversations.externalThreadId, pattern),
          )!,
        );
      }

      const whereClause = and(...filters);

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(conversations)
        .innerJoin(
          channelConnections,
          eq(channelConnections.id, conversations.channelConnectionId),
        )
        .innerJoin(customers, eq(customers.id, conversations.customerId))
        .where(whereClause);

      const total = countRow?.total ?? 0;
      const offset = (query.page - 1) * query.limit;

      const rows = await tx
        .select({
          id: conversations.id,
          tenantId: conversations.tenantId,
          channelConnectionId: conversations.channelConnectionId,
          channel: channelConnections.channel,
          channelDisplayName: channelConnections.displayName,
          connectionStatus: channelConnections.status,
          customerId: conversations.customerId,
          customerDisplayName: customers.displayName,
          customerPhoneMasked: customers.phoneMasked,
          externalThreadId: conversations.externalThreadId,
          status: conversations.status,
          priority: conversations.priority,
          assignedUserId: conversations.assignedUserId,
          assignedUserName: users.fullName,
          assignedTeamId: conversations.assignedTeamId,
          unreadCount: conversations.unreadCount,
          lastMessagePreview: conversations.lastMessagePreview,
          lastCustomerMessageAt: conversations.lastCustomerMessageAt,
          lastMessageAt: conversations.lastMessageAt,
          firstResponseAt: conversations.firstResponseAt,
          resolvedAt: conversations.resolvedAt,
          createdAt: conversations.createdAt,
          updatedAt: conversations.updatedAt,
        })
        .from(conversations)
        .innerJoin(
          channelConnections,
          eq(channelConnections.id, conversations.channelConnectionId),
        )
        .innerJoin(customers, eq(customers.id, conversations.customerId))
        .leftJoin(users, eq(users.id, conversations.assignedUserId))
        .where(whereClause)
        .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
        .limit(query.limit)
        .offset(offset);

      const tagsMap = await this.loadTagsMap(
        tx,
        tenantId,
        rows.map((r) => r.id),
      );

      const data = rows.map((row) => this.toListDto(row, tagsMap.get(row.id) ?? []));
      return new PaginatedResult(data, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  private async fetchConversationSummaryInTx(
    tx: OperixTx,
    tenantId: string,
    conversationId: string,
  ) {
    const [row] = await tx
      .select({
        id: conversations.id,
        tenantId: conversations.tenantId,
        channelConnectionId: conversations.channelConnectionId,
        channel: channelConnections.channel,
        channelDisplayName: channelConnections.displayName,
        connectionStatus: channelConnections.status,
        customerId: conversations.customerId,
        customerDisplayName: customers.displayName,
        customerPhoneMasked: customers.phoneMasked,
        externalThreadId: conversations.externalThreadId,
        status: conversations.status,
        priority: conversations.priority,
        assignedUserId: conversations.assignedUserId,
        assignedUserName: users.fullName,
        assignedTeamId: conversations.assignedTeamId,
        unreadCount: conversations.unreadCount,
        lastMessagePreview: conversations.lastMessagePreview,
        lastCustomerMessageAt: conversations.lastCustomerMessageAt,
        lastMessageAt: conversations.lastMessageAt,
        firstResponseAt: conversations.firstResponseAt,
        resolvedAt: conversations.resolvedAt,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .innerJoin(
        channelConnections,
        eq(channelConnections.id, conversations.channelConnectionId),
      )
      .innerJoin(customers, eq(customers.id, conversations.customerId))
      .leftJoin(users, eq(users.id, conversations.assignedUserId))
      .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, conversationId)))
      .limit(1);

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Conversation not found in active tenant.');
    }

    const tagsMap = await this.loadTagsMap(tx, tenantId, [row.id]);
    return this.toListDto(row, tagsMap.get(row.id) ?? []);
  }

  async getConversationDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    conversationId: string,
  ): Promise<ConversationDetailDto> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      await this.assertPortalInboxVisibleInTx(tx, tenantId, principal);
      const summary = await this.fetchConversationSummaryInTx(tx, tenantId, conversationId);
      this.assertConversationAccess(principal, 'inbox.conversations.read', summary.assignedUserId);

      const [customerRow] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.tenantId, tenantId), eq(customers.id, summary.customerId)))
        .limit(1);

      if (!customerRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Linked customer profile not found.');
      }

      const identitiesRows = await tx
        .select()
        .from(customerIdentities)
        .where(
          and(
            eq(customerIdentities.tenantId, tenantId),
            eq(customerIdentities.customerId, customerRow.id),
          ),
        );

      const rawEmail = customerRow.emailEncrypted
        ? this.aes.decrypt(customerRow.emailEncrypted, 'pii')
        : null;
      const canRevealPii = principal.effectivePermissions.has('customers.pii.unmasked');

      const identities: CustomerIdentityDto[] = identitiesRows.map((i) => ({
        id: i.id,
        customerId: i.customerId,
        channel: i.channel as ChannelType,
        externalUserId: i.externalUserId,
        displayName: i.displayName,
        avatarUrl: i.avatarUrl,
        createdAt: i.createdAt.toISOString(),
      }));

      const customerSummary: CustomerSummaryDto = {
        id: customerRow.id,
        tenantId: customerRow.tenantId,
        displayName: customerRow.displayName,
        phoneMasked: customerRow.phoneMasked,
        emailMasked: rawEmail ? maskEmail(rawEmail) : null,
        defaultDistrict: customerRow.defaultDistrict,
        defaultArea: customerRow.defaultArea,
        addressMasked: customerRow.defaultAddressEncrypted
          ? maskAddressSummary(customerRow.defaultDistrict, customerRow.defaultArea)
          : null,
        totalOrdersCount: customerRow.totalOrdersCount,
        rtoCount: customerRow.rtoCount,
        mergedIntoCustomerId: customerRow.mergedIntoCustomerId,
        channels: Array.from(new Set(identities.map((i) => i.channel))),
        canRevealPii,
        piiUnmasked: false,
        phone: null,
        email: null,
        addressLine: null,
        createdAt: customerRow.createdAt.toISOString(),
        updatedAt: customerRow.updatedAt.toISOString(),
      };

      const linkedOrderRows = await tx
        .select({
          id: orders.id,
          orderNumber: orders.orderNumber,
          status: orders.status,
          totalMinor: orders.totalMinor,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .where(
          and(
            eq(orders.tenantId, tenantId),
            eq(orders.sourceConversationId, summary.id),
          ),
        )
        .orderBy(desc(orders.createdAt))
        .limit(20);

      return {
        ...summary,
        customer: customerSummary,
        linkedOrders: linkedOrderRows.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          status: o.status,
          totalMinor: o.totalMinor,
          createdAt: o.createdAt.toISOString(),
        })),
      };
    });
  }

  private async assertPlatformStaffAssignedToTenant(
    tenantId: string,
    targetUserId: string,
  ): Promise<void> {
    // staff_client_assignments / team_client_assignments are PLATFORM_INTERNAL and require app.platform_scope = 'true'.
    await this.tenantDb.withPlatformScope(async (tx) => {
      const permitted = await hasStaffTenantAccess(tx, targetUserId, tenantId);
      if (!permitted) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Target staff user does not have an active assignment to this client workspace.',
        );
      }
    });
  }

  private async resolveAssigneeInTenantTx(
    tx: OperixTx,
    tenantId: string,
    targetUserId: string,
  ): Promise<{ fullName: string; isPlatformStaff: boolean }> {
    const [targetUser] = await tx
      .select({
        id: users.id,
        fullName: users.fullName,
        status: users.status,
        isPlatformStaff: users.isPlatformStaff,
      })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);

    if (!targetUser || targetUser.status !== 'ACTIVE') {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Assignee must be an active Operix BD user.',
      );
    }

    if (!targetUser.isPlatformStaff) {
      const [member] = await tx
        .select({ id: tenantMembers.id })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenantId),
            eq(tenantMembers.userId, targetUserId),
            eq(tenantMembers.status, 'ACTIVE'),
          ),
        )
        .limit(1);
      if (!member) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Target user does not belong to this tenant organization.',
        );
      }
    }

    return {
      fullName: targetUser.fullName,
      isPlatformStaff: targetUser.isPlatformStaff,
    };
  }

  async assignConversation(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: AssignConversationDto;
    ipAddress: string | null;
  }): Promise<ConversationListDto> {
    const targetUserId = input.dto.assignedUserId ?? null;
    let assigneeName: string | null = null;

    if (targetUserId) {
      const targetUser = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
        const existing = await this.fetchConversationSummaryInTx(
          tx,
          input.tenantId,
          input.conversationId,
        );
        this.assertConversationAccess(
          input.principal,
          'inbox.conversations.assign',
          existing.assignedUserId,
        );
        return this.resolveAssigneeInTenantTx(tx, input.tenantId, targetUserId);
      });

      if (targetUser.isPlatformStaff) {
        await this.assertPlatformStaffAssignedToTenant(input.tenantId, targetUserId);
      }
      assigneeName = targetUser.fullName;
    }

    const result = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const existing = await this.fetchConversationSummaryInTx(
        tx,
        input.tenantId,
        input.conversationId,
      );
      this.assertConversationAccess(
        input.principal,
        'inbox.conversations.assign',
        existing.assignedUserId,
      );

      const targetTeamId =
        input.dto.assignedTeamId !== undefined ? input.dto.assignedTeamId : existing.assignedTeamId;

      await tx
        .update(conversations)
        .set({
          assignedUserId: targetUserId,
          assignedTeamId: targetTeamId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        );

      await tx.insert(conversationAssignments).values({
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        assignedToUserId: targetUserId,
        assignedByUserId: input.principal.userId,
        reason: input.dto.reason ?? null,
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.assigned',
        entityType: 'conversation',
        entityId: input.conversationId,
        beforeData: {
          assignedUserId: existing.assignedUserId,
          assignedTeamId: existing.assignedTeamId,
        },
        afterData: {
          assignedUserId: targetUserId,
          assignedTeamId: targetTeamId,
        },
        reason: input.dto.reason ?? null,
        ipAddress: input.ipAddress,
      });

      const updated = await this.fetchConversationSummaryInTx(
        tx,
        input.tenantId,
        input.conversationId,
      );
      return { updated, assigneeName };
    });

    await this.realtimeEmitter.emitConversationAssigned({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      assignedUserId: result.updated.assignedUserId,
      assignedUserName: result.assigneeName,
      assignedTeamId: result.updated.assignedTeamId,
    });

    return result.updated;
  }

  async resolveConversation(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: ResolveConversationDto;
    ipAddress: string | null;
  }): Promise<ConversationListDto> {
    const updated = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const existing = await this.fetchConversationSummaryInTx(
        tx,
        input.tenantId,
        input.conversationId,
      );
      this.assertConversationAccess(
        input.principal,
        'inbox.conversations.resolve',
        existing.assignedUserId,
      );

      if (!isValidConversationTransition(existing.status, 'RESOLVED')) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot resolve conversation currently in ${existing.status} state.`,
        );
      }

      const now = new Date();
      await tx
        .update(conversations)
        .set({
          status: 'RESOLVED',
          resolvedAt: now,
          unreadCount: 0,
          updatedAt: now,
        })
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        );

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.resolved',
        entityType: 'conversation',
        entityId: input.conversationId,
        beforeData: { status: existing.status },
        afterData: { status: 'RESOLVED' },
        reason: input.dto.resolutionNote ?? null,
        ipAddress: input.ipAddress,
      });

      await this.slaClockService.recordLifecycleEventInTx(tx, {
        tenantId: input.tenantId,
        targetType: 'INBOX_RT',
        priority: existing.priority,
        entityType: 'conversation',
        entityId: input.conversationId,
        eventType: 'MET',
        actorUserId: input.principal.userId,
      });

      return this.fetchConversationSummaryInTx(tx, input.tenantId, input.conversationId);
    });

    await this.realtimeEmitter.emitConversationUpdated({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      status: updated.status,
    });

    return updated;
  }

  async reopenConversation(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: ReopenConversationDto;
    ipAddress: string | null;
  }): Promise<ConversationListDto> {
    const updated = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const existing = await this.fetchConversationSummaryInTx(
        tx,
        input.tenantId,
        input.conversationId,
      );
      this.assertConversationAccess(
        input.principal,
        'inbox.conversations.resolve',
        existing.assignedUserId,
      );

      if (!isValidConversationTransition(existing.status, 'OPEN')) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot reopen conversation currently in ${existing.status} state.`,
        );
      }

      const now = new Date();
      await tx
        .update(conversations)
        .set({
          status: 'OPEN',
          resolvedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(conversations.tenantId, input.tenantId),
            eq(conversations.id, input.conversationId),
          ),
        );

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.reopened',
        entityType: 'conversation',
        entityId: input.conversationId,
        beforeData: { status: existing.status },
        afterData: { status: 'OPEN' },
        reason: input.dto.reason ?? null,
        ipAddress: input.ipAddress,
      });

      await this.slaClockService.recordLifecycleEventInTx(tx, {
        tenantId: input.tenantId,
        targetType: 'INBOX_RT',
        priority: existing.priority,
        entityType: 'conversation',
        entityId: input.conversationId,
        eventType: 'RESUMED',
        actorUserId: input.principal.userId,
      });

      return this.fetchConversationSummaryInTx(tx, input.tenantId, input.conversationId);
    });

    await this.realtimeEmitter.emitConversationUpdated({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      status: updated.status,
    });

    return updated;
  }

  async updateTags(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    conversationId: string;
    dto: UpdateConversationTagsDto;
    ipAddress: string | null;
  }): Promise<{ tags: string[] }> {
    const normalizedTags = Array.from(
      new Set(input.dto.tags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
    ).slice(0, 15);

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const existing = await this.fetchConversationSummaryInTx(
        tx,
        input.tenantId,
        input.conversationId,
      );
      this.assertConversationAccess(
        input.principal,
        'inbox.conversations.resolve',
        existing.assignedUserId,
      );

      await tx
        .delete(conversationTags)
        .where(
          and(
            eq(conversationTags.tenantId, input.tenantId),
            eq(conversationTags.conversationId, input.conversationId),
          ),
        );

      if (normalizedTags.length > 0) {
        await tx.insert(conversationTags).values(
          normalizedTags.map((tag) => ({
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            tag,
            addedBy: input.principal.userId,
          })),
        );
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'inbox.tags_updated',
        entityType: 'conversation',
        entityId: input.conversationId,
        beforeData: { tags: existing.tags },
        afterData: { tags: normalizedTags },
        ipAddress: input.ipAddress,
      });

      return { tags: normalizedTags };
    });
  }

  async listAssignableAgents(tenantId: string): Promise<AssignableAgentDto[]> {
    const now = new Date();
    return this.tenantDb.withSystemBypass(async (tx) => {
      const uniqueUsersList = await listAssignableStaffForTenant(tx, tenantId, now);
      if (uniqueUsersList.length === 0) {
        return [];
      }

      const ids = uniqueUsersList.map((u) => u.userId);

      const userRoleRows = await tx
        .select({ userId: userRoles.userId, code: roles.code })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(inArray(userRoles.userId, ids));

      const codesByUser = new Map<string, string[]>();
      for (const r of userRoleRows) {
        const list = codesByUser.get(r.userId) ?? [];
        list.push(r.code);
        codesByUser.set(r.userId, list);
      }

      return uniqueUsersList.map((u) => ({
        userId: u.userId,
        fullName: u.fullName,
        email: u.email,
        roleCodes: Array.from(new Set(codesByUser.get(u.userId) ?? [])),
      }));
    });
  }
}
