import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  SLA_WARNING_THRESHOLD_PERCENT,
  TICKET_NUMBER_PREFIX,
} from '@operix/config';
import {
  reconstructSlaTimeline,
  type BusinessHourRule,
  type PriorityLevel,
  type SlaEventType,
  type TicketAttachmentDto,
  type TicketDetailDto,
  type TicketEventDto,
  type TicketMessageDto,
  type TicketRelatedEntityType,
  type TicketSlaSnapshotDto,
  type TicketStatus,
  type TicketSummaryDto,
} from '@operix/contracts';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  invoices,
  orders,
  returnRequests,
  shipments,
  slaEvents,
  slaPolicies,
  supportMessages,
  supportTickets,
  tenantBusinessHours,
  tenantHolidays,
  tenants,
  ticketEvents,
  users,
} from '../../core/database/schema/index.js';
import type { OperixTx } from '../../core/database/tenant-db.service.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

export function isStaffTicketViewer(principal: AuthenticatedPrincipal): boolean {
  return (
    principal.isPlatformStaff &&
    !principal.roles.some((role) => role.roleCategory === 'CLIENT')
  );
}

/**
 * Pure serializer guard (`TEST-062`, `TEST-110`): strips all internal notes and
 * non-client-visible records whenever the caller is a client role or lacks internal permissions.
 */
export function sanitizeTicketMessagesForViewer(
  rows: readonly TicketMessageDto[],
  canSeeInternalNotes: boolean,
): TicketMessageDto[] {
  if (canSeeInternalNotes) {
    return [...rows];
  }
  return rows.filter((msg) => !msg.isInternalNote);
}

@Injectable()
export class TicketsRepository {
  constructor(@Inject(StorageService) private readonly storageService: StorageService) {}

  async generateNextTicketNumberInTx(tx: OperixTx, tenantId: string): Promise<string> {
    // Lock tenant row to keep per-tenant monotonic ticket sequence collision-free.
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('update');

    const year = new Date().getUTCFullYear();
    const prefix = `${TICKET_NUMBER_PREFIX}-${year}-`;

    const existing = await tx
      .select({ ticketNumber: supportTickets.ticketNumber })
      .from(supportTickets)
      .where(
        and(
          eq(supportTickets.tenantId, tenantId),
          sql`${supportTickets.ticketNumber} LIKE ${`${prefix}%`}`,
        ),
      );

    let maxSeq = 0;
    for (const row of existing) {
      const tail = row.ticketNumber.slice(prefix.length);
      const parsed = Number.parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }

    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }

  async resolveRelatedEntityLabelInTx(
    tx: OperixTx,
    tenantId: string,
    entityType: TicketRelatedEntityType,
    entityId: string,
  ): Promise<string> {
    if (entityType === 'order') {
      const [row] = await tx
        .select({ orderNumber: orders.orderNumber })
        .from(orders)
        .where(and(eq(orders.tenantId, tenantId), eq(orders.id, entityId)))
        .limit(1);
      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Linked order does not exist in tenant.');
      }
      return row.orderNumber;
    }

    if (entityType === 'shipment') {
      const [row] = await tx
        .select({ trackingNumber: shipments.trackingNumber, id: shipments.id })
        .from(shipments)
        .where(and(eq(shipments.tenantId, tenantId), eq(shipments.id, entityId)))
        .limit(1);
      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Linked shipment does not exist in tenant.');
      }
      return row.trackingNumber ?? `SHP-${row.id.slice(0, 8)}`;
    }

    if (entityType === 'invoice') {
      const [row] = await tx
        .select({ invoiceNumber: invoices.invoiceNumber })
        .from(invoices)
        .where(and(eq(invoices.tenantId, tenantId), eq(invoices.id, entityId)))
        .limit(1);
      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Linked invoice does not exist in tenant.');
      }
      return row.invoiceNumber;
    }

    const [row] = await tx
      .select({ returnNumber: returnRequests.returnNumber })
      .from(returnRequests)
      .where(and(eq(returnRequests.tenantId, tenantId), eq(returnRequests.id, entityId)))
      .limit(1);
    if (!row) {
      throw new DomainException(
        'RESOURCE_NOT_FOUND',
        'Linked return request does not exist in tenant.',
      );
    }
    return row.returnNumber;
  }

  async buildSlaSnapshotsInTx(
    tx: OperixTx,
    ticketsRows: Array<{ id: string; tenantId: string; priority: string }>,
  ): Promise<Map<string, TicketSlaSnapshotDto>> {
    const out = new Map<string, TicketSlaSnapshotDto>();
    if (ticketsRows.length === 0) return out;

    const ticketIds = ticketsRows.map((t) => t.id);
    const tenantIds = Array.from(new Set(ticketsRows.map((t) => t.tenantId)));

    const [eventsRows, policiesRows, tenantRows, hoursRows, holidaysRows] = await Promise.all([
      tx
        .select()
        .from(slaEvents)
        .where(and(eq(slaEvents.entityType, 'support_ticket'), inArray(slaEvents.entityId, ticketIds)))
        .orderBy(asc(slaEvents.occurredAt)),
      tx
        .select()
        .from(slaPolicies)
        .where(and(inArray(slaPolicies.tenantId, tenantIds), eq(slaPolicies.targetType, 'SUPPORT_TICKET'))),
      tx.select({ id: tenants.id, timezone: tenants.timezone }).from(tenants).where(inArray(tenants.id, tenantIds)),
      tx.select().from(tenantBusinessHours).where(inArray(tenantBusinessHours.tenantId, tenantIds)),
      tx.select().from(tenantHolidays).where(inArray(tenantHolidays.tenantId, tenantIds)),
    ]);

    const policyById = new Map(policiesRows.map((p) => [p.id, p]));
    const tzByTenant = new Map(tenantRows.map((t) => [t.id, t.timezone ?? DEFAULT_TIMEZONE]));
    const hoursByTenant = new Map<string, BusinessHourRule[]>();
    for (const h of hoursRows) {
      const list = hoursByTenant.get(h.tenantId) ?? [];
      list.push({
        dayOfWeek: h.dayOfWeek,
        isOpen: h.isOpen,
        openTime: h.openTime,
        closeTime: h.closeTime,
      });
      hoursByTenant.set(h.tenantId, list);
    }
    const holidaysByTenant = new Map<string, string[]>();
    for (const h of holidaysRows) {
      const list = holidaysByTenant.get(h.tenantId) ?? [];
      list.push(String(h.holidayDate));
      holidaysByTenant.set(h.tenantId, list);
    }

    const eventsByTicket = new Map<string, Array<typeof slaEvents.$inferSelect>>();
    for (const ev of eventsRows) {
      const list = eventsByTicket.get(ev.entityId) ?? [];
      list.push(ev);
      eventsByTicket.set(ev.entityId, list);
    }

    for (const ticket of ticketsRows) {
      const evs = eventsByTicket.get(ticket.id) ?? [];
      if (evs.length === 0) {
        out.set(ticket.id, {
          policyId: null,
          targetMinutes: null,
          elapsedBusinessMinutes: 0,
          remainingMinutes: null,
          percentUsed: 0,
          state: 'NONE',
        });
        continue;
      }

      const policy = policyById.get(evs[0]!.policyId);
      const targetMinutes = policy?.resolutionMinutes ?? 240;
      const timeline = reconstructSlaTimeline({
        events: evs.map((e) => ({
          eventType: e.eventType as SlaEventType,
          occurredAt: e.occurredAt,
          overrideReason: e.overrideReason,
        })),
        targetMinutes,
        businessHours: hoursByTenant.get(ticket.tenantId) ?? [],
        holidays: holidaysByTenant.get(ticket.tenantId) ?? [],
        timezone: tzByTenant.get(ticket.tenantId) ?? DEFAULT_TIMEZONE,
        useBusinessHours: policy?.useBusinessHours ?? true,
      });

      const remainingMinutes = Math.max(0, targetMinutes - timeline.elapsedBusinessMinutes);
      let state: TicketSlaSnapshotDto['state'] = 'RUNNING';
      if (timeline.currentState === 'MET' || timeline.currentState === 'OVERRIDDEN') {
        state = 'MET';
      } else if (timeline.currentState === 'BREACHED') {
        state = 'BREACHED';
      } else if (timeline.currentState === 'PAUSED') {
        state = 'PAUSED';
      } else if (timeline.percentUsed >= SLA_WARNING_THRESHOLD_PERCENT) {
        state = 'WARNING';
      }

      out.set(ticket.id, {
        policyId: policy?.id ?? null,
        targetMinutes,
        elapsedBusinessMinutes: timeline.elapsedBusinessMinutes,
        remainingMinutes,
        percentUsed: timeline.percentUsed,
        state,
      });
    }

    return out;
  }

  async hydrateTicketSummariesInTx(
    tx: OperixTx,
    rows: Array<{ ticket: typeof supportTickets.$inferSelect; tenantName: string }>,
    canSeeInternalNotes: boolean,
  ): Promise<TicketSummaryDto[]> {
    if (rows.length === 0) return [];
    const ticketIds = rows.map((r) => r.ticket.id);
    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.ticket.createdBy, r.ticket.assignedUserId])
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const [userRows, msgCounts, slaMap] = await Promise.all([
      userIds.length > 0
        ? tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : Promise.resolve([]),
      tx
        .select({
          ticketId: supportMessages.ticketId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(supportMessages)
        .where(
          and(
            inArray(supportMessages.ticketId, ticketIds),
            ...(canSeeInternalNotes ? [] : [eq(supportMessages.isInternalNote, false)]),
          ),
        )
        .groupBy(supportMessages.ticketId),
      this.buildSlaSnapshotsInTx(
        tx,
        rows.map((r) => ({
          id: r.ticket.id,
          tenantId: r.ticket.tenantId,
          priority: r.ticket.priority,
        })),
      ),
    ]);

    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));
    const countMap = new Map(msgCounts.map((m) => [m.ticketId, Number(m.cnt)]));

    return rows.map(({ ticket, tenantName }) => {
      const sla = slaMap.get(ticket.id);
      return {
        id: ticket.id,
        tenantId: ticket.tenantId,
        tenantName,
        ticketNumber: ticket.ticketNumber,
        category: ticket.category,
        priority: ticket.priority as PriorityLevel,
        status: ticket.status as TicketStatus,
        subject: ticket.subject,
        createdBy: ticket.createdBy,
        createdByName: userMap.get(ticket.createdBy) ?? null,
        assignedUserId: ticket.assignedUserId,
        assignedUserName: ticket.assignedUserId ? (userMap.get(ticket.assignedUserId) ?? null) : null,
        relatedEntityType: (ticket.relatedEntityType as TicketRelatedEntityType) ?? null,
        relatedEntityId: ticket.relatedEntityId,
        relatedEntityLabel: null,
        csatScore: ticket.csatScore,
        csatComment: ticket.csatComment,
        resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
        slaState: sla?.state ?? 'NONE',
        slaRemainingMinutes: sla?.remainingMinutes ?? null,
        messageCount: countMap.get(ticket.id) ?? 0,
        createdAt: ticket.createdAt.toISOString(),
        updatedAt: ticket.updatedAt.toISOString(),
      };
    });
  }

  async hydrateTicketDetailInTx(
    tx: OperixTx,
    row: { ticket: typeof supportTickets.$inferSelect; tenantName: string },
    canSeeInternalNotes: boolean,
  ): Promise<TicketDetailDto> {
    const [summary] = await this.hydrateTicketSummariesInTx(tx, [row], canSeeInternalNotes);
    if (!summary) {
      throw new Error('Failed hydrating ticket summary');
    }

    const { ticket } = row;
    let relatedEntityLabel: string | null = null;
    if (ticket.relatedEntityType && ticket.relatedEntityId) {
      try {
        relatedEntityLabel = await this.resolveRelatedEntityLabelInTx(
          tx,
          ticket.tenantId,
          ticket.relatedEntityType as TicketRelatedEntityType,
          ticket.relatedEntityId,
        );
      } catch {
        relatedEntityLabel = ticket.relatedEntityId.slice(0, 8);
      }
    }

    const messageFilter = canSeeInternalNotes
      ? eq(supportMessages.ticketId, ticket.id)
      : and(
          eq(supportMessages.ticketId, ticket.id),
          eq(supportMessages.isInternalNote, false),
        );

    const [rawMessages, rawEvents, slaMap] = await Promise.all([
      tx
        .select({
          msg: supportMessages,
          senderName: users.fullName,
          senderIsStaff: users.isPlatformStaff,
        })
        .from(supportMessages)
        .innerJoin(users, eq(users.id, supportMessages.senderUserId))
        .where(messageFilter)
        .orderBy(asc(supportMessages.createdAt)),
      tx
        .select({
          ev: ticketEvents,
          actorName: users.fullName,
        })
        .from(ticketEvents)
        .innerJoin(users, eq(users.id, ticketEvents.actorUserId))
        .where(eq(ticketEvents.ticketId, ticket.id))
        .orderBy(desc(ticketEvents.createdAt)),
      this.buildSlaSnapshotsInTx(tx, [
        { id: ticket.id, tenantId: ticket.tenantId, priority: ticket.priority },
      ]),
    ]);

    const mappedMessages: TicketMessageDto[] = await Promise.all(
      rawMessages.map(async ({ msg, senderName, senderIsStaff }) => {
        const attachments: TicketAttachmentDto[] = await Promise.all(
          (msg.attachmentKeys ?? []).map(async (att) => ({
            ...att,
            signedUrl: await this.storageService.createSignedDownloadUrl(att.storageObjectKey, {
              downloadFileName: att.fileName,
            }),
          })),
        );
        return {
          id: msg.id,
          tenantId: msg.tenantId,
          ticketId: msg.ticketId,
          senderUserId: msg.senderUserId,
          senderName,
          senderIsStaff,
          isInternalNote: msg.isInternalNote,
          body: msg.body,
          attachments,
          createdAt: msg.createdAt.toISOString(),
        };
      }),
    );

    const safeMessages = sanitizeTicketMessagesForViewer(mappedMessages, canSeeInternalNotes);

    const events: TicketEventDto[] = rawEvents.map(({ ev, actorName }) => ({
      id: ev.id,
      ticketId: ev.ticketId,
      actorUserId: ev.actorUserId,
      actorName,
      eventType: ev.eventType,
      metadata: ev.metadata ?? {},
      createdAt: ev.createdAt.toISOString(),
    }));

    return {
      ...summary,
      relatedEntityLabel,
      messages: safeMessages,
      events,
      sla: slaMap.get(ticket.id) ?? {
        policyId: null,
        targetMinutes: null,
        elapsedBusinessMinutes: 0,
        remainingMinutes: null,
        percentUsed: 0,
        state: 'NONE',
      },
    };
  }
}
