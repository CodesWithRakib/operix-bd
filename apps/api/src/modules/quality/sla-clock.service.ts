import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  NOTIFICATIONS_QUEUE,
  SLA_OVERRIDE_REASON_MIN_LENGTH,
} from '@operix/config';
import {
  calculateBusinessMinutes,
  REALTIME_EVENTS,
  reconstructSlaTimeline,
  type BusinessHourRule,
  type OverrideSlaDto,
  type PriorityLevel,
  type SlaEventDto,
  type SlaEventType,
  type SlaEventsQueryDto,
  type SlaMonitorItemDto,
  type SlaPolicyDto,
  type SlaTargetType,
  type UpsertSlaPolicyDto,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  conversations,
  slaEvents,
  slaPolicies,
  tenantBusinessHours,
  tenantHolidays,
  tenants,
  users,
  verificationTasks,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

export { calculateBusinessMinutes, reconstructSlaTimeline };

@Injectable()
export class SlaClockService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(RealtimeEmitterService) private readonly realtimeEmitter: RealtimeEmitterService,
  ) {}

  private toPolicyDto(row: typeof slaPolicies.$inferSelect): SlaPolicyDto {
    return {
      id: row.id,
      tenantId: row.tenantId,
      targetType: row.targetType as SlaTargetType,
      priority: row.priority as PriorityLevel,
      firstResponseMinutes: row.firstResponseMinutes,
      resolutionMinutes: row.resolutionMinutes,
      useBusinessHours: row.useBusinessHours,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listPolicies(tenantId: string): Promise<SlaPolicyDto[]> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(slaPolicies)
        .where(eq(slaPolicies.tenantId, tenantId))
        .orderBy(asc(slaPolicies.targetType), asc(slaPolicies.priority));
      return rows.map((row) => this.toPolicyDto(row));
    });
  }

  async upsertPolicy(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: UpsertSlaPolicyDto;
    ipAddress: string | null;
  }): Promise<SlaPolicyDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(slaPolicies)
        .where(
          and(
            eq(slaPolicies.tenantId, input.tenantId),
            eq(slaPolicies.targetType, input.dto.targetType),
            eq(slaPolicies.priority, input.dto.priority),
          ),
        )
        .limit(1);

      const now = new Date();
      let saved: typeof slaPolicies.$inferSelect;
      if (existing) {
        const [updated] = await tx
          .update(slaPolicies)
          .set({
            firstResponseMinutes: input.dto.firstResponseMinutes,
            resolutionMinutes: input.dto.resolutionMinutes,
            useBusinessHours: input.dto.useBusinessHours,
            isActive: input.dto.isActive,
            updatedAt: now,
          })
          .where(and(eq(slaPolicies.id, existing.id), eq(slaPolicies.tenantId, input.tenantId)))
          .returning();
        if (!updated) throw new Error('Failed updating SLA policy');
        saved = updated;
      } else {
        const [created] = await tx
          .insert(slaPolicies)
          .values({
            tenantId: input.tenantId,
            targetType: input.dto.targetType,
            priority: input.dto.priority,
            firstResponseMinutes: input.dto.firstResponseMinutes,
            resolutionMinutes: input.dto.resolutionMinutes,
            useBusinessHours: input.dto.useBusinessHours,
            isActive: input.dto.isActive,
          })
          .returning();
        if (!created) throw new Error('Failed creating SLA policy');
        saved = created;
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'sla.policy_saved',
        entityType: 'sla_policy',
        entityId: saved.id,
        beforeData: existing
          ? {
              firstResponseMinutes: existing.firstResponseMinutes,
              resolutionMinutes: existing.resolutionMinutes,
              useBusinessHours: existing.useBusinessHours,
              isActive: existing.isActive,
            }
          : null,
        afterData: {
          targetType: saved.targetType,
          priority: saved.priority,
          firstResponseMinutes: saved.firstResponseMinutes,
          resolutionMinutes: saved.resolutionMinutes,
          useBusinessHours: saved.useBusinessHours,
          isActive: saved.isActive,
        },
        ipAddress: input.ipAddress,
      });

      return this.toPolicyDto(saved);
    });
  }

  async listEvents(
    tenantId: string,
    query: SlaEventsQueryDto,
  ): Promise<PaginatedResult<SlaEventDto>> {
    const offset = (query.page - 1) * query.limit;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters: SQL[] = [eq(slaEvents.tenantId, tenantId)];
      if (query.entityType) filters.push(eq(slaEvents.entityType, query.entityType));
      if (query.entityId) filters.push(eq(slaEvents.entityId, query.entityId));
      if (query.eventType) filters.push(eq(slaEvents.eventType, query.eventType));
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(slaEvents.entityType, pattern),
            ilike(slaEvents.overrideReason, pattern),
            ilike(users.fullName, pattern),
          )!,
        );
      }
      const whereClause = and(...filters);

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(slaEvents)
        .leftJoin(users, eq(users.id, slaEvents.actorUserId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          entityType: slaEvents.entityType,
          eventType: slaEvents.eventType,
          elapsedBusinessMinutes: slaEvents.elapsedBusinessMinutes,
          occurredAt: slaEvents.occurredAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(slaEvents.occurredAt),
      );

      const rows = await tx
        .select({
          event: slaEvents,
          actorName: users.fullName,
        })
        .from(slaEvents)
        .leftJoin(users, eq(users.id, slaEvents.actorUserId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const items: SlaEventDto[] = rows.map((r) => ({
        id: r.event.id,
        tenantId: r.event.tenantId,
        policyId: r.event.policyId,
        entityType: r.event.entityType,
        entityId: r.event.entityId,
        eventType: r.event.eventType as SlaEventType,
        elapsedBusinessMinutes: r.event.elapsedBusinessMinutes,
        overrideReason: r.event.overrideReason,
        actorUserId: r.event.actorUserId,
        actorUserName: r.actorName,
        occurredAt: r.event.occurredAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      });
    });
  }

  private async loadCalendarInTx(
    tx: OperixTx,
    tenantId: string,
  ): Promise<{
    timezone: string;
    businessHours: BusinessHourRule[];
    holidays: string[];
  }> {
    const [[tenantRow], hoursRows, holidayRows] = await Promise.all([
      tx.select({ timezone: tenants.timezone }).from(tenants).where(eq(tenants.id, tenantId)).limit(1),
      tx
        .select()
        .from(tenantBusinessHours)
        .where(eq(tenantBusinessHours.tenantId, tenantId))
        .orderBy(asc(tenantBusinessHours.dayOfWeek)),
      tx
        .select({ holidayDate: tenantHolidays.holidayDate })
        .from(tenantHolidays)
        .where(eq(tenantHolidays.tenantId, tenantId)),
    ]);

    return {
      timezone: tenantRow?.timezone ?? DEFAULT_TIMEZONE,
      businessHours: hoursRows.map((h) => ({
        dayOfWeek: h.dayOfWeek,
        isOpen: h.isOpen,
        openTime: h.openTime,
        closeTime: h.closeTime,
      })),
      holidays: holidayRows.map((h) => String(h.holidayDate)),
    };
  }

  async listMonitorStatus(tenantId: string): Promise<SlaMonitorItemDto[]> {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [calendar, policies, events] = await Promise.all([
        this.loadCalendarInTx(tx, tenantId),
        tx.select().from(slaPolicies).where(eq(slaPolicies.tenantId, tenantId)),
        tx
          .select()
          .from(slaEvents)
          .where(eq(slaEvents.tenantId, tenantId))
          .orderBy(asc(slaEvents.occurredAt)),
      ]);

      const policyById = new Map(policies.map((p) => [p.id, p]));
      const byEntityKey = new Map<string, Array<typeof slaEvents.$inferSelect>>();
      for (const ev of events) {
        const key = `${ev.entityType}:${ev.entityId}`;
        const arr = byEntityKey.get(key) ?? [];
        arr.push(ev);
        byEntityKey.set(key, arr);
      }

      const convoIds = Array.from(
        new Set(events.filter((e) => e.entityType === 'conversation').map((e) => e.entityId)),
      );
      const verifyIds = Array.from(
        new Set(events.filter((e) => e.entityType === 'verification_task').map((e) => e.entityId)),
      );

      const labelMap = new Map<string, string>();
      if (convoIds.length > 0) {
        const convoRows = await tx
          .select({ id: conversations.id, preview: conversations.lastMessagePreview })
          .from(conversations)
          .where(and(eq(conversations.tenantId, tenantId), inArray(conversations.id, convoIds)));
        for (const c of convoRows) {
          labelMap.set(
            `conversation:${c.id}`,
            c.preview ? `Thread: ${c.preview.slice(0, 48)}` : `Conversation ${c.id.slice(0, 8)}`,
          );
        }
      }
      if (verifyIds.length > 0) {
        const vRows = await tx
          .select({ id: verificationTasks.id, status: verificationTasks.status })
          .from(verificationTasks)
          .where(and(eq(verificationTasks.tenantId, tenantId), inArray(verificationTasks.id, verifyIds)));
        for (const v of vRows) {
          labelMap.set(`verification_task:${v.id}`, `COD Verify ${v.id.slice(0, 8)} (${v.status})`);
        }
      }

      const items: SlaMonitorItemDto[] = [];
      const now = new Date();
      for (const [key, entityEvents] of byEntityKey.entries()) {
        const first = entityEvents[0]!;
        const policy = policyById.get(first.policyId);
        if (!policy) continue;

        const targetMinutes =
          policy.targetType === 'INBOX_FRT'
            ? policy.firstResponseMinutes
            : policy.resolutionMinutes;
        const timeline = reconstructSlaTimeline({
          events: entityEvents.map((e) => ({
            eventType: e.eventType as SlaEventType,
            occurredAt: e.occurredAt,
            overrideReason: e.overrideReason,
          })),
          targetMinutes,
          businessHours: calendar.businessHours,
          holidays: calendar.holidays,
          timezone: calendar.timezone,
          useBusinessHours: policy.useBusinessHours,
          now,
        });

        items.push({
          entityType: first.entityType,
          entityId: first.entityId,
          entityLabel: labelMap.get(key) ?? `${first.entityType} ${first.entityId.slice(0, 8)}`,
          policyId: policy.id,
          targetType: policy.targetType as SlaTargetType,
          priority: policy.priority as PriorityLevel,
          targetMinutes,
          elapsedBusinessMinutes: timeline.elapsedBusinessMinutes,
          remainingBusinessMinutes: timeline.remainingBusinessMinutes,
          percentUsed: timeline.percentUsed,
          currentState: timeline.currentState,
          startedAt: timeline.startedAt.toISOString(),
          lastEventAt: timeline.lastEventAt.toISOString(),
          overrideReason: timeline.overrideReason,
        });
      }

      items.sort((a, b) => b.percentUsed - a.percentUsed);
      return items;
    });
  }

  async recordLifecycleEventInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      targetType: SlaTargetType;
      priority?: PriorityLevel;
      entityType: string;
      entityId: string;
      eventType: Extract<SlaEventType, 'STARTED' | 'PAUSED' | 'RESUMED' | 'MET'>;
      actorUserId?: string | null;
    },
  ): Promise<void> {
    const priority = input.priority ?? 'NORMAL';
    const [policy] = await tx
      .select()
      .from(slaPolicies)
      .where(
        and(
          eq(slaPolicies.tenantId, input.tenantId),
          eq(slaPolicies.targetType, input.targetType),
          eq(slaPolicies.isActive, true),
        ),
      )
      .orderBy(sql`CASE WHEN ${slaPolicies.priority} = ${priority} THEN 0 ELSE 1 END`)
      .limit(1);

    if (!policy) return;

    const existingEvents = await tx
      .select()
      .from(slaEvents)
      .where(
        and(
          eq(slaEvents.tenantId, input.tenantId),
          eq(slaEvents.entityType, input.entityType),
          eq(slaEvents.entityId, input.entityId),
        ),
      )
      .orderBy(asc(slaEvents.occurredAt));

    if (input.eventType === 'STARTED' && existingEvents.length > 0) {
      return;
    }
    if (input.eventType !== 'STARTED' && existingEvents.length === 0) {
      return;
    }

    let elapsed = 0;
    if (existingEvents.length > 0) {
      const calendar = await this.loadCalendarInTx(tx, input.tenantId);
      const targetMinutes =
        policy.targetType === 'INBOX_FRT'
          ? policy.firstResponseMinutes
          : policy.resolutionMinutes;
      const timeline = reconstructSlaTimeline({
        events: existingEvents.map((e) => ({
          eventType: e.eventType as SlaEventType,
          occurredAt: e.occurredAt,
          overrideReason: e.overrideReason,
        })),
        targetMinutes,
        businessHours: calendar.businessHours,
        holidays: calendar.holidays,
        timezone: calendar.timezone,
        useBusinessHours: policy.useBusinessHours,
      });
      elapsed = timeline.elapsedBusinessMinutes;
    }

    await tx.insert(slaEvents).values({
      tenantId: input.tenantId,
      policyId: policy.id,
      entityType: input.entityType,
      entityId: input.entityId,
      eventType: input.eventType,
      elapsedBusinessMinutes: elapsed,
      actorUserId: input.actorUserId ?? null,
    });
  }

  async overrideSlaEvent(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: OverrideSlaDto;
    ipAddress: string | null;
  }): Promise<SlaEventDto> {
    if (input.dto.reason.trim().length < SLA_OVERRIDE_REASON_MIN_LENGTH) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `SLA override reason must be at least ${SLA_OVERRIDE_REASON_MIN_LENGTH} characters.`,
      );
    }

    const result = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const entityEvents = await tx
        .select()
        .from(slaEvents)
        .where(
          and(
            eq(slaEvents.tenantId, input.tenantId),
            eq(slaEvents.entityType, input.dto.entityType),
            eq(slaEvents.entityId, input.dto.entityId),
          ),
        )
        .orderBy(asc(slaEvents.occurredAt));

      let policyId = entityEvents[0]?.policyId ?? null;
      if (!policyId) {
        const [fallbackPolicy] = await tx
          .select({ id: slaPolicies.id })
          .from(slaPolicies)
          .where(and(eq(slaPolicies.tenantId, input.tenantId), eq(slaPolicies.isActive, true)))
          .limit(1);
        policyId = fallbackPolicy?.id ?? null;
      }

      if (!policyId) {
        throw new DomainException(
          'RESOURCE_NOT_FOUND',
          'No active SLA policy exists for this tenant.',
        );
      }

      const [policy] = await tx
        .select()
        .from(slaPolicies)
        .where(and(eq(slaPolicies.id, policyId), eq(slaPolicies.tenantId, input.tenantId)))
        .limit(1);

      const calendar = await this.loadCalendarInTx(tx, input.tenantId);
      const targetMinutes = policy
        ? policy.targetType === 'INBOX_FRT'
          ? policy.firstResponseMinutes
          : policy.resolutionMinutes
        : 60;

      const mappedEventType: SlaEventType =
        input.dto.action === 'PAUSE'
          ? 'PAUSED'
          : input.dto.action === 'RESUME'
            ? 'RESUMED'
            : 'OVERRIDDEN';

      const elapsedBusinessMinutes =
        entityEvents.length > 0
          ? reconstructSlaTimeline({
              events: entityEvents.map((e) => ({
                eventType: e.eventType as SlaEventType,
                occurredAt: e.occurredAt,
                overrideReason: e.overrideReason,
              })),
              targetMinutes,
              businessHours: calendar.businessHours,
              holidays: calendar.holidays,
              timezone: calendar.timezone,
              useBusinessHours: policy?.useBusinessHours ?? true,
            }).elapsedBusinessMinutes
          : 0;

      const [created] = await tx
        .insert(slaEvents)
        .values({
          tenantId: input.tenantId,
          policyId,
          entityType: input.dto.entityType,
          entityId: input.dto.entityId,
          eventType: mappedEventType,
          elapsedBusinessMinutes,
          overrideReason: input.dto.reason.trim(),
          actorUserId: input.principal.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed inserting SLA override event');
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'sla.overridden',
        entityType: input.dto.entityType,
        entityId: input.dto.entityId,
        afterData: {
          action: input.dto.action,
          eventType: mappedEventType,
          elapsedBusinessMinutes,
          reason: input.dto.reason.trim(),
        },
        reason: input.dto.reason.trim(),
        ipAddress: input.ipAddress,
      });

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'sla_event',
        aggregateId: created.id,
        eventName: 'sla.overridden',
        queueName: NOTIFICATIONS_QUEUE,
        payload: {
          tenantId: input.tenantId,
          entityType: input.dto.entityType,
          entityId: input.dto.entityId,
          eventType: mappedEventType,
          reason: input.dto.reason.trim(),
        },
      });

      return { created, outboxId };
    });

    await this.outboxService.notifyRelayBestEffort(result.outboxId);
    await this.realtimeEmitter.emitToTenant(input.tenantId, REALTIME_EVENTS.CONVERSATION_UPDATED, {
      tenantId: input.tenantId,
      conversationId: input.dto.entityId,
      status: result.created.eventType,
    });

    return {
      id: result.created.id,
      tenantId: result.created.tenantId,
      policyId: result.created.policyId,
      entityType: result.created.entityType,
      entityId: result.created.entityId,
      eventType: result.created.eventType as SlaEventType,
      elapsedBusinessMinutes: result.created.elapsedBusinessMinutes,
      overrideReason: result.created.overrideReason,
      actorUserId: result.created.actorUserId,
      actorUserName: input.principal.fullName,
      occurredAt: result.created.occurredAt.toISOString(),
    };
  }
}
