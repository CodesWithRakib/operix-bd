import { Inject, Injectable } from '@nestjs/common';
import { NOTIFICATIONS_QUEUE, TICKET_AUTO_CLOSE_DAYS } from '@operix/config';
import {
  REALTIME_EVENTS,
  type AssignTicketDto,
  type CreateTicketDto,
  type PostTicketMessageDto,
  type PresignAttachmentDto,
  type PresignAttachmentResponseDto,
  type SubmitCsatDto,
  type TicketAssigneeOptionDto,
  type TicketDetailDto,
  type TicketStatus,
  type TicketSummaryDto,
  type TicketsQueryDto,
  type UpdateTicketStatusDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import {
  hasStaffTenantAccess,
  listAssignableStaffForTenant,
  resolveStaffAccessibleTenantIds,
} from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  supportMessages,
  supportTickets,
  tenants,
  ticketAssignments,
  ticketEvents,
  userRoles,
  users,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { SlaClockService } from '../quality/sla-clock.service.js';
import {
  isStaffTicketViewer,
  sanitizeTicketMessagesForViewer,
  TicketsRepository,
} from './tickets.repository.js';

export { sanitizeTicketMessagesForViewer };

export const ALLOWED_TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_ON_CLIENT', 'ESCALATED', 'RESOLVED'],
  IN_PROGRESS: ['WAITING_ON_CLIENT', 'ESCALATED', 'RESOLVED'],
  WAITING_ON_CLIENT: ['IN_PROGRESS', 'ESCALATED', 'RESOLVED'],
  ESCALATED: ['IN_PROGRESS', 'WAITING_ON_CLIENT', 'RESOLVED'],
  RESOLVED: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: [],
};

export function isValidTicketTransition(fromStatus: TicketStatus, toStatus: TicketStatus): boolean {
  if (fromStatus === toStatus) return true;
  return ALLOWED_TICKET_TRANSITIONS[fromStatus].includes(toStatus);
}

@Injectable()
export class TicketsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(TicketsRepository) private readonly repository: TicketsRepository,
    @Inject(SlaClockService) private readonly slaClockService: SlaClockService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  private canViewInternalNotes(principal: AuthenticatedPrincipal): boolean {
    return isStaffTicketViewer(principal);
  }

  private assertAttachmentKeysBelongToTenant(
    tenantId: string,
    attachments: PostTicketMessageDto['attachments'],
  ): void {
    if (!attachments || attachments.length === 0) return;
    const prefix = `tenants/${tenantId}/`;
    for (const att of attachments) {
      if (!att.storageObjectKey.startsWith(prefix)) {
        throw new DomainException(
          'TENANT_SCOPE_VIOLATION',
          'Attachment object key does not belong to target tenant workspace.',
        );
      }
    }
  }

  async listTickets(
    principal: AuthenticatedPrincipal,
    tenantContextId: string | null,
    query: TicketsQueryDto,
  ): Promise<PaginatedResult<TicketSummaryDto>> {
    const isStaff = isStaffTicketViewer(principal);
    const canSeeInternal = this.canViewInternalNotes(principal);
    const offset = (query.page - 1) * query.limit;

    if (!isStaff) {
      const tenantId = tenantContextId ?? principal.activeTenantId;
      if (!tenantId) {
        throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active client workspace required.');
      }

      const scope = principal.effectivePermissions.get('support.tickets.read');
      return this.tenantDb.withTenant(tenantId, async (tx) => {
        const filters: SQL[] = [eq(supportTickets.tenantId, tenantId)];
        if (scope === 'OWN') {
          filters.push(eq(supportTickets.createdBy, principal.userId));
        }
        if (query.status) filters.push(eq(supportTickets.status, query.status));
        if (query.priority) filters.push(eq(supportTickets.priority, query.priority));
        if (query.category) filters.push(eq(supportTickets.category, query.category));
        if (query.search?.trim()) {
          const pattern = `%${query.search.trim()}%`;
          filters.push(
            or(
              ilike(supportTickets.ticketNumber, pattern),
              ilike(supportTickets.subject, pattern),
            )!,
          );
        }
        const whereClause = and(...filters);

        const [countRow] = await tx
          .select({ total: sql<number>`COUNT(*)::int` })
          .from(supportTickets)
          .where(whereClause);
        const total = countRow?.total ?? 0;

        const orderExprs = resolveSortOrder(
          {
            ticketNumber: supportTickets.ticketNumber,
            subject: supportTickets.subject,
            category: supportTickets.category,
            priority: supportTickets.priority,
            status: supportTickets.status,
            updatedAt: supportTickets.updatedAt,
            createdAt: supportTickets.createdAt,
          },
          query.sortBy,
          query.sortOrder,
          desc(supportTickets.updatedAt),
          desc(supportTickets.createdAt),
        );

        const rows = await tx
          .select({ ticket: supportTickets, tenantName: tenants.name })
          .from(supportTickets)
          .innerJoin(tenants, eq(tenants.id, supportTickets.tenantId))
          .where(whereClause)
          .orderBy(...orderExprs)
          .limit(query.limit)
          .offset(offset);

        const items = await this.repository.hydrateTicketSummariesInTx(tx, rows, false);
        return new PaginatedResult(items, {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
        });
      });
    }

    const globalScope = principal.globalPermissions.get('support.tickets.read');
    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters: SQL[] = [];
      if (tenantContextId) {
        filters.push(eq(supportTickets.tenantId, tenantContextId));
      } else if (globalScope !== 'GLOBAL') {
        const permScope = principal.effectivePermissions.get('support.tickets.read');
        if (permScope === 'OWN') {
          filters.push(
            or(
              eq(supportTickets.createdBy, principal.userId),
              eq(supportTickets.assignedUserId, principal.userId),
            )!,
          );
        } else if (permScope === 'ASSIGNED') {
          filters.push(eq(supportTickets.assignedUserId, principal.userId));
        } else {
          const ids = Array.from(await resolveStaffAccessibleTenantIds(tx, principal.userId));
          if (ids.length === 0) {
            return new PaginatedResult([], {
              type: 'offset',
              page: query.page,
              limit: query.limit,
              total: 0,
              totalPages: 0,
            });
          }
          filters.push(inArray(supportTickets.tenantId, ids));
        }
      }

      if (query.status) filters.push(eq(supportTickets.status, query.status));
      if (query.priority) filters.push(eq(supportTickets.priority, query.priority));
      if (query.category) filters.push(eq(supportTickets.category, query.category));
      if (query.unassignedOnly) filters.push(isNull(supportTickets.assignedUserId));
      else if (query.assignedUserId) filters.push(eq(supportTickets.assignedUserId, query.assignedUserId));
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(supportTickets.ticketNumber, pattern),
            ilike(supportTickets.subject, pattern),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(supportTickets)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          ticketNumber: supportTickets.ticketNumber,
          subject: supportTickets.subject,
          category: supportTickets.category,
          priority: supportTickets.priority,
          status: supportTickets.status,
          tenantName: tenants.name,
          updatedAt: supportTickets.updatedAt,
          createdAt: supportTickets.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(supportTickets.updatedAt),
        desc(supportTickets.createdAt),
      );

      const rows = await tx
        .select({ ticket: supportTickets, tenantName: tenants.name })
        .from(supportTickets)
        .innerJoin(tenants, eq(tenants.id, supportTickets.tenantId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items = await this.repository.hydrateTicketSummariesInTx(tx, rows, canSeeInternal);
      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      });
    });
  }

  private async resolveTicketAccessInTx(
    principal: AuthenticatedPrincipal,
    tenantContextId: string | null,
    ticketId: string,
  ): Promise<{ ticket: typeof supportTickets.$inferSelect; tenantName: string }> {
    const isStaff = isStaffTicketViewer(principal);

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({ ticket: supportTickets, tenantName: tenants.name })
        .from(supportTickets)
        .innerJoin(tenants, eq(tenants.id, supportTickets.tenantId))
        .where(eq(supportTickets.id, ticketId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Support ticket not found.');
      }

      if (!isStaff) {
        const clientTenantId = tenantContextId ?? principal.activeTenantId;
        if (!clientTenantId || row.ticket.tenantId !== clientTenantId) {
          throw new DomainException('TENANT_SCOPE_VIOLATION', 'Ticket belongs to another tenant.');
        }
        const scope = principal.effectivePermissions.get('support.tickets.read');
        if (scope === 'OWN' && row.ticket.createdBy !== principal.userId) {
          throw new DomainException('PERMISSION_DENIED', 'Access limited to your own tickets.');
        }
        return row;
      }

      if (tenantContextId && row.ticket.tenantId !== tenantContextId) {
        throw new DomainException(
          'TENANT_SCOPE_VIOLATION',
          'Ticket does not belong to active tenant context.',
        );
      }

      const globalScope = principal.globalPermissions.get('support.tickets.read');
      if (globalScope !== 'GLOBAL') {
        const permitted = await hasStaffTenantAccess(tx, principal.userId, row.ticket.tenantId);
        if (!permitted) {
          throw new DomainException(
            'TENANT_SCOPE_VIOLATION',
            'Staff member is not assigned to the target client workspace.',
          );
        }
      }

      return row;
    });
  }

  async getTicketDetail(
    principal: AuthenticatedPrincipal,
    tenantContextId: string | null,
    ticketId: string,
  ): Promise<TicketDetailDto> {
    const row = await this.resolveTicketAccessInTx(principal, tenantContextId, ticketId);
    const canSeeInternal = this.canViewInternalNotes(principal);

    return this.tenantDb.withTenant(row.ticket.tenantId, async (tx) =>
      this.repository.hydrateTicketDetailInTx(tx, row, canSeeInternal),
    );
  }

  async createTicket(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateTicketDto;
    ipAddress: string | null;
  }): Promise<TicketDetailDto> {
    if (
      (input.dto.relatedEntityType && !input.dto.relatedEntityId) ||
      (!input.dto.relatedEntityType && input.dto.relatedEntityId)
    ) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Both relatedEntityType and relatedEntityId must be provided together.',
      );
    }

    this.assertAttachmentKeysBelongToTenant(input.tenantId, input.dto.attachments);

    const created = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      let relatedLabel: string | null = null;
      if (input.dto.relatedEntityType && input.dto.relatedEntityId) {
        relatedLabel = await this.repository.resolveRelatedEntityLabelInTx(
          tx,
          input.tenantId,
          input.dto.relatedEntityType,
          input.dto.relatedEntityId,
        );
      }

      const ticketNumber = await this.repository.generateNextTicketNumberInTx(tx, input.tenantId);
      const [ticket] = await tx
        .insert(supportTickets)
        .values({
          tenantId: input.tenantId,
          ticketNumber,
          category: input.dto.category,
          priority: input.dto.priority,
          status: 'OPEN',
          subject: input.dto.subject.trim(),
          createdBy: input.principal.userId,
          relatedEntityType: input.dto.relatedEntityType ?? null,
          relatedEntityId: input.dto.relatedEntityId ?? null,
        })
        .returning();

      if (!ticket) {
        throw new Error('Failed inserting support ticket');
      }

      await tx.insert(supportMessages).values({
        tenantId: input.tenantId,
        ticketId: ticket.id,
        senderUserId: input.principal.userId,
        isInternalNote: false,
        body: input.dto.body.trim(),
        attachmentKeys: input.dto.attachments ?? [],
      });

      await tx.insert(ticketEvents).values({
        tenantId: input.tenantId,
        ticketId: ticket.id,
        actorUserId: input.principal.userId,
        eventType: 'CREATED',
        metadata: {
          ticketNumber,
          category: input.dto.category,
          priority: input.dto.priority,
          relatedEntityLabel: relatedLabel,
        },
      });

      await this.slaClockService.recordLifecycleEventInTx(tx, {
        tenantId: input.tenantId,
        targetType: 'SUPPORT_TICKET',
        priority: input.dto.priority,
        entityType: 'support_ticket',
        entityId: ticket.id,
        eventType: 'STARTED',
        actorUserId: input.principal.userId,
      });

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'support.ticket_created',
        entityType: 'support_ticket',
        entityId: ticket.id,
        afterData: {
          ticketNumber,
          category: ticket.category,
          priority: ticket.priority,
        },
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'support_ticket',
        aggregateId: ticket.id,
        eventName: REALTIME_EVENTS.SUPPORT_TICKET_CREATED,
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          tenantId: input.tenantId,
          ticketId: ticket.id,
          ticketNumber,
          priority: ticket.priority,
          subject: ticket.subject,
        },
      });

      const [tenantRow] = await tx
        .select({ name: tenants.name })
        .from(tenants)
        .where(eq(tenants.id, input.tenantId))
        .limit(1);

      const detail = await this.repository.hydrateTicketDetailInTx(
        tx,
        { ticket, tenantName: tenantRow?.name ?? '' },
        this.canViewInternalNotes(input.principal),
      );
      return { detail, outboxId };
    });

    await this.outboxService.notifyRelayBestEffort(created.outboxId);
    await this.realtimeEmitter.emitToTenant(
      input.tenantId,
      REALTIME_EVENTS.SUPPORT_TICKET_CREATED,
      { ticket: created.detail },
    );

    return created.detail;
  }

  async postMessage(input: {
    principal: AuthenticatedPrincipal;
    tenantContextId: string | null;
    ticketId: string;
    dto: PostTicketMessageDto;
    ipAddress: string | null;
  }): Promise<TicketDetailDto> {
    const isStaff = isStaffTicketViewer(input.principal);

    // Strictly reject internal notes by client users OR staff lacking support.tickets.manage (`TEST-112`)
    if (input.dto.isInternalNote) {
      if (!isStaff || !input.principal.effectivePermissions.has('support.tickets.manage')) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Internal troubleshooting notes are restricted to Operix support staff (support.tickets.manage).',
        );
      }
    }

    const row = await this.resolveTicketAccessInTx(
      input.principal,
      input.tenantContextId,
      input.ticketId,
    );
    const tenantId = row.ticket.tenantId;
    this.assertAttachmentKeysBelongToTenant(tenantId, input.dto.attachments);

    const out = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const [locked] = await tx
        .select()
        .from(supportTickets)
        .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, row.ticket.id)))
        .for('update');

      if (!locked) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Support ticket not found.');
      }
      if (locked.status === 'CLOSED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Closed support tickets cannot receive new messages. Open a new ticket instead.',
        );
      }

      if (!isStaff && locked.status === 'RESOLVED' && locked.resolvedAt) {
        const reopenDeadlineMs = locked.resolvedAt.getTime() + TICKET_AUTO_CLOSE_DAYS * 86400_000;
        if (Date.now() > reopenDeadlineMs) {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            'Ticket exceeded the 7-day reopen window after resolution.',
          );
        }
      }

      const [insertedMsg] = await tx
        .insert(supportMessages)
        .values({
          tenantId,
          ticketId: locked.id,
          senderUserId: input.principal.userId,
          isInternalNote: input.dto.isInternalNote,
          body: input.dto.body.trim(),
          attachmentKeys: input.dto.attachments ?? [],
        })
        .returning();

      const now = new Date();
      let nextStatus = locked.status as TicketStatus;
      let nextResolvedAt = locked.resolvedAt;
      let eventType: string = input.dto.isInternalNote
        ? 'INTERNAL_NOTE_ADDED'
        : isStaff
          ? 'PUBLIC_REPLY_ADDED'
          : 'CLIENT_REPLIED';

      if (!input.dto.isInternalNote) {
        if (!isStaff && (locked.status === 'WAITING_ON_CLIENT' || locked.status === 'RESOLVED')) {
          nextStatus = 'IN_PROGRESS';
          nextResolvedAt = null;
          if (locked.status === 'RESOLVED') {
            eventType = 'REOPENED';
          }
          await this.slaClockService.recordLifecycleEventInTx(tx, {
            tenantId,
            targetType: 'SUPPORT_TICKET',
            priority: locked.priority as UpdateTicketStatusDto['priority'],
            entityType: 'support_ticket',
            entityId: locked.id,
            eventType: 'RESUMED',
            actorUserId: input.principal.userId,
          });
        } else if (isStaff && locked.status === 'OPEN') {
          nextStatus = 'IN_PROGRESS';
        }
      }

      const [updatedTicket] = await tx
        .update(supportTickets)
        .set({
          status: nextStatus,
          resolvedAt: nextResolvedAt,
          updatedAt: now,
        })
        .where(eq(supportTickets.id, locked.id))
        .returning();

      await tx.insert(ticketEvents).values({
        tenantId,
        ticketId: locked.id,
        actorUserId: input.principal.userId,
        eventType,
        metadata: {
          messageId: insertedMsg?.id ?? null,
          isInternalNote: input.dto.isInternalNote,
          previousStatus: locked.status,
          nextStatus,
        },
      });

      const outboxId = input.dto.isInternalNote
        ? null
        : await this.outboxService.writeInTx(tx, {
            tenantId,
            aggregateType: 'support_ticket',
            aggregateId: locked.id,
            eventName: REALTIME_EVENTS.SUPPORT_TICKET_UPDATED,
            queueName: NOTIFICATIONS_QUEUE,
            payload: {
              tenantId,
              ticketId: locked.id,
              ticketNumber: locked.ticketNumber,
              eventType,
              status: nextStatus,
            },
          });

      const detail = await this.repository.hydrateTicketDetailInTx(
        tx,
        { ticket: updatedTicket ?? locked, tenantName: row.tenantName },
        this.canViewInternalNotes(input.principal),
      );
      return { detail, outboxId };
    });

    if (out.outboxId) {
      await this.outboxService.notifyRelayBestEffort(out.outboxId);
    }
    if (!input.dto.isInternalNote) {
      await this.realtimeEmitter.emitToTenant(tenantId, REALTIME_EVENTS.SUPPORT_TICKET_UPDATED, {
        ticket: out.detail,
      });
    }

    return out.detail;
  }

  async assignTicket(input: {
    principal: AuthenticatedPrincipal;
    tenantContextId: string | null;
    ticketId: string;
    dto: AssignTicketDto;
    ipAddress: string | null;
  }): Promise<TicketDetailDto> {
    if (!isStaffTicketViewer(input.principal)) {
      throw new DomainException('PERMISSION_DENIED', 'Only Operix support staff can assign tickets.');
    }

    const row = await this.resolveTicketAccessInTx(
      input.principal,
      input.tenantContextId,
      input.ticketId,
    );
    const tenantId = row.ticket.tenantId;

    if (input.dto.assignedUserId) {
      await this.tenantDb.withPlatformScope(async (tx) => {
        const [u] = await tx
          .select({ id: users.id, isPlatformStaff: users.isPlatformStaff, status: users.status })
          .from(users)
          .where(eq(users.id, input.dto.assignedUserId!))
          .limit(1);

        if (!u || !u.isPlatformStaff || u.status !== 'ACTIVE') {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Ticket assignee must be an active Operix support staff user.',
          );
        }

        const roleCheck = await tx
          .select({ id: userRoles.id })
          .from(userRoles)
          .where(eq(userRoles.userId, u.id))
          .limit(1);
        if (roleCheck.length === 0) {
          throw new DomainException('VALIDATION_ERROR', 'Target staff user has no active role.');
        }
      });
    }

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [updated] = await tx
        .update(supportTickets)
        .set({
          assignedUserId: input.dto.assignedUserId,
          updatedAt: new Date(),
        })
        .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, row.ticket.id)))
        .returning();

      if (input.dto.assignedUserId) {
        await tx.insert(ticketAssignments).values({
          tenantId,
          ticketId: row.ticket.id,
          assignedTo: input.dto.assignedUserId,
          assignedBy: input.principal.userId,
        });
      }

      await tx.insert(ticketEvents).values({
        tenantId,
        ticketId: row.ticket.id,
        actorUserId: input.principal.userId,
        eventType: 'ASSIGNED',
        metadata: {
          previousAssigneeId: row.ticket.assignedUserId,
          assignedUserId: input.dto.assignedUserId,
        },
      });

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'support.ticket_assigned',
        entityType: 'support_ticket',
        entityId: row.ticket.id,
        beforeData: { assignedUserId: row.ticket.assignedUserId },
        afterData: { assignedUserId: input.dto.assignedUserId },
        ipAddress: input.ipAddress,
      });

      return this.repository.hydrateTicketDetailInTx(
        tx,
        { ticket: updated ?? row.ticket, tenantName: row.tenantName },
        true,
      );
    });
  }

  async updateStatus(input: {
    principal: AuthenticatedPrincipal;
    tenantContextId: string | null;
    ticketId: string;
    dto: UpdateTicketStatusDto;
    ipAddress: string | null;
  }): Promise<TicketDetailDto> {
    if (!isStaffTicketViewer(input.principal)) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Only Operix support staff can transition support ticket workflow status.',
      );
    }

    const row = await this.resolveTicketAccessInTx(
      input.principal,
      input.tenantContextId,
      input.ticketId,
    );
    const tenantId = row.ticket.tenantId;

    const out = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const [locked] = await tx
        .select()
        .from(supportTickets)
        .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, row.ticket.id)))
        .for('update');

      if (!locked) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Support ticket not found.');
      }

      const fromStatus = locked.status as TicketStatus;
      const toStatus = input.dto.status;
      if (!isValidTicketTransition(fromStatus, toStatus)) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Cannot transition support ticket from ${fromStatus} to ${toStatus}.`,
        );
      }

      const now = new Date();
      const nextResolvedAt =
        toStatus === 'RESOLVED' || toStatus === 'CLOSED'
          ? (locked.resolvedAt ?? now)
          : toStatus === 'IN_PROGRESS'
            ? null
            : locked.resolvedAt;

      const [updated] = await tx
        .update(supportTickets)
        .set({
          status: toStatus,
          priority: input.dto.priority ?? locked.priority,
          resolvedAt: nextResolvedAt,
          updatedAt: now,
        })
        .where(eq(supportTickets.id, locked.id))
        .returning();

      if (fromStatus !== toStatus) {
        if (toStatus === 'WAITING_ON_CLIENT') {
          await this.slaClockService.recordLifecycleEventInTx(tx, {
            tenantId,
            targetType: 'SUPPORT_TICKET',
            priority: (input.dto.priority ?? locked.priority) as UpdateTicketStatusDto['priority'],
            entityType: 'support_ticket',
            entityId: locked.id,
            eventType: 'PAUSED',
            actorUserId: input.principal.userId,
          });
        } else if (
          fromStatus === 'WAITING_ON_CLIENT' &&
          (toStatus === 'IN_PROGRESS' || toStatus === 'ESCALATED')
        ) {
          await this.slaClockService.recordLifecycleEventInTx(tx, {
            tenantId,
            targetType: 'SUPPORT_TICKET',
            priority: (input.dto.priority ?? locked.priority) as UpdateTicketStatusDto['priority'],
            entityType: 'support_ticket',
            entityId: locked.id,
            eventType: 'RESUMED',
            actorUserId: input.principal.userId,
          });
        } else if (toStatus === 'RESOLVED' || toStatus === 'CLOSED') {
          await this.slaClockService.recordLifecycleEventInTx(tx, {
            tenantId,
            targetType: 'SUPPORT_TICKET',
            priority: (input.dto.priority ?? locked.priority) as UpdateTicketStatusDto['priority'],
            entityType: 'support_ticket',
            entityId: locked.id,
            eventType: 'MET',
            actorUserId: input.principal.userId,
          });
        }
      }

      const eventType =
        toStatus === 'ESCALATED'
          ? 'ESCALATED'
          : toStatus === 'RESOLVED'
            ? 'RESOLVED'
            : 'STATUS_CHANGED';

      await tx.insert(ticketEvents).values({
        tenantId,
        ticketId: locked.id,
        actorUserId: input.principal.userId,
        eventType,
        metadata: {
          fromStatus,
          toStatus,
          priority: input.dto.priority ?? locked.priority,
          reason: input.dto.reason ?? null,
        },
      });

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'support.ticket_status_changed',
        entityType: 'support_ticket',
        entityId: locked.id,
        beforeData: { status: fromStatus, priority: locked.priority },
        afterData: { status: toStatus, priority: input.dto.priority ?? locked.priority },
        reason: input.dto.reason ?? null,
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId,
        aggregateType: 'support_ticket',
        aggregateId: locked.id,
        eventName: REALTIME_EVENTS.SUPPORT_TICKET_UPDATED,
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          tenantId,
          ticketId: locked.id,
          ticketNumber: locked.ticketNumber,
          status: toStatus,
          eventType,
        },
      });

      const detail = await this.repository.hydrateTicketDetailInTx(
        tx,
        { ticket: updated ?? locked, tenantName: row.tenantName },
        true,
      );
      return { detail, outboxId };
    });

    await this.outboxService.notifyRelayBestEffort(out.outboxId);
    await this.realtimeEmitter.emitToTenant(tenantId, REALTIME_EVENTS.SUPPORT_TICKET_UPDATED, {
      ticket: out.detail,
    });

    return out.detail;
  }

  async submitCsat(input: {
    principal: AuthenticatedPrincipal;
    tenantContextId: string | null;
    ticketId: string;
    dto: SubmitCsatDto;
    ipAddress: string | null;
  }): Promise<TicketDetailDto> {
    const row = await this.resolveTicketAccessInTx(
      input.principal,
      input.tenantContextId,
      input.ticketId,
    );
    const tenantId = row.ticket.tenantId;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [locked] = await tx
        .select()
        .from(supportTickets)
        .where(and(eq(supportTickets.tenantId, tenantId), eq(supportTickets.id, row.ticket.id)))
        .for('update');

      if (!locked) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Support ticket not found.');
      }

      if (locked.status !== 'RESOLVED' && locked.status !== 'CLOSED') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'CSAT ratings can only be submitted after the support ticket is RESOLVED or CLOSED.',
        );
      }

      if (locked.csatScore !== null) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'A CSAT satisfaction rating has already been recorded for this ticket.',
        );
      }

      const [updated] = await tx
        .update(supportTickets)
        .set({
          csatScore: input.dto.score,
          csatComment: input.dto.comment?.trim() || null,
          status: 'CLOSED',
          updatedAt: new Date(),
        })
        .where(eq(supportTickets.id, locked.id))
        .returning();

      await tx.insert(ticketEvents).values({
        tenantId,
        ticketId: locked.id,
        actorUserId: input.principal.userId,
        eventType: 'CSAT_SUBMITTED',
        metadata: {
          score: input.dto.score,
          comment: input.dto.comment?.trim() || null,
        },
      });

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'support.csat_submitted',
        entityType: 'support_ticket',
        entityId: locked.id,
        afterData: {
          csatScore: input.dto.score,
          status: 'CLOSED',
        },
        ipAddress: input.ipAddress,
      });

      return this.repository.hydrateTicketDetailInTx(
        tx,
        { ticket: updated ?? locked, tenantName: row.tenantName },
        this.canViewInternalNotes(input.principal),
      );
    });
  }

  async listAssignableStaff(
    principal: AuthenticatedPrincipal,
    tenantId?: string,
  ): Promise<TicketAssigneeOptionDto[]> {
    if (!isStaffTicketViewer(principal)) {
      return [];
    }
    return this.tenantDb.withPlatformScope(async (tx) => {
      if (tenantId) {
        const list = await listAssignableStaffForTenant(tx, tenantId);
        return list.map((s) => ({
          userId: s.userId,
          fullName: s.fullName,
          email: s.email,
          roleCodes: [],
        }));
      }

      const rows = await tx
        .select({
          userId: users.id,
          fullName: users.fullName,
          email: users.email,
        })
        .from(users)
        .where(and(eq(users.isPlatformStaff, true), eq(users.status, 'ACTIVE')))
        .limit(100);

      return rows.map((r) => ({
        userId: r.userId,
        fullName: r.fullName,
        email: r.email,
        roleCodes: [],
      }));
    });
  }

  async presignAttachment(
    tenantId: string,
    dto: PresignAttachmentDto,
  ): Promise<PresignAttachmentResponseDto> {
    return this.storageService.createPresignedUpload({
      tenantId,
      fileName: dto.fileName,
      mimeType: dto.mimeType,
      sizeBytes: dto.sizeBytes,
      folder: 'tickets',
    });
  }
}
