import { Inject, Injectable } from '@nestjs/common';
import {
  computeCacMinor,
  type CampaignMetricsDto,
  type CampaignsQueryDto,
  type CampaignStatus,
  type CampaignSummaryReportDto,
  type CreateCampaignDto,
  type CreateReferralDto,
  type ReferralDto,
  type ReferralRewardStatus,
  type ReferralsQueryDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  buildPaginationMeta,
  buildSearchPattern,
  resolveSortOrder,
} from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  campaignLeads,
  campaigns,
  leads,
  referrals,
  tenants,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class MarketingService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listCampaigns(query: CampaignsQueryDto): Promise<CampaignSummaryReportDto> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.status) {
        filters.push(eq(campaigns.status, query.status));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(campaigns.name, pattern),
            ilike(campaigns.channel, pattern),
            ilike(campaigns.utmCampaign, pattern),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(campaigns)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          name: campaigns.name,
          channel: campaigns.channel,
          budgetMinor: campaigns.budgetMinor,
          spendMinor: campaigns.spendMinor,
          startsAt: campaigns.startsAt,
          status: campaigns.status,
          createdAt: campaigns.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(campaigns.startsAt),
        desc(campaigns.createdAt),
      );

      const campaignRows = await tx
        .select()
        .from(campaigns)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const ids = campaignRows.map((c) => c.id);
      const links =
        ids.length > 0
          ? await tx
              .select({
                campaignId: campaignLeads.campaignId,
                leadId: campaignLeads.leadId,
                convertedTenantId: leads.convertedTenantId,
              })
              .from(campaignLeads)
              .innerJoin(leads, eq(leads.id, campaignLeads.leadId))
              .where(inArray(campaignLeads.campaignId, ids))
          : [];

      const statsByCampaign = new Map<string, { leadsCount: number; convertedCount: number }>();
      for (const l of links) {
        const cur = statsByCampaign.get(l.campaignId) ?? { leadsCount: 0, convertedCount: 0 };
        cur.leadsCount += 1;
        if (l.convertedTenantId !== null) {
          cur.convertedCount += 1;
        }
        statsByCampaign.set(l.campaignId, cur);
      }

      // Compute honest unattributed leads count (never fabricate UTM data)
      const [unattributedRow] = await tx
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(leads)
        .leftJoin(campaignLeads, eq(campaignLeads.leadId, leads.id))
        .where(and(isNull(leads.deletedAt), isNull(campaignLeads.id)));

      const metrics: CampaignMetricsDto[] = campaignRows.map((c) => {
        const s = statsByCampaign.get(c.id) ?? { leadsCount: 0, convertedCount: 0 };
        return {
          id: c.id,
          name: c.name,
          channel: c.channel,
          utmCampaign: c.utmCampaign,
          budgetMinor: c.budgetMinor,
          spendMinor: c.spendMinor,
          currency: 'BDT',
          startsAt: c.startsAt,
          endsAt: c.endsAt,
          status: c.status as CampaignStatus,
          leadsCount: s.leadsCount,
          convertedCount: s.convertedCount,
          cacMinor: computeCacMinor(c.spendMinor, s.convertedCount),
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        };
      });

      return {
        campaigns: metrics,
        unattributedLeadsCount: unattributedRow?.count ?? 0,
        pagination: buildPaginationMeta(query.page, query.limit, total),
      };
    });
  }

  async createCampaign(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateCampaignDto;
    ipAddress: string | null;
  }): Promise<CampaignMetricsDto> {
    const { principal, dto, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [created] = await tx
        .insert(campaigns)
        .values({
          name: dto.name,
          channel: dto.channel,
          utmCampaign: dto.utmCampaign ?? null,
          budgetMinor: dto.budgetMinor,
          spendMinor: dto.spendMinor,
          currency: 'BDT',
          startsAt: dto.startsAt,
          endsAt: dto.endsAt ?? null,
          status: dto.status,
          createdBy: principal.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create campaign');
      }

      if (dto.leadIds && dto.leadIds.length > 0) {
        const validLeads = await tx
          .select({ id: leads.id, convertedTenantId: leads.convertedTenantId })
          .from(leads)
          .where(and(inArray(leads.id, dto.leadIds), isNull(leads.deletedAt)));

        for (const l of validLeads) {
          await tx
            .insert(campaignLeads)
            .values({ campaignId: created.id, leadId: l.id })
            .onConflictDoNothing({ target: [campaignLeads.campaignId, campaignLeads.leadId] });
        }
      }

      const [counts] = await tx
        .select({
          leadsCount: sql<number>`COUNT(${campaignLeads.id})::int`,
          convertedCount: sql<number>`COUNT(${leads.convertedTenantId})::int`,
        })
        .from(campaignLeads)
        .innerJoin(leads, eq(leads.id, campaignLeads.leadId))
        .where(eq(campaignLeads.campaignId, created.id));

      const leadsCount = counts?.leadsCount ?? 0;
      const convertedCount = counts?.convertedCount ?? 0;

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'marketing.campaign.saved',
        entityType: 'campaign',
        entityId: created.id,
        afterData: { name: created.name, channel: created.channel, spendMinor: created.spendMinor },
        ipAddress,
      });

      return {
        id: created.id,
        name: created.name,
        channel: created.channel,
        utmCampaign: created.utmCampaign,
        budgetMinor: created.budgetMinor,
        spendMinor: created.spendMinor,
        currency: 'BDT',
        startsAt: created.startsAt,
        endsAt: created.endsAt,
        status: created.status as CampaignStatus,
        leadsCount,
        convertedCount,
        cacMinor: computeCacMinor(created.spendMinor, convertedCount),
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async linkLead(params: {
    principal: AuthenticatedPrincipal;
    campaignId: string;
    leadId: string;
    ipAddress: string | null;
  }): Promise<{ linked: true }> {
    const { principal, campaignId, leadId, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [campaign] = await tx
        .select({ id: campaigns.id })
        .from(campaigns)
        .where(eq(campaigns.id, campaignId))
        .limit(1);
      if (!campaign) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Campaign not found.');
      }

      const [lead] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);
      if (!lead) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      await tx
        .insert(campaignLeads)
        .values({ campaignId, leadId })
        .onConflictDoNothing({ target: [campaignLeads.campaignId, campaignLeads.leadId] });

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'marketing.campaign.saved',
        entityType: 'campaign_lead',
        entityId: campaignId,
        afterData: { campaignId, leadId },
        ipAddress,
      });

      return { linked: true };
    });
  }

  async listReferrals(query: ReferralsQueryDto): Promise<PaginatedResult<ReferralDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const filters: SQL[] = [];
      if (query.rewardStatus) {
        filters.push(eq(referrals.rewardStatus, query.rewardStatus));
      }
      const pattern = buildSearchPattern(query.search);
      if (pattern) {
        filters.push(
          or(
            ilike(referrals.referrerName, pattern),
            ilike(leads.businessName, pattern),
            ilike(tenants.name, pattern),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(referrals)
        .innerJoin(leads, eq(leads.id, referrals.referredLeadId))
        .leftJoin(tenants, eq(tenants.id, referrals.referrerTenantId))
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          referrerName: referrals.referrerName,
          referredBusinessName: leads.businessName,
          rewardStatus: referrals.rewardStatus,
          rewardAmountMinor: referrals.rewardAmountMinor,
          createdAt: referrals.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(referrals.createdAt),
      );

      const rows = await tx
        .select({
          referral: referrals,
          referrerTenantName: tenants.name,
          referredBusinessName: leads.businessName,
          referredLeadStage: leads.stage,
        })
        .from(referrals)
        .innerJoin(leads, eq(leads.id, referrals.referredLeadId))
        .leftJoin(tenants, eq(tenants.id, referrals.referrerTenantId))
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      return new PaginatedResult(
        rows.map((r) => ({
          id: r.referral.id,
          referrerTenantId: r.referral.referrerTenantId,
          referrerTenantName: r.referrerTenantName,
          referrerName: r.referral.referrerName,
          referredLeadId: r.referral.referredLeadId,
          referredBusinessName: r.referredBusinessName,
          referredLeadStage: r.referredLeadStage,
          rewardStatus: r.referral.rewardStatus as ReferralRewardStatus,
          rewardAmountMinor: r.referral.rewardAmountMinor,
          createdAt: r.referral.createdAt.toISOString(),
          updatedAt: r.referral.updatedAt.toISOString(),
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

  async createReferral(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateReferralDto;
    ipAddress: string | null;
  }): Promise<ReferralDto> {
    const { principal, dto, ipAddress } = params;

    return this.tenantDb.withPlatformScope(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, dto.referredLeadId), isNull(leads.deletedAt)))
        .limit(1);
      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Referred lead not found.');
      }

      const [existing] = await tx
        .select({ id: referrals.id })
        .from(referrals)
        .where(eq(referrals.referredLeadId, dto.referredLeadId))
        .limit(1);
      if (existing) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'A referral attribution already exists for this lead.',
        );
      }

      let referrerTenantName: string | null = null;
      if (dto.referrerTenantId) {
        const [tRow] = await tx
          .select({ name: tenants.name })
          .from(tenants)
          .where(eq(tenants.id, dto.referrerTenantId))
          .limit(1);
        if (!tRow) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Referrer tenant not found.');
        }
        referrerTenantName = tRow.name;
      }

      const [created] = await tx
        .insert(referrals)
        .values({
          referrerTenantId: dto.referrerTenantId ?? null,
          referrerName: dto.referrerName,
          referredLeadId: dto.referredLeadId,
          rewardStatus: dto.rewardStatus,
          rewardAmountMinor: dto.rewardAmountMinor,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to insert referral');
      }

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'marketing.referral.saved',
        entityType: 'referral',
        entityId: created.id,
        afterData: {
          referredLeadId: created.referredLeadId,
          referrerName: created.referrerName,
          rewardAmountMinor: created.rewardAmountMinor,
        },
        ipAddress,
      });

      return {
        id: created.id,
        referrerTenantId: created.referrerTenantId,
        referrerTenantName,
        referrerName: created.referrerName,
        referredLeadId: created.referredLeadId,
        referredBusinessName: leadRow.businessName,
        referredLeadStage: leadRow.stage,
        rewardStatus: created.rewardStatus as ReferralRewardStatus,
        rewardAmountMinor: created.rewardAmountMinor,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }
}
