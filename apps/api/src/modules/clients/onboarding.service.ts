import { Inject, Injectable } from '@nestjs/common';
import type {
  AcceptServiceAgreementDto,
  CompleteOnboardingDto,
  CompleteOnboardingItemDto,
  OnboardingChecklistDto,
  ServiceAgreementDto,
} from '@operix/contracts';
import { and, asc, desc, eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  clientOnboardingChecklists,
  clientOnboardingItems,
  serviceAgreements,
  tenants,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

@Injectable()
export class OnboardingService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  async buildChecklistDtoInTx(tx: OperixTx, tenantId: string): Promise<OnboardingChecklistDto | null> {
    const [checklist] = await tx
      .select()
      .from(clientOnboardingChecklists)
      .where(eq(clientOnboardingChecklists.tenantId, tenantId))
      .limit(1);

    if (!checklist) {
      return null;
    }

    const [items, latestAgreementRows] = await Promise.all([
      tx
        .select()
        .from(clientOnboardingItems)
        .where(eq(clientOnboardingItems.checklistId, checklist.id))
        .orderBy(asc(clientOnboardingItems.sortOrder)),
      tx
        .select({ id: serviceAgreements.id })
        .from(serviceAgreements)
        .where(eq(serviceAgreements.tenantId, tenantId))
        .limit(1),
    ]);

    const completedCount = items.filter((i) => i.isCompleted).length;
    const requiredRemainingCount = items.filter((i) => i.isRequired && !i.isCompleted).length;
    const agreementAccepted = latestAgreementRows.length > 0;
    const canActivate = requiredRemainingCount === 0 && agreementAccepted;

    return {
      id: checklist.id,
      tenantId: checklist.tenantId,
      status: checklist.status as OnboardingChecklistDto['status'],
      completedCount,
      requiredRemainingCount,
      agreementAccepted,
      canActivate,
      completedAt: checklist.completedAt ? checklist.completedAt.toISOString() : null,
      items: items.map((i) => ({
        id: i.id,
        itemKey: i.itemKey,
        title: i.title,
        isRequired: i.isRequired,
        isCompleted: i.isCompleted,
        verifiedBy: i.verifiedBy,
        verifiedAt: i.verifiedAt ? i.verifiedAt.toISOString() : null,
        notes: i.notes,
        sortOrder: i.sortOrder,
      })),
    };
  }

  async updateItem(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    itemKey: string;
    dto: CompleteOnboardingItemDto;
    ipAddress: string | null;
  }): Promise<OnboardingChecklistDto> {
    const { principal, tenantId, itemKey, dto, ipAddress } = params;
    const now = new Date();

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [checklist] = await tx
        .select()
        .from(clientOnboardingChecklists)
        .where(eq(clientOnboardingChecklists.tenantId, tenantId))
        .limit(1);

      if (!checklist) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Onboarding checklist not found for tenant.');
      }

      const [existingItem] = await tx
        .select()
        .from(clientOnboardingItems)
        .where(
          and(
            eq(clientOnboardingItems.checklistId, checklist.id),
            eq(clientOnboardingItems.itemKey, itemKey),
          ),
        )
        .limit(1);

      if (!existingItem) {
        throw new DomainException('RESOURCE_NOT_FOUND', `Onboarding item "${itemKey}" not found.`);
      }

      await tx
        .update(clientOnboardingItems)
        .set({
          isCompleted: dto.isCompleted,
          verifiedBy: dto.isCompleted ? principal.userId : null,
          verifiedAt: dto.isCompleted ? now : null,
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        })
        .where(eq(clientOnboardingItems.id, existingItem.id));

      const dtoAfter = await this.buildChecklistDtoInTx(tx, tenantId);
      if (!dtoAfter) {
        throw new Error('Failed to rebuild onboarding checklist');
      }

      if (checklist.status !== 'COMPLETED') {
        const nextStatus = dtoAfter.canActivate ? 'READY_FOR_GO_LIVE' : 'IN_PROGRESS';
        await tx
          .update(clientOnboardingChecklists)
          .set({ status: nextStatus, updatedAt: now })
          .where(eq(clientOnboardingChecklists.id, checklist.id));
        dtoAfter.status = nextStatus;
      }

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.onboarding_item_updated',
        entityType: 'client_onboarding_item',
        entityId: existingItem.id,
        beforeData: { itemKey, isCompleted: existingItem.isCompleted },
        afterData: { itemKey, isCompleted: dto.isCompleted },
        ipAddress,
      });

      return dtoAfter;
    });
  }

  async completeOnboarding(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CompleteOnboardingDto;
    ipAddress: string | null;
  }): Promise<{ tenantStatus: 'ACTIVE'; checklist: OnboardingChecklistDto }> {
    const { principal, tenantId, dto, ipAddress } = params;
    const now = new Date();

    const out = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const checklistDto = await this.buildChecklistDtoInTx(tx, tenantId);
      if (!checklistDto) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Onboarding checklist not found for tenant.');
      }

      const missingRequiredKeys = checklistDto.items
        .filter((i) => i.isRequired && !i.isCompleted)
        .map((i) => i.itemKey);

      if (!checklistDto.agreementAccepted) {
        missingRequiredKeys.push('service_agreement_not_accepted');
      } else if (dto.serviceAgreementVersion) {
        const [matchingAgreement] = await tx
          .select({ id: serviceAgreements.id })
          .from(serviceAgreements)
          .where(
            and(
              eq(serviceAgreements.tenantId, tenantId),
              eq(serviceAgreements.version, dto.serviceAgreementVersion),
            ),
          )
          .limit(1);
        if (!matchingAgreement) {
          missingRequiredKeys.push(`service_agreement_v${dto.serviceAgreementVersion}`);
        }
      }

      if (missingRequiredKeys.length > 0) {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Cannot activate client while mandatory onboarding blockers remain: ${missingRequiredKeys.join(', ')}`,
          { missingItems: missingRequiredKeys },
        );
      }

      await tx
        .update(clientOnboardingChecklists)
        .set({
          status: 'COMPLETED',
          completedBy: principal.userId,
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(clientOnboardingChecklists.id, checklistDto.id));

      await tx
        .update(tenants)
        .set({ status: 'ACTIVE', updatedAt: now })
        .where(eq(tenants.id, tenantId));

      const outboxId = await this.outboxService.writeInTx(tx, {
        tenantId,
        aggregateType: 'tenant',
        aggregateId: tenantId,
        eventName: 'clients.activated',
        queueName: 'notifications',
        payload: { tenantId, activatedBy: principal.userId },
      });

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.activated',
        entityType: 'tenant',
        entityId: tenantId,
        afterData: { status: 'ACTIVE', checklistId: checklistDto.id },
        ipAddress,
      });

      const refreshed = await this.buildChecklistDtoInTx(tx, tenantId);
      return {
        outboxId,
        checklist: refreshed ?? { ...checklistDto, status: 'COMPLETED' as const },
      };
    });

    await this.outboxService.notifyRelayBestEffort(out.outboxId);
    return {
      tenantStatus: 'ACTIVE',
      checklist: out.checklist,
    };
  }

  async acceptServiceAgreement(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: AcceptServiceAgreementDto;
    ipAddress: string | null;
  }): Promise<ServiceAgreementDto> {
    const { principal, tenantId, dto, ipAddress } = params;
    const now = new Date();

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(serviceAgreements)
        .where(
          and(
            eq(serviceAgreements.tenantId, tenantId),
            eq(serviceAgreements.version, dto.version),
          ),
        )
        .limit(1);

      if (existing) {
        return {
          id: existing.id,
          tenantId: existing.tenantId,
          version: existing.version,
          termsHash: existing.termsHash,
          acceptedByUserId: existing.acceptedByUserId,
          acceptedAt: existing.acceptedAt.toISOString(),
          ipAddress: existing.ipAddress,
        };
      }

      const [created] = await tx
        .insert(serviceAgreements)
        .values({
          tenantId,
          version: dto.version,
          termsHash: dto.termsHash,
          acceptedByUserId: principal.userId,
          acceptedAt: now,
          ipAddress,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to save service agreement acceptance');
      }

      // Auto-complete the agreement_signed onboarding item when present
      await tx
        .update(clientOnboardingItems)
        .set({
          isCompleted: true,
          verifiedBy: principal.userId,
          verifiedAt: now,
          notes: `Accepted v${dto.version}`,
        })
        .where(
          and(
            eq(clientOnboardingItems.tenantId, tenantId),
            eq(clientOnboardingItems.itemKey, 'agreement_signed'),
          ),
        );

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.agreement_accepted',
        entityType: 'service_agreement',
        entityId: created.id,
        afterData: { version: created.version, termsHash: created.termsHash },
        ipAddress,
      });

      return {
        id: created.id,
        tenantId: created.tenantId,
        version: created.version,
        termsHash: created.termsHash,
        acceptedByUserId: created.acceptedByUserId,
        acceptedAt: created.acceptedAt.toISOString(),
        ipAddress: created.ipAddress,
      };
    });
  }

  async getLatestAgreementInTx(tx: OperixTx, tenantId: string): Promise<ServiceAgreementDto | null> {
    const [row] = await tx
      .select()
      .from(serviceAgreements)
      .where(eq(serviceAgreements.tenantId, tenantId))
      .orderBy(desc(serviceAgreements.acceptedAt))
      .limit(1);

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      tenantId: row.tenantId,
      version: row.version,
      termsHash: row.termsHash,
      acceptedByUserId: row.acceptedByUserId,
      acceptedAt: row.acceptedAt.toISOString(),
      ipAddress: row.ipAddress,
    };
  }
}
