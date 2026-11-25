import { Inject, Injectable } from '@nestjs/common';
import type {
  CreatePlanDto,
  PlanDto,
  PlanFeatureDto,
  PlansQueryDto,
  UpdatePlanDto,
} from '@operix/contracts';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { planFeatures, plans } from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class PlansService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  private mapPlanDto(
    planRow: typeof plans.$inferSelect,
    featureRows: Array<typeof planFeatures.$inferSelect>,
  ): PlanDto {
    const features: PlanFeatureDto[] = featureRows.map((f) => ({
      id: f.id,
      featureKey: f.featureKey,
      isEnabled: f.isEnabled,
      limitValue: f.limitValue,
    }));

    return {
      id: planRow.id,
      code: planRow.code,
      name: planRow.name,
      description: planRow.description,
      monthlyPriceMinor: planRow.monthlyPriceMinor,
      currency: 'BDT',
      includedOrdersQuota: planRow.includedOrdersQuota,
      includedConversationsQuota: planRow.includedConversationsQuota,
      includedCallsQuota: planRow.includedCallsQuota,
      overagePerOrderMinor: planRow.overagePerOrderMinor,
      isActive: planRow.isActive,
      isIllustrativeSeed: planRow.isIllustrativeSeed,
      features,
      createdAt: planRow.createdAt.toISOString(),
      updatedAt: planRow.updatedAt.toISOString(),
    };
  }

  async listPlans(query: PlansQueryDto): Promise<PaginatedResult<PlanDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters = [];
      if (query.activeOnly) {
        filters.push(eq(plans.isActive, true));
      }
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(or(ilike(plans.name, pattern), ilike(plans.code, pattern)));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(plans)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const planRows = await tx
        .select()
        .from(plans)
        .where(whereClause)
        .orderBy(asc(plans.monthlyPriceMinor))
        .limit(query.limit)
        .offset(offset);

      if (planRows.length === 0) {
        return new PaginatedResult([], {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        });
      }

      const planIds = planRows.map((p) => p.id);
      const allFeatures = await tx
        .select()
        .from(planFeatures)
        .where(inArray(planFeatures.planId, planIds))
        .orderBy(asc(planFeatures.featureKey));

      const featuresByPlan = new Map<string, Array<typeof planFeatures.$inferSelect>>();
      for (const f of allFeatures) {
        const list = featuresByPlan.get(f.planId) ?? [];
        list.push(f);
        featuresByPlan.set(f.planId, list);
      }

      return new PaginatedResult(
        planRows.map((p) => this.mapPlanDto(p, featuresByPlan.get(p.id) ?? [])),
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

  async createPlan(params: {
    principal: AuthenticatedPrincipal;
    dto: CreatePlanDto;
    ipAddress: string | null;
  }): Promise<PlanDto> {
    const { principal, dto, ipAddress } = params;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [dup] = await tx
        .select({ id: plans.id })
        .from(plans)
        .where(eq(plans.code, dto.code))
        .limit(1);
      if (dup) {
        throw new DomainException('DUPLICATE_RESOURCE', `Plan code "${dto.code}" already exists.`, {
          fieldErrors: { code: ['Plan code is already in use'] },
        });
      }

      const [created] = await tx
        .insert(plans)
        .values({
          code: dto.code,
          name: dto.name,
          description: dto.description ?? null,
          monthlyPriceMinor: dto.monthlyPriceMinor,
          currency: 'BDT',
          includedOrdersQuota: dto.includedOrdersQuota,
          includedConversationsQuota: dto.includedConversationsQuota,
          includedCallsQuota: dto.includedCallsQuota,
          overagePerOrderMinor: dto.overagePerOrderMinor,
          isActive: dto.isActive,
          isIllustrativeSeed: false,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to insert subscription plan');
      }

      const featureRows: Array<typeof planFeatures.$inferSelect> = [];
      for (const feat of dto.features) {
        const [insertedFeat] = await tx
          .insert(planFeatures)
          .values({
            planId: created.id,
            featureKey: feat.featureKey,
            isEnabled: feat.isEnabled,
            limitValue: feat.limitValue ?? null,
          })
          .returning();
        if (insertedFeat) {
          featureRows.push(insertedFeat);
        }
      }

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'plans.updated',
        entityType: 'plan',
        entityId: created.id,
        afterData: { code: created.code, monthlyPriceMinor: created.monthlyPriceMinor },
        ipAddress,
      });

      return this.mapPlanDto(created, featureRows);
    });
  }

  async updatePlan(params: {
    principal: AuthenticatedPrincipal;
    planId: string;
    dto: UpdatePlanDto;
    ipAddress: string | null;
  }): Promise<PlanDto> {
    const { principal, planId, dto, ipAddress } = params;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx.select().from(plans).where(eq(plans.id, planId)).limit(1);
      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Subscription plan not found.');
      }

      const [updated] = await tx
        .update(plans)
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.monthlyPriceMinor !== undefined ? { monthlyPriceMinor: dto.monthlyPriceMinor } : {}),
          ...(dto.includedOrdersQuota !== undefined
            ? { includedOrdersQuota: dto.includedOrdersQuota }
            : {}),
          ...(dto.includedConversationsQuota !== undefined
            ? { includedConversationsQuota: dto.includedConversationsQuota }
            : {}),
          ...(dto.includedCallsQuota !== undefined ? { includedCallsQuota: dto.includedCallsQuota } : {}),
          ...(dto.overagePerOrderMinor !== undefined
            ? { overagePerOrderMinor: dto.overagePerOrderMinor }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          isIllustrativeSeed: false,
          updatedAt: new Date(),
        })
        .where(eq(plans.id, planId))
        .returning();

      if (dto.features) {
        await tx.delete(planFeatures).where(eq(planFeatures.planId, planId));
        for (const feat of dto.features) {
          await tx.insert(planFeatures).values({
            planId,
            featureKey: feat.featureKey,
            isEnabled: feat.isEnabled,
            limitValue: feat.limitValue ?? null,
          });
        }
      }

      const featureRows = await tx
        .select()
        .from(planFeatures)
        .where(eq(planFeatures.planId, planId))
        .orderBy(asc(planFeatures.featureKey));

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'plans.updated',
        entityType: 'plan',
        entityId: planId,
        beforeData: {
          name: existing.name,
          monthlyPriceMinor: existing.monthlyPriceMinor,
          includedOrdersQuota: existing.includedOrdersQuota,
        },
        afterData: {
          name: updated?.name,
          monthlyPriceMinor: updated?.monthlyPriceMinor,
          includedOrdersQuota: updated?.includedOrdersQuota,
        },
        ipAddress,
      });

      return this.mapPlanDto(updated ?? existing, featureRows);
    });
  }

  async findActivePlanInTx(tx: OperixTx, planId: string) {
    const [planRow] = await tx
      .select()
      .from(plans)
      .where(and(eq(plans.id, planId), eq(plans.isActive, true)))
      .limit(1);
    return planRow ?? null;
  }
}
