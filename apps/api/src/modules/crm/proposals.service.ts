import { Inject, Injectable } from '@nestjs/common';
import type {
  ContractDto,
  ContractsQueryDto,
  CreateContractDto,
  CreateProposalDto,
  ProposalDto,
  ProposalsQueryDto,
  UpdateProposalDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { contracts, leads, plans, proposals } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { LeadsService } from './leads.service.js';

@Injectable()
export class ProposalsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(LeadsService) private readonly leadsService: LeadsService,
  ) {}

  async listProposals(
    principal: AuthenticatedPrincipal,
    query: ProposalsQueryDto,
  ): Promise<PaginatedResult<ProposalDto>> {
    const offset = (query.page - 1) * query.limit;
    const isGlobal = principal.globalPermissions.get('crm.leads.read') === 'GLOBAL';

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.leadId) {
        filters.push(eq(proposals.leadId, query.leadId));
      }
      if (query.status) {
        filters.push(eq(proposals.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(leads.businessName, pattern),
            ilike(proposals.scopeSummary, pattern),
          )!,
        );
      }
      if (!isGlobal) {
        const ownLeads = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(and(isNull(leads.deletedAt), eq(leads.assignedSalesUserId, principal.userId)));
        const ids = ownLeads.map((l) => l.id);
        if (ids.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(proposals.leadId, ids));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(proposals)
        .innerJoin(leads, eq(leads.id, proposals.leadId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          leadBusinessName: leads.businessName,
          version: proposals.version,
          proposedMonthlyFeeMinor: proposals.proposedMonthlyFeeMinor,
          status: proposals.status,
          validUntil: proposals.validUntil,
          createdAt: proposals.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(proposals.createdAt),
      );

      const rows = await tx
        .select({
          proposal: proposals,
          leadBusinessName: leads.businessName,
          planName: plans.name,
        })
        .from(proposals)
        .innerJoin(leads, eq(leads.id, proposals.leadId))
        .leftJoin(plans, eq(plans.id, proposals.planId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.proposal.id,
          leadId: r.proposal.leadId,
          leadBusinessName: r.leadBusinessName,
          version: r.proposal.version,
          planId: r.proposal.planId,
          planName: r.planName,
          proposedMonthlyFeeMinor: r.proposal.proposedMonthlyFeeMinor,
          currency: 'BDT',
          scopeSummary: r.proposal.scopeSummary,
          status: r.proposal.status as ProposalDto['status'],
          validUntil: r.proposal.validUntil,
          createdBy: r.proposal.createdBy,
          createdAt: r.proposal.createdAt.toISOString(),
          updatedAt: r.proposal.updatedAt.toISOString(),
        })),
        {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      );
    });
  }

  async createProposal(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateProposalDto;
    ipAddress: string | null;
  }): Promise<ProposalDto> {
    const { principal, dto, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, dto.leadId), isNull(leads.deletedAt)))
        .limit(1);

      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Referenced lead not found.');
      }

      this.leadsService.assertLeadAccessInScope(principal, leadRow, 'crm.leads.update');

      let planName: string | null = null;
      if (dto.planId) {
        const [planRow] = await tx
          .select({ name: plans.name })
          .from(plans)
          .where(eq(plans.id, dto.planId))
          .limit(1);
        if (!planRow) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Referenced plan not found.');
        }
        planName = planRow.name;
      }

      const [maxVer] = await tx
        .select({ maxV: sql<number>`COALESCE(MAX(${proposals.version}), 0)::int` })
        .from(proposals)
        .where(eq(proposals.leadId, dto.leadId));
      const nextVersion = (maxVer?.maxV ?? 0) + 1;

      const [created] = await tx
        .insert(proposals)
        .values({
          leadId: dto.leadId,
          version: nextVersion,
          planId: dto.planId ?? null,
          proposedMonthlyFeeMinor: dto.proposedMonthlyFeeMinor,
          currency: 'BDT',
          scopeSummary: dto.scopeSummary,
          status: dto.status,
          validUntil: dto.validUntil ?? null,
          createdBy: principal.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to insert proposal');
      }

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.proposal.created',
        entityType: 'proposal',
        entityId: created.id,
        afterData: {
          leadId: created.leadId,
          version: created.version,
          proposedMonthlyFeeMinor: created.proposedMonthlyFeeMinor,
        },
        ipAddress,
      });

      return {
        id: created.id,
        leadId: created.leadId,
        leadBusinessName: leadRow.businessName,
        version: created.version,
        planId: created.planId,
        planName,
        proposedMonthlyFeeMinor: created.proposedMonthlyFeeMinor,
        currency: 'BDT',
        scopeSummary: created.scopeSummary,
        status: created.status as ProposalDto['status'],
        validUntil: created.validUntil,
        createdBy: created.createdBy,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async updateProposalStatus(params: {
    principal: AuthenticatedPrincipal;
    proposalId: string;
    dto: UpdateProposalDto;
    ipAddress: string | null;
  }): Promise<ProposalDto> {
    const { principal, proposalId, dto, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [row] = await tx
        .select({ proposal: proposals, lead: leads })
        .from(proposals)
        .innerJoin(leads, eq(leads.id, proposals.leadId))
        .where(eq(proposals.id, proposalId))
        .limit(1);

      if (!row) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Proposal not found.');
      }

      this.leadsService.assertLeadAccessInScope(principal, row.lead, 'crm.leads.update');

      const [updated] = await tx
        .update(proposals)
        .set({ status: dto.status, updatedAt: new Date() })
        .where(eq(proposals.id, proposalId))
        .returning();

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.proposal.updated',
        entityType: 'proposal',
        entityId: proposalId,
        beforeData: { status: row.proposal.status },
        afterData: { status: dto.status },
        ipAddress,
      });

      const p = updated ?? row.proposal;
      return {
        id: p.id,
        leadId: p.leadId,
        leadBusinessName: row.lead.businessName,
        version: p.version,
        planId: p.planId,
        proposedMonthlyFeeMinor: p.proposedMonthlyFeeMinor,
        currency: 'BDT',
        scopeSummary: p.scopeSummary,
        status: p.status as ProposalDto['status'],
        validUntil: p.validUntil,
        createdBy: p.createdBy,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      };
    });
  }

  async listContracts(
    principal: AuthenticatedPrincipal,
    query: ContractsQueryDto,
  ): Promise<PaginatedResult<ContractDto>> {
    const offset = (query.page - 1) * query.limit;
    const isGlobal = principal.globalPermissions.get('crm.leads.read') === 'GLOBAL';

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.leadId) {
        filters.push(eq(contracts.leadId, query.leadId));
      }
      if (query.status) {
        filters.push(eq(contracts.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(contracts.contractNumber, pattern),
            ilike(leads.businessName, pattern),
          )!,
        );
      }
      if (!isGlobal) {
        const ownLeads = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(and(isNull(leads.deletedAt), eq(leads.assignedSalesUserId, principal.userId)));
        const ids = ownLeads.map((l) => l.id);
        if (ids.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(contracts.leadId, ids));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(contracts)
        .innerJoin(leads, eq(leads.id, contracts.leadId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          contractNumber: contracts.contractNumber,
          leadBusinessName: leads.businessName,
          status: contracts.status,
          signedAt: contracts.signedAt,
          createdAt: contracts.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(contracts.createdAt),
      );

      const rows = await tx
        .select({
          contract: contracts,
          leadBusinessName: leads.businessName,
        })
        .from(contracts)
        .innerJoin(leads, eq(leads.id, contracts.leadId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.contract.id,
          leadId: r.contract.leadId,
          leadBusinessName: r.leadBusinessName,
          proposalId: r.contract.proposalId,
          tenantId: r.contract.tenantId,
          contractNumber: r.contract.contractNumber,
          documentObjectKey: r.contract.documentObjectKey,
          signedAt: r.contract.signedAt ? r.contract.signedAt.toISOString() : null,
          signerName: r.contract.signerName,
          status: r.contract.status as ContractDto['status'],
          createdAt: r.contract.createdAt.toISOString(),
          updatedAt: r.contract.updatedAt.toISOString(),
        })),
        {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      );
    });
  }

  async createContract(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateContractDto;
    ipAddress: string | null;
  }): Promise<ContractDto> {
    const { principal, dto, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, dto.leadId), isNull(leads.deletedAt)))
        .limit(1);

      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Referenced lead not found.');
      }

      this.leadsService.assertLeadAccessInScope(principal, leadRow, 'crm.leads.update');

      const [dup] = await tx
        .select({ id: contracts.id })
        .from(contracts)
        .where(eq(contracts.contractNumber, dto.contractNumber))
        .limit(1);
      if (dup) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `Contract number "${dto.contractNumber}" already exists.`,
          { fieldErrors: { contractNumber: ['Contract number must be unique'] } },
        );
      }

      const [created] = await tx
        .insert(contracts)
        .values({
          leadId: dto.leadId,
          proposalId: dto.proposalId ?? null,
          tenantId: leadRow.convertedTenantId ?? null,
          contractNumber: dto.contractNumber,
          documentObjectKey: dto.documentObjectKey ?? null,
          signedAt: dto.signedAt ? new Date(dto.signedAt) : dto.status === 'SIGNED' ? new Date() : null,
          signerName: dto.signerName ?? null,
          status: dto.status,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create contract');
      }

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.contract.recorded',
        entityType: 'contract',
        entityId: created.id,
        afterData: { contractNumber: created.contractNumber, leadId: created.leadId },
        ipAddress,
      });

      return {
        id: created.id,
        leadId: created.leadId,
        leadBusinessName: leadRow.businessName,
        proposalId: created.proposalId,
        tenantId: created.tenantId,
        contractNumber: created.contractNumber,
        documentObjectKey: created.documentObjectKey,
        signedAt: created.signedAt ? created.signedAt.toISOString() : null,
        signerName: created.signerName,
        status: created.status as ContractDto['status'],
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }
}
