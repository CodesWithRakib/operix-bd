import { Inject, Injectable } from '@nestjs/common';
import {
  isValidLeadStageTransition,
  type ArchiveLeadDto,
  type AssignLeadDto,
  type CreateLeadActivityDto,
  type CreateLeadDto,
  type DuplicateMatchDto,
  type LeadActivityDto,
  type LeadActivityType,
  type LeadDetailDto,
  type LeadDto,
  type LeadQueryDto,
  type LeadSourceDto,
  type UpdateLeadDto,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  contracts,
  leadActivities,
  leadSources,
  leads,
  plans,
  proposals,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class LeadsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  private hasGlobalCrmScope(principal: AuthenticatedPrincipal, perm: 'crm.leads.read' | 'crm.leads.update' | 'crm.leads.archive'): boolean {
    return principal.globalPermissions.get(perm) === 'GLOBAL';
  }

  assertLeadAccessInScope(
    principal: AuthenticatedPrincipal,
    lead: typeof leads.$inferSelect,
    perm: 'crm.leads.read' | 'crm.leads.update' | 'crm.leads.archive',
  ): void {
    if (this.hasGlobalCrmScope(principal, perm)) {
      return;
    }
    if (lead.assignedSalesUserId !== principal.userId) {
      throw new DomainException(
        'PERMISSION_DENIED',
        'Sales agents may only access leads assigned directly to them.',
      );
    }
  }

  private async enrichLeadDtos(
    tx: OperixTx,
    rows: Array<typeof leads.$inferSelect>,
    duplicateWarnings?: DuplicateMatchDto[],
  ): Promise<LeadDto[]> {
    if (rows.length === 0) {
      return [];
    }

    const sourceIds = Array.from(
      new Set(rows.map((r) => r.leadSourceId).filter((id): id is string => id !== null)),
    );
    const salesUserIds = Array.from(
      new Set(rows.map((r) => r.assignedSalesUserId).filter((id): id is string => id !== null)),
    );

    const [sourceRows, userRows] = await Promise.all([
      sourceIds.length > 0
        ? tx.select().from(leadSources).where(inArray(leadSources.id, sourceIds))
        : Promise.resolve([]),
      salesUserIds.length > 0
        ? tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, salesUserIds))
        : Promise.resolve([]),
    ]);

    const sourceMap = new Map(sourceRows.map((s) => [s.id, s.name]));
    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

    return rows.map((r) => ({
      id: r.id,
      businessName: r.businessName,
      ownerName: r.ownerName,
      phoneNormalized: r.phoneNormalized,
      email: r.email,
      niche: r.niche,
      socialPageUrl: r.socialPageUrl,
      socialHandle: r.socialHandle,
      leadSourceId: r.leadSourceId,
      leadSourceName: r.leadSourceId ? (sourceMap.get(r.leadSourceId) ?? null) : null,
      stage: r.stage,
      assignedSalesUserId: r.assignedSalesUserId,
      assignedSalesName: r.assignedSalesUserId ? (userMap.get(r.assignedSalesUserId) ?? null) : null,
      estimatedMonthlyOrders: r.estimatedMonthlyOrders,
      lostReason: r.lostReason,
      competitorName: r.competitorName,
      convertedTenantId: r.convertedTenantId,
      convertedAt: r.convertedAt ? r.convertedAt.toISOString() : null,
      notes: r.notes,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      ...(duplicateWarnings && duplicateWarnings.length > 0 ? { duplicateWarnings } : {}),
    }));
  }

  async listLeadSources(): Promise<LeadSourceDto[]> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const rows = await tx
        .select()
        .from(leadSources)
        .where(eq(leadSources.isActive, true))
        .orderBy(asc(leadSources.name));
      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        isActive: r.isActive,
      }));
    });
  }

  async listLeads(
    principal: AuthenticatedPrincipal,
    query: LeadQueryDto,
  ): Promise<PaginatedResult<LeadDto>> {
    const offset = (query.page - 1) * query.limit;
    const isGlobal = this.hasGlobalCrmScope(principal, 'crm.leads.read');

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [isNull(leads.deletedAt)];

      if (!isGlobal) {
        filters.push(eq(leads.assignedSalesUserId, principal.userId));
      } else if (query.assignedTo) {
        filters.push(eq(leads.assignedSalesUserId, query.assignedTo));
      }

      if (query.stage) {
        filters.push(eq(leads.stage, query.stage));
      }
      if (query.sourceId) {
        filters.push(eq(leads.leadSourceId, query.sourceId));
      }
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        const searchCond = or(
          ilike(leads.businessName, pattern),
          ilike(leads.ownerName, pattern),
          ilike(leads.phoneNormalized, pattern),
          ilike(leads.socialHandle, pattern),
        );
        if (searchCond) filters.push(searchCond);
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(leads)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          businessName: leads.businessName,
          ownerName: leads.ownerName,
          niche: leads.niche,
          stage: leads.stage,
          estimatedMonthlyOrders: leads.estimatedMonthlyOrders,
          updatedAt: leads.updatedAt,
          createdAt: leads.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(leads.updatedAt),
        desc(leads.createdAt),
      );

      const rows = await tx
        .select()
        .from(leads)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const dtos = await this.enrichLeadDtos(tx, rows);
      return new PaginatedResult(dtos, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      });
    });
  }

  async createLead(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateLeadDto;
    ipAddress: string | null;
  }): Promise<LeadDto> {
    const { principal, dto, ipAddress } = params;
    const handleClean = dto.socialHandle?.trim().toLowerCase() || null;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const dupConditions: SQL[] = [eq(leads.phoneNormalized, dto.phone)];
      if (handleClean) {
        dupConditions.push(sql`LOWER(${leads.socialHandle}) = ${handleClean}`);
      }

      const existingDups = await tx
        .select()
        .from(leads)
        .where(and(isNull(leads.deletedAt), or(...dupConditions)))
        .limit(5);

      const duplicateWarnings: DuplicateMatchDto[] = existingDups.map((d) => ({
        leadId: d.id,
        businessName: d.businessName,
        ownerName: d.ownerName,
        stage: d.stage,
        matchType: d.phoneNormalized === dto.phone ? 'PHONE' : 'SOCIAL_HANDLE',
        assignedSalesUserId: d.assignedSalesUserId,
      }));

      if (duplicateWarnings.length > 0 && !dto.confirmDuplicate) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'A lead matching this Bangladesh phone number or social handle already exists. Set confirmDuplicate=true to proceed anyway.',
          { duplicateMatches: duplicateWarnings },
        );
      }

      const canAssignAny = principal.effectivePermissions.has('crm.leads.assign');
      const assigneeId =
        canAssignAny && dto.assignedSalesUserId ? dto.assignedSalesUserId : principal.userId;

      const [created] = await tx
        .insert(leads)
        .values({
          businessName: dto.businessName,
          ownerName: dto.ownerName,
          phoneNormalized: dto.phone,
          email: dto.email ? dto.email.toLowerCase() : null,
          niche: dto.niche,
          socialPageUrl: dto.socialPageUrl || null,
          socialHandle: handleClean,
          leadSourceId: dto.leadSourceId ?? null,
          stage: 'NEW',
          assignedSalesUserId: assigneeId,
          estimatedMonthlyOrders: dto.estimatedMonthlyOrders ?? null,
          notes: dto.notes ?? null,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create lead');
      }

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.lead.created',
        entityType: 'lead',
        entityId: created.id,
        afterData: {
          businessName: created.businessName,
          phoneNormalized: created.phoneNormalized,
          stage: created.stage,
          confirmDuplicate: dto.confirmDuplicate,
        },
        ipAddress,
      });

      const [enriched] = await this.enrichLeadDtos(tx, [created], duplicateWarnings);
      return enriched!;
    });
  }

  async getLeadDetail(principal: AuthenticatedPrincipal, leadId: string): Promise<LeadDetailDto> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);

      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      this.assertLeadAccessInScope(principal, leadRow, 'crm.leads.read');

      const [activityRows, proposalRows, contractRows, baseList] = await Promise.all([
        tx
          .select({
            activity: leadActivities,
            actorName: users.fullName,
          })
          .from(leadActivities)
          .leftJoin(users, eq(users.id, leadActivities.actorUserId))
          .where(eq(leadActivities.leadId, leadId))
          .orderBy(desc(leadActivities.createdAt)),
        tx
          .select({
            proposal: proposals,
            planName: plans.name,
          })
          .from(proposals)
          .leftJoin(plans, eq(plans.id, proposals.planId))
          .where(eq(proposals.leadId, leadId))
          .orderBy(desc(proposals.version)),
        tx
          .select()
          .from(contracts)
          .where(eq(contracts.leadId, leadId))
          .orderBy(desc(contracts.createdAt)),
        this.enrichLeadDtos(tx, [leadRow]),
      ]);

      return {
        ...baseList[0]!,
        activities: activityRows.map((a) => ({
          id: a.activity.id,
          leadId: a.activity.leadId,
          actorUserId: a.activity.actorUserId,
          actorName: a.actorName,
          activityType: a.activity.activityType as LeadActivityType,
          summary: a.activity.summary,
          outcome: a.activity.outcome,
          nextFollowUpAt: a.activity.nextFollowUpAt
            ? a.activity.nextFollowUpAt.toISOString()
            : null,
          completedAt: a.activity.completedAt ? a.activity.completedAt.toISOString() : null,
          createdAt: a.activity.createdAt.toISOString(),
        })),
        proposals: proposalRows.map((p) => ({
          id: p.proposal.id,
          leadId: p.proposal.leadId,
          version: p.proposal.version,
          planId: p.proposal.planId,
          planName: p.planName,
          proposedMonthlyFeeMinor: p.proposal.proposedMonthlyFeeMinor,
          currency: 'BDT',
          scopeSummary: p.proposal.scopeSummary,
          status: p.proposal.status as LeadDetailDto['proposals'][number]['status'],
          validUntil: p.proposal.validUntil,
          createdBy: p.proposal.createdBy,
          createdAt: p.proposal.createdAt.toISOString(),
          updatedAt: p.proposal.updatedAt.toISOString(),
        })),
        contracts: contractRows.map((c) => ({
          id: c.id,
          leadId: c.leadId,
          proposalId: c.proposalId,
          tenantId: c.tenantId,
          contractNumber: c.contractNumber,
          documentObjectKey: c.documentObjectKey,
          signedAt: c.signedAt ? c.signedAt.toISOString() : null,
          signerName: c.signerName,
          status: c.status as LeadDetailDto['contracts'][number]['status'],
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        })),
      };
    });
  }

  async updateLead(params: {
    principal: AuthenticatedPrincipal;
    leadId: string;
    dto: UpdateLeadDto;
    ipAddress: string | null;
  }): Promise<LeadDetailDto> {
    const { principal, leadId, dto, ipAddress } = params;

    await this.tenantDb.withPlatformScope(async (tx) => {
      const [existing] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      this.assertLeadAccessInScope(principal, existing, 'crm.leads.update');

      if (dto.stage && dto.stage !== existing.stage) {
        if (!isValidLeadStageTransition(existing.stage, dto.stage)) {
          throw new DomainException(
            'INVALID_STATE_TRANSITION',
            `Cannot transition lead from ${existing.stage} to ${dto.stage}.`,
          );
        }
        if (existing.stage === 'LOST' && dto.stage === 'CONTACTED') {
          const isManager = this.hasGlobalCrmScope(principal, 'crm.leads.update');
          if (!isManager) {
            throw new DomainException(
              'PERMISSION_DENIED',
              'Only Sales Managers or Platform Admins may reopen a LOST lead.',
            );
          }
        }
      }

      const [updated] = await tx
        .update(leads)
        .set({
          ...(dto.businessName !== undefined ? { businessName: dto.businessName } : {}),
          ...(dto.ownerName !== undefined ? { ownerName: dto.ownerName } : {}),
          ...(dto.phone !== undefined ? { phoneNormalized: dto.phone } : {}),
          ...(dto.email !== undefined ? { email: dto.email ? dto.email.toLowerCase() : null } : {}),
          ...(dto.niche !== undefined ? { niche: dto.niche } : {}),
          ...(dto.socialPageUrl !== undefined ? { socialPageUrl: dto.socialPageUrl || null } : {}),
          ...(dto.socialHandle !== undefined
            ? { socialHandle: dto.socialHandle ? dto.socialHandle.trim().toLowerCase() : null }
            : {}),
          ...(dto.leadSourceId !== undefined ? { leadSourceId: dto.leadSourceId } : {}),
          ...(dto.estimatedMonthlyOrders !== undefined
            ? { estimatedMonthlyOrders: dto.estimatedMonthlyOrders }
            : {}),
          ...(dto.stage !== undefined ? { stage: dto.stage } : {}),
          ...(dto.lostReason !== undefined ? { lostReason: dto.lostReason } : {}),
          ...(dto.competitorName !== undefined ? { competitorName: dto.competitorName } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, leadId))
        .returning();

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.lead.updated',
        entityType: 'lead',
        entityId: leadId,
        beforeData: { stage: existing.stage, lostReason: existing.lostReason },
        afterData: { stage: updated?.stage, lostReason: updated?.lostReason },
        ipAddress,
      });
    });

    return this.getLeadDetail(principal, leadId);
  }

  async assignLead(params: {
    principal: AuthenticatedPrincipal;
    leadId: string;
    dto: AssignLeadDto;
    ipAddress: string | null;
  }): Promise<LeadDto> {
    const { principal, leadId, dto, ipAddress } = params;

    const out = await this.tenantDb.withPlatformScope(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);
      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      const [assignee] = await tx
        .select({ id: users.id, isPlatformStaff: users.isPlatformStaff, status: users.status })
        .from(users)
        .where(eq(users.id, dto.assignedSalesUserId))
        .limit(1);

      if (!assignee || !assignee.isPlatformStaff || assignee.status !== 'ACTIVE') {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Assigned user must be an ACTIVE platform staff member.',
        );
      }

      const [updated] = await tx
        .update(leads)
        .set({ assignedSalesUserId: dto.assignedSalesUserId, updatedAt: new Date() })
        .where(eq(leads.id, leadId))
        .returning();

      const outboxId = await this.outboxService.writeInTx(tx, {
        aggregateType: 'lead',
        aggregateId: leadId,
        eventName: 'crm.lead.assigned',
        queueName: 'notifications',
        payload: { leadId, assignedSalesUserId: dto.assignedSalesUserId },
      });

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.lead.assigned',
        entityType: 'lead',
        entityId: leadId,
        beforeData: { assignedSalesUserId: leadRow.assignedSalesUserId },
        afterData: { assignedSalesUserId: dto.assignedSalesUserId },
        ipAddress,
      });

      const [enriched] = await this.enrichLeadDtos(tx, [updated ?? leadRow]);
      return { enriched: enriched!, outboxId };
    });

    await this.outboxService.notifyRelayBestEffort(out.outboxId);
    return out.enriched;
  }

  async logActivity(params: {
    principal: AuthenticatedPrincipal;
    leadId: string;
    dto: CreateLeadActivityDto;
    ipAddress: string | null;
  }): Promise<LeadActivityDto> {
    const { principal, leadId, dto, ipAddress } = params;

    const out = await this.tenantDb.withPlatformScope(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);
      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      this.assertLeadAccessInScope(principal, leadRow, 'crm.leads.update');

      const [created] = await tx
        .insert(leadActivities)
        .values({
          leadId,
          actorUserId: principal.userId,
          activityType: dto.activityType,
          summary: dto.summary,
          outcome: dto.outcome ?? null,
          nextFollowUpAt: dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null,
          completedAt: dto.completedAt ? new Date(dto.completedAt) : new Date(),
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create lead activity');
      }

      let outboxId: string | null = null;
      if (dto.nextFollowUpAt) {
        outboxId = await this.outboxService.writeInTx(tx, {
          aggregateType: 'lead',
          aggregateId: leadId,
          eventName: 'crm.followup.due',
          queueName: 'notifications',
          payload: {
            leadId,
            activityId: created.id,
            nextFollowUpAt: dto.nextFollowUpAt,
            assignedSalesUserId: leadRow.assignedSalesUserId,
          },
        });
      }

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.activity.logged',
        entityType: 'lead_activity',
        entityId: created.id,
        afterData: { leadId, activityType: created.activityType },
        ipAddress,
      });

      return {
        dto: {
          id: created.id,
          leadId: created.leadId,
          actorUserId: created.actorUserId,
          actorName: principal.fullName,
          activityType: created.activityType as LeadActivityType,
          summary: created.summary,
          outcome: created.outcome,
          nextFollowUpAt: created.nextFollowUpAt ? created.nextFollowUpAt.toISOString() : null,
          completedAt: created.completedAt ? created.completedAt.toISOString() : null,
          createdAt: created.createdAt.toISOString(),
        } satisfies LeadActivityDto,
        outboxId,
      };
    });

    if (out.outboxId) {
      await this.outboxService.notifyRelayBestEffort(out.outboxId);
    }

    return out.dto;
  }

  async archiveLead(params: {
    principal: AuthenticatedPrincipal;
    leadId: string;
    dto: ArchiveLeadDto;
    ipAddress: string | null;
  }): Promise<{ archived: true }> {
    const { principal, leadId, dto, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [existing] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);
      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      this.assertLeadAccessInScope(principal, existing, 'crm.leads.archive');

      if (existing.convertedTenantId !== null) {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          'Converted leads cannot be archived.',
        );
      }

      await tx
        .update(leads)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(leads.id, leadId));

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.lead.archived',
        entityType: 'lead',
        entityId: leadId,
        reason: dto.reason,
        ipAddress,
      });

      return { archived: true };
    });
  }
}
