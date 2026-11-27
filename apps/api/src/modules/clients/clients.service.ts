import { Inject, Injectable, Optional } from '@nestjs/common';
import { INVITATION_TTL_HOURS } from '@operix/config';
import type {
  BusinessHourDto,
  ClientDetailDto,
  ClientProfileDto,
  ClientSummaryDto,
  ClientsQueryDto,
  CreateDirectClientDto,
  HolidayDto,
  OnboardingChecklistStatus,
  PutBusinessHoursDto,
  PutClientStaffAssignmentsDto,
  StaffAssignmentDto,
  SubscriptionStatus,
  SuspendClientDto,
  TenantSettingsDto,
  UpdateClientProfileDto,
  UpdateTenantSettingsDto,
} from '@operix/contracts';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import { resolveStaffAccessibleTenantIds } from '../../common/helpers/staff-tenant-access.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  clientApprovals,
  clientOnboardingChecklists,
  clientOnboardingItems,
  clientProfiles,
  plans,
  roles,
  staffClientAssignments,
  subscriptions,
  tenantBusinessHours,
  tenantHolidays,
  tenants,
  tenantSettings,
  userInvitations,
  userRoles,
  users,
} from '../../core/database/schema/index.js';
import { DEFAULT_ONBOARDING_ITEMS } from '../../core/database/seeds/dev-tenants.seed.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { MailerService } from '../../core/mailer/mailer.module.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { TokenService } from '../auth/token.service.js';
import { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { OnboardingService } from './onboarding.service.js';

@Injectable()
export class ClientsService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(MailerService) private readonly mailerService: MailerService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(TokenService) private readonly tokenService: TokenService,
    @Inject(SubscriptionsService) private readonly subscriptionsService: SubscriptionsService,
    @Inject(OnboardingService) private readonly onboardingService: OnboardingService,
    @Optional() @Inject(RealtimeEmitterService) private readonly realtimeEmitter?: RealtimeEmitterService,
  ) {}

  async provisionTenantInTx(
    tx: OperixTx,
    input: {
      name: string;
      slug: string;
      ownerEmail: string;
      ownerFullName: string;
      planId: string;
      niche: string;
      escalationPhone: string;
      timezone: string;
      locale: 'bn' | 'en';
      invitedByUserId: string;
      socialPageUrl?: string | null;
      socialHandle?: string | null;
      auditAction: string;
      ipAddress: string | null;
    },
  ): Promise<{
    tenantId: string;
    slug: string;
    subscriptionId: string;
    invitationId: string;
    rawInviteToken: string;
    ownerEmail: string;
    outboxId: string;
  }> {
    const [dupSlug] = await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, input.slug))
      .limit(1);

    if (dupSlug) {
      throw new DomainException('DUPLICATE_RESOURCE', `Tenant slug "${input.slug}" is already taken.`, {
        fieldErrors: { slug: ['Slug must be unique across Operix BD'] },
      });
    }

    const [createdTenant] = await tx
      .insert(tenants)
      .values({
        name: input.name.trim(),
        slug: input.slug.trim().toLowerCase(),
        status: 'PENDING_SETUP',
        timezone: input.timezone,
        currency: 'BDT',
        locale: input.locale,
      })
      .returning();

    if (!createdTenant) {
      throw new Error('Failed to create tenant record');
    }

    await tx.insert(tenantSettings).values({
      tenantId: createdTenant.id,
      codVerificationRequired: true,
      codMaxAttempts: 3,
      portalShowConversations: true,
      aiEnabled: false,
      aiPiiRedaction: true,
    });

    for (let day = 0; day <= 6; day += 1) {
      await tx.insert(tenantBusinessHours).values({
        tenantId: createdTenant.id,
        dayOfWeek: day,
        isOpen: day !== 5,
        openTime: '10:00',
        closeTime: '22:00',
      });
    }

    await tx.insert(clientProfiles).values({
      tenantId: createdTenant.id,
      legalBusinessName: input.name.trim(),
      brandName: input.name.trim(),
      niche: input.niche.trim(),
      facebookPageUrl: input.socialPageUrl || null,
      instagramHandle: input.socialHandle || null,
      escalationContactName: input.ownerFullName.trim(),
      escalationPhone: input.escalationPhone,
    });

    const [checklist] = await tx
      .insert(clientOnboardingChecklists)
      .values({
        tenantId: createdTenant.id,
        status: 'IN_PROGRESS',
      })
      .returning();
    if (!checklist) {
      throw new Error('Failed to initialize onboarding checklist');
    }

    for (const item of DEFAULT_ONBOARDING_ITEMS) {
      await tx.insert(clientOnboardingItems).values({
        tenantId: createdTenant.id,
        checklistId: checklist.id,
        itemKey: item.itemKey,
        title: item.title,
        isRequired: item.isRequired,
        isCompleted: false,
        sortOrder: item.sortOrder,
      });
    }

    const subscriptionId = await this.subscriptionsService.createSubscriptionInTx(tx, {
      tenantId: createdTenant.id,
      planId: input.planId,
      status: 'TRIAL',
      billingCycle: 'MONTHLY',
      autoRenew: true,
      periodDays: 14,
    });

    const [clientOwnerRole] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(sql`${roles.tenantId} IS NULL AND ${roles.code} = 'CLIENT_OWNER'`)
      .limit(1);

    if (!clientOwnerRole) {
      throw new Error('CLIENT_OWNER system role not seeded');
    }

    const rawInviteToken = this.tokenService.generateOpaqueToken();
    const tokenHash = this.tokenService.hashOpaqueToken(rawInviteToken);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600 * 1000);

    const [invitation] = await tx
      .insert(userInvitations)
      .values({
        tenantId: createdTenant.id,
        email: input.ownerEmail.trim().toLowerCase(),
        roleId: clientOwnerRole.id,
        invitationType: 'CLIENT_MEMBER',
        tokenHash,
        invitedBy: input.invitedByUserId,
        expiresAt,
      })
      .returning({ id: userInvitations.id });

    if (!invitation) {
      throw new Error('Failed to create Client Owner invitation');
    }

    // If the provisioning staff user is not a global admin, ensure they get assigned access to the created tenant
    const [inviter] = await tx
      .select({ isPlatformStaff: users.isPlatformStaff })
      .from(users)
      .where(eq(users.id, input.invitedByUserId))
      .limit(1);
    if (inviter?.isPlatformStaff) {
      await tx.insert(staffClientAssignments).values({
        userId: input.invitedByUserId,
        tenantId: createdTenant.id,
        assignmentRole: 'ONBOARDING_LEAD',
        isActive: true,
        assignedBy: input.invitedByUserId,
      });
    }

    const outboxId = await this.outboxService.writeInTx(tx, {
      tenantId: createdTenant.id,
      aggregateType: 'tenant',
      aggregateId: createdTenant.id,
      eventName: input.auditAction,
      queueName: 'notifications',
      payload: {
        tenantId: createdTenant.id,
        slug: createdTenant.slug,
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        invitationId: invitation.id,
      },
    });

    await this.auditService.record(tx, {
      tenantId: createdTenant.id,
      actorUserId: input.invitedByUserId,
      actorType: 'USER',
      action: input.auditAction,
      entityType: 'tenant',
      entityId: createdTenant.id,
      afterData: {
        name: createdTenant.name,
        slug: createdTenant.slug,
        subscriptionId,
        invitationId: invitation.id,
      },
      ipAddress: input.ipAddress,
    });

    return {
      tenantId: createdTenant.id,
      slug: createdTenant.slug,
      subscriptionId,
      invitationId: invitation.id,
      rawInviteToken,
      ownerEmail: input.ownerEmail.trim().toLowerCase(),
      outboxId,
    };
  }

  async listClients(
    principal: AuthenticatedPrincipal,
    query: ClientsQueryDto,
  ): Promise<PaginatedResult<ClientSummaryDto>> {
    const offset = (query.page - 1) * query.limit;
    const isGlobalAdmin = principal.roles.some(
      (r) =>
        r.tenantId === null &&
        (r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN'),
    );

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters = [];
      if (query.status) {
        filters.push(eq(tenants.status, query.status));
      }
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(or(ilike(tenants.name, pattern), ilike(tenants.slug, pattern)));
      }

      if (!isGlobalAdmin) {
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
        filters.push(inArray(tenants.id, ids));
      }

      if (query.planId) {
        const matchingSubTenants = await tx
          .select({ tenantId: subscriptions.tenantId })
          .from(subscriptions)
          .where(eq(subscriptions.planId, query.planId));
        const subTenantIds = matchingSubTenants.map((s) => s.tenantId);
        if (subTenantIds.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(tenants.id, subTenantIds));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(tenants)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          name: tenants.name,
          slug: tenants.slug,
          status: tenants.status,
          createdAt: tenants.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(tenants.createdAt),
      );

      const tenantRows = await tx
        .select()
        .from(tenants)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      if (tenantRows.length === 0) {
        return new PaginatedResult([], {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        });
      }

      const ids = tenantRows.map((t) => t.id);
      const [profiles, checklists, subs] = await Promise.all([
        tx.select().from(clientProfiles).where(inArray(clientProfiles.tenantId, ids)),
        tx
          .select({
            tenantId: clientOnboardingChecklists.tenantId,
            status: clientOnboardingChecklists.status,
          })
          .from(clientOnboardingChecklists)
          .where(inArray(clientOnboardingChecklists.tenantId, ids)),
        tx
          .select({
            tenantId: subscriptions.tenantId,
            status: subscriptions.status,
            planName: plans.name,
            createdAt: subscriptions.createdAt,
          })
          .from(subscriptions)
          .innerJoin(plans, eq(plans.id, subscriptions.planId))
          .where(inArray(subscriptions.tenantId, ids))
          .orderBy(desc(subscriptions.createdAt)),
      ]);

      const profileByTenant = new Map(profiles.map((p) => [p.tenantId, p]));
      const checklistByTenant = new Map(checklists.map((c) => [c.tenantId, c]));
      const subByTenant = new Map<string, { status: SubscriptionStatus; planName: string }>();
      for (const s of subs) {
        if (!subByTenant.has(s.tenantId)) {
          subByTenant.set(s.tenantId, { status: s.status, planName: s.planName });
        }
      }

      const items: ClientSummaryDto[] = tenantRows.map((t) => {
        const p = profileByTenant.get(t.id);
        const c = checklistByTenant.get(t.id);
        const s = subByTenant.get(t.id);
        return {
          id: t.id,
          name: t.name,
          slug: t.slug,
          status: t.status,
          locale: t.locale,
          timezone: t.timezone,
          brandName: p?.brandName ?? null,
          niche: p?.niche ?? null,
          subscriptionStatus: s?.status ?? null,
          planName: s?.planName ?? null,
          onboardingStatus: (c?.status as OnboardingChecklistStatus) ?? null,
          createdAt: t.createdAt.toISOString(),
        };
      });

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      });
    });
  }

  async createDirectClient(params: {
    principal: AuthenticatedPrincipal;
    dto: CreateDirectClientDto;
    ipAddress: string | null;
  }) {
    const { principal, dto, ipAddress } = params;

    const provisioned = await this.tenantDb.withSystemBypass(async (tx) =>
      this.provisionTenantInTx(tx, {
        name: dto.name,
        slug: dto.slug,
        ownerEmail: dto.ownerEmail,
        ownerFullName: dto.ownerFullName,
        planId: dto.planId,
        niche: dto.niche,
        escalationPhone: dto.escalationPhone ?? '+8801700000000',
        timezone: dto.timezone,
        locale: dto.locale,
        invitedByUserId: principal.userId,
        auditAction: 'clients.created',
        ipAddress,
      }),
    );

    const inviteUrl = `${this.envService.env.APP_URL}/invite/accept?token=${encodeURIComponent(
      provisioned.rawInviteToken,
    )}`;
    await this.mailerService.sendInvitationEmail({
      to: provisioned.ownerEmail,
      roleName: 'Client Owner',
      inviteUrl,
    });
    await this.outboxService.notifyRelayBestEffort(provisioned.outboxId);

    return {
      tenantId: provisioned.tenantId,
      slug: provisioned.slug,
      subscriptionId: provisioned.subscriptionId,
      invitationId: provisioned.invitationId,
    };
  }

  async getClientDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
  ): Promise<ClientDetailDto> {
    const core = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const [tenantRow] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      if (!tenantRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Client tenant not found.');
      }

      const [profileRow, settingsRow, hoursRows, holidaysRows, onboarding, latestAgreement] =
        await Promise.all([
          tx
            .select()
            .from(clientProfiles)
            .where(eq(clientProfiles.tenantId, tenantId))
            .limit(1)
            .then((r) => r[0] ?? null),
          tx
            .select()
            .from(tenantSettings)
            .where(eq(tenantSettings.tenantId, tenantId))
            .limit(1)
            .then((r) => r[0] ?? null),
          tx
            .select()
            .from(tenantBusinessHours)
            .where(eq(tenantBusinessHours.tenantId, tenantId))
            .orderBy(asc(tenantBusinessHours.dayOfWeek)),
          tx
            .select()
            .from(tenantHolidays)
            .where(eq(tenantHolidays.tenantId, tenantId))
            .orderBy(asc(tenantHolidays.holidayDate)),
          this.onboardingService.buildChecklistDtoInTx(tx, tenantId),
          this.onboardingService.getLatestAgreementInTx(tx, tenantId),
        ]);

      return {
        tenantRow,
        profileRow,
        settingsRow,
        hoursRows,
        holidaysRows,
        onboarding,
        latestAgreement,
      };
    });

    // Strictly only platform staff may view internal staff assignments (`PLATFORM_INTERNAL` `DB-016`)
    const staffAssignments = principal.isPlatformStaff
      ? await this.listStaffAssignments(tenantId)
      : [];

    return {
      tenant: {
        id: core.tenantRow.id,
        name: core.tenantRow.name,
        slug: core.tenantRow.slug,
        status: core.tenantRow.status,
        timezone: core.tenantRow.timezone,
        currency: core.tenantRow.currency,
        locale: core.tenantRow.locale,
        createdAt: core.tenantRow.createdAt.toISOString(),
      },
      profile: core.profileRow
        ? {
            id: core.profileRow.id,
            tenantId: core.profileRow.tenantId,
            legalBusinessName: core.profileRow.legalBusinessName,
            brandName: core.profileRow.brandName,
            niche: core.profileRow.niche,
            facebookPageUrl: core.profileRow.facebookPageUrl,
            instagramHandle: core.profileRow.instagramHandle,
            websiteUrl: core.profileRow.websiteUrl,
            escalationContactName: core.profileRow.escalationContactName,
            escalationPhone: core.profileRow.escalationPhone,
            returnAddress: core.profileRow.returnAddress,
            refundPolicyText: core.profileRow.refundPolicyText,
            deliveryPolicyText: core.profileRow.deliveryPolicyText,
            updatedAt: core.profileRow.updatedAt.toISOString(),
          }
        : null,
      settings: core.settingsRow
        ? {
            id: core.settingsRow.id,
            tenantId: core.settingsRow.tenantId,
            codVerificationRequired: core.settingsRow.codVerificationRequired,
            codMaxAttempts: core.settingsRow.codMaxAttempts,
            portalShowConversations: core.settingsRow.portalShowConversations,
            aiEnabled: core.settingsRow.aiEnabled,
            aiPiiRedaction: core.settingsRow.aiPiiRedaction,
            refundClientApprovalThresholdMinor: core.settingsRow.refundClientApprovalThresholdMinor,
            cancelClientApprovalThresholdMinor: core.settingsRow.cancelClientApprovalThresholdMinor,
            requireMfaForMembers: core.settingsRow.requireMfaForMembers,
            retentionDaysMessages: core.settingsRow.retentionDaysMessages,
          }
        : null,
      businessHours: core.hoursRows.map((h): BusinessHourDto => ({
        dayOfWeek: h.dayOfWeek,
        isOpen: h.isOpen,
        openTime: h.openTime.slice(0, 5),
        closeTime: h.closeTime.slice(0, 5),
      })),
      holidays: core.holidaysRows.map((h): HolidayDto => ({
        id: h.id,
        holidayDate: h.holidayDate,
        name: h.name,
      })),
      onboarding: core.onboarding,
      latestAgreement: core.latestAgreement,
      staffAssignments,
    };
  }

  async updateProfile(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: UpdateClientProfileDto;
    ipAddress: string | null;
  }): Promise<ClientProfileDto> {
    const { principal, tenantId, dto, ipAddress } = params;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(clientProfiles)
        .where(eq(clientProfiles.tenantId, tenantId))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Client profile not found.');
      }

      const [updated] = await tx
        .update(clientProfiles)
        .set({
          ...(dto.legalBusinessName !== undefined ? { legalBusinessName: dto.legalBusinessName } : {}),
          ...(dto.brandName !== undefined ? { brandName: dto.brandName } : {}),
          ...(dto.niche !== undefined ? { niche: dto.niche } : {}),
          ...(dto.facebookPageUrl !== undefined
            ? { facebookPageUrl: dto.facebookPageUrl || null }
            : {}),
          ...(dto.instagramHandle !== undefined
            ? { instagramHandle: dto.instagramHandle || null }
            : {}),
          ...(dto.websiteUrl !== undefined ? { websiteUrl: dto.websiteUrl || null } : {}),
          ...(dto.escalationContactName !== undefined
            ? { escalationContactName: dto.escalationContactName }
            : {}),
          ...(dto.escalationPhone !== undefined ? { escalationPhone: dto.escalationPhone } : {}),
          ...(dto.returnAddress !== undefined ? { returnAddress: dto.returnAddress } : {}),
          ...(dto.refundPolicyText !== undefined ? { refundPolicyText: dto.refundPolicyText } : {}),
          ...(dto.deliveryPolicyText !== undefined
            ? { deliveryPolicyText: dto.deliveryPolicyText }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(clientProfiles.id, existing.id))
        .returning();

      const row = updated ?? existing;
      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.profile_updated',
        entityType: 'client_profile',
        entityId: row.id,
        afterData: { brandName: row.brandName, escalationPhone: row.escalationPhone },
        ipAddress,
      });

      return {
        id: row.id,
        tenantId: row.tenantId,
        legalBusinessName: row.legalBusinessName,
        brandName: row.brandName,
        niche: row.niche,
        facebookPageUrl: row.facebookPageUrl,
        instagramHandle: row.instagramHandle,
        websiteUrl: row.websiteUrl,
        escalationContactName: row.escalationContactName,
        escalationPhone: row.escalationPhone,
        returnAddress: row.returnAddress,
        refundPolicyText: row.refundPolicyText,
        deliveryPolicyText: row.deliveryPolicyText,
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async updateSettings(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: UpdateTenantSettingsDto;
    ipAddress: string | null;
  }): Promise<TenantSettingsDto> {
    const { principal, tenantId, dto, ipAddress } = params;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(tenantSettings)
        .where(eq(tenantSettings.tenantId, tenantId))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Tenant settings not found.');
      }

      const [updated] = await tx
        .update(tenantSettings)
        .set({
          ...(dto.codVerificationRequired !== undefined
            ? { codVerificationRequired: dto.codVerificationRequired }
            : {}),
          ...(dto.codMaxAttempts !== undefined ? { codMaxAttempts: dto.codMaxAttempts } : {}),
          ...(dto.portalShowConversations !== undefined
            ? { portalShowConversations: dto.portalShowConversations }
            : {}),
          ...(dto.aiEnabled !== undefined ? { aiEnabled: dto.aiEnabled } : {}),
          ...(dto.aiPiiRedaction !== undefined ? { aiPiiRedaction: dto.aiPiiRedaction } : {}),
          ...(dto.refundClientApprovalThresholdMinor !== undefined
            ? { refundClientApprovalThresholdMinor: dto.refundClientApprovalThresholdMinor }
            : {}),
          ...(dto.cancelClientApprovalThresholdMinor !== undefined
            ? { cancelClientApprovalThresholdMinor: dto.cancelClientApprovalThresholdMinor }
            : {}),
          ...(dto.requireMfaForMembers !== undefined
            ? { requireMfaForMembers: dto.requireMfaForMembers }
            : {}),
          ...(dto.retentionDaysMessages !== undefined
            ? { retentionDaysMessages: dto.retentionDaysMessages }
            : {}),
          updatedBy: principal.userId,
          updatedAt: new Date(),
        })
        .where(eq(tenantSettings.id, existing.id))
        .returning();

      const row = updated ?? existing;

      if (dto.aiEnabled === true && !existing.aiEnabled) {
        const isClientMember = !principal.isPlatformStaff;
        await tx.insert(clientApprovals).values({
          tenantId,
          approvalType: 'AI_ENABLE',
          entityType: 'tenant_settings',
          entityId: row.id,
          requestedBy: principal.userId,
          status: isClientMember ? 'APPROVED' : 'PENDING',
          decisionBy: isClientMember ? principal.userId : null,
          decisionAt: isClientMember ? new Date() : null,
          decisionReason: isClientMember ? 'Enabled directly by client authorized user' : null,
          payloadSnapshot: { aiEnabled: true, aiPiiRedaction: row.aiPiiRedaction },
        });
      }

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.settings_updated',
        entityType: 'tenant_settings',
        entityId: row.id,
        beforeData: {
          codVerificationRequired: existing.codVerificationRequired,
          aiEnabled: existing.aiEnabled,
        },
        afterData: {
          codVerificationRequired: row.codVerificationRequired,
          aiEnabled: row.aiEnabled,
        },
        ipAddress,
      });

      return {
        id: row.id,
        tenantId: row.tenantId,
        codVerificationRequired: row.codVerificationRequired,
        codMaxAttempts: row.codMaxAttempts,
        portalShowConversations: row.portalShowConversations,
        aiEnabled: row.aiEnabled,
        aiPiiRedaction: row.aiPiiRedaction,
        refundClientApprovalThresholdMinor: row.refundClientApprovalThresholdMinor,
        cancelClientApprovalThresholdMinor: row.cancelClientApprovalThresholdMinor,
        requireMfaForMembers: row.requireMfaForMembers,
        retentionDaysMessages: row.retentionDaysMessages,
      };
    });
  }

  async putBusinessHours(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: PutBusinessHoursDto;
    ipAddress: string | null;
  }): Promise<{ hours: BusinessHourDto[]; holidays: HolidayDto[] }> {
    const { principal, tenantId, dto, ipAddress } = params;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      for (const day of dto.hours) {
        await tx
          .insert(tenantBusinessHours)
          .values({
            tenantId,
            dayOfWeek: day.dayOfWeek,
            isOpen: day.isOpen,
            openTime: day.openTime,
            closeTime: day.closeTime,
          })
          .onConflictDoUpdate({
            target: [tenantBusinessHours.tenantId, tenantBusinessHours.dayOfWeek],
            set: {
              isOpen: day.isOpen,
              openTime: day.openTime,
              closeTime: day.closeTime,
            },
          });
      }

      await tx.delete(tenantHolidays).where(eq(tenantHolidays.tenantId, tenantId));
      for (const hol of dto.holidays) {
        await tx
          .insert(tenantHolidays)
          .values({
            tenantId,
            holidayDate: hol.holidayDate,
            name: hol.name,
          })
          .onConflictDoNothing({
            target: [tenantHolidays.tenantId, tenantHolidays.holidayDate],
          });
      }

      const [hoursRows, holidaysRows] = await Promise.all([
        tx
          .select()
          .from(tenantBusinessHours)
          .where(eq(tenantBusinessHours.tenantId, tenantId))
          .orderBy(asc(tenantBusinessHours.dayOfWeek)),
        tx
          .select()
          .from(tenantHolidays)
          .where(eq(tenantHolidays.tenantId, tenantId))
          .orderBy(asc(tenantHolidays.holidayDate)),
      ]);

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.hours_updated',
        entityType: 'tenant_business_hours',
        entityId: tenantId,
        afterData: { daysUpdated: dto.hours.length, holidaysCount: dto.holidays.length },
        ipAddress,
      });

      return {
        hours: hoursRows.map((h) => ({
          dayOfWeek: h.dayOfWeek,
          isOpen: h.isOpen,
          openTime: h.openTime.slice(0, 5),
          closeTime: h.closeTime.slice(0, 5),
        })),
        holidays: holidaysRows.map((h) => ({
          id: h.id,
          holidayDate: h.holidayDate,
          name: h.name,
        })),
      };
    });
  }

  async suspendClient(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: SuspendClientDto;
    ipAddress: string | null;
  }): Promise<{ status: 'SUSPENDED' }> {
    const { principal, tenantId, dto, ipAddress } = params;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const [existing] = await tx
        .select({ id: tenants.id, status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Client tenant not found.');
      }

      await tx
        .update(tenants)
        .set({ status: 'SUSPENDED', updatedAt: new Date() })
        .where(eq(tenants.id, tenantId));

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.suspended',
        entityType: 'tenant',
        entityId: tenantId,
        beforeData: { status: existing.status },
        afterData: { status: 'SUSPENDED' },
        reason: dto.reason,
        ipAddress,
      });

      return { status: 'SUSPENDED' };
    });
  }

  async listPlatformStaffOptions(): Promise<
    Array<{ userId: string; fullName: string; email: string; roleCodes: string[] }>
  > {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const staff = await tx
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
        })
        .from(users)
        .where(and(eq(users.isPlatformStaff, true), eq(users.status, 'ACTIVE')))
        .orderBy(asc(users.fullName));

      if (staff.length === 0) return [];

      const bindings = await tx
        .select({
          userId: userRoles.userId,
          roleCode: roles.code,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(inArray(userRoles.userId, staff.map((s) => s.id)));

      const roleMap = new Map<string, Set<string>>();
      for (const b of bindings) {
        const set = roleMap.get(b.userId) ?? new Set<string>();
        set.add(b.roleCode);
        roleMap.set(b.userId, set);
      }

      return staff.map((u) => ({
        userId: u.id,
        fullName: u.fullName,
        email: u.email,
        roleCodes: Array.from(roleMap.get(u.id) ?? []),
      }));
    });
  }

  async listStaffAssignments(tenantId: string): Promise<StaffAssignmentDto[]> {
    return this.tenantDb.withPlatformScope(async (tx) => {
      const rows = await tx
        .select({
          id: staffClientAssignments.id,
          userId: staffClientAssignments.userId,
          tenantId: staffClientAssignments.tenantId,
          assignmentRole: staffClientAssignments.assignmentRole,
          isActive: staffClientAssignments.isActive,
          startsAt: staffClientAssignments.startsAt,
          endsAt: staffClientAssignments.endsAt,
          userEmail: users.email,
          userFullName: users.fullName,
        })
        .from(staffClientAssignments)
        .innerJoin(users, eq(users.id, staffClientAssignments.userId))
        .where(
          and(
            eq(staffClientAssignments.tenantId, tenantId),
            eq(staffClientAssignments.isActive, true),
          ),
        )
        .orderBy(asc(users.fullName));

      return rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        userEmail: r.userEmail,
        userFullName: r.userFullName,
        tenantId: r.tenantId,
        assignmentRole: r.assignmentRole,
        isActive: r.isActive,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt ? r.endsAt.toISOString() : null,
      }));
    });
  }

  async putStaffAssignments(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: PutClientStaffAssignmentsDto;
    ipAddress: string | null;
  }): Promise<StaffAssignmentDto[]> {
    const { principal, tenantId, dto, ipAddress } = params;
    const now = new Date();

    const affectedUserIds = new Set<string>(dto.assignments.map((a) => a.userId));

    await this.tenantDb.withPlatformScope(async (tx) => {
      if (dto.assignments.length > 0) {
        const targetIds = Array.from(new Set(dto.assignments.map((a) => a.userId)));
        const validUsers = await tx
          .select({ id: users.id, isPlatformStaff: users.isPlatformStaff, status: users.status })
          .from(users)
          .where(inArray(users.id, targetIds));

        if (
          validUsers.length !== targetIds.length ||
          validUsers.some((u) => !u.isPlatformStaff || u.status !== 'ACTIVE')
        ) {
          throw new DomainException(
            'VALIDATION_ERROR',
            'Only ACTIVE platform staff accounts may be assigned to a client tenant.',
          );
        }
      }

      const previousRows = await tx
        .select({ userId: staffClientAssignments.userId })
        .from(staffClientAssignments)
        .where(and(eq(staffClientAssignments.tenantId, tenantId), eq(staffClientAssignments.isActive, true)));
      for (const prev of previousRows) {
        affectedUserIds.add(prev.userId);
      }

      await tx
        .update(staffClientAssignments)
        .set({ isActive: false, updatedAt: now })
        .where(eq(staffClientAssignments.tenantId, tenantId));

      for (const a of dto.assignments) {
        await tx.insert(staffClientAssignments).values({
          userId: a.userId,
          tenantId,
          assignmentRole: a.assignmentRole,
          isActive: true,
          startsAt: a.startsAt ? new Date(a.startsAt) : now,
          endsAt: a.endsAt ? new Date(a.endsAt) : null,
          assignedBy: principal.userId,
        });

        // If user holds no global (tenantId IS NULL) platform role yet, bind matching tenant-scoped platform role
        const globalRoles = await tx
          .select({ id: userRoles.id })
          .from(userRoles)
          .where(and(eq(userRoles.userId, a.userId), sql`${userRoles.tenantId} IS NULL`))
          .limit(1);

        if (globalRoles.length === 0) {
          const [roleRow] = await tx
            .select({ id: roles.id })
            .from(roles)
            .where(sql`${roles.tenantId} IS NULL AND ${roles.code} = ${a.assignmentRole}`)
            .limit(1);
          if (roleRow) {
            await tx
              .insert(userRoles)
              .values({
                userId: a.userId,
                roleId: roleRow.id,
                tenantId,
                assignedBy: principal.userId,
              })
              .onConflictDoNothing();
          }
        }
      }

      await this.auditService.record(tx, {
        tenantId: null,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'clients.staff_assignments_updated',
        entityType: 'tenant',
        entityId: tenantId,
        afterData: {
          tenantId,
          assignments: dto.assignments.map((a) => ({
            userId: a.userId,
            assignmentRole: a.assignmentRole,
          })),
        },
        ipAddress,
      });
    });

    await this.realtimeEmitter?.emitRbacUpdated(Array.from(affectedUserIds), {
      reason: 'STAFF_ASSIGNMENTS_UPDATED',
      tenantId,
      updatedAt: new Date().toISOString(),
    });

    return this.listStaffAssignments(tenantId);
  }
}
