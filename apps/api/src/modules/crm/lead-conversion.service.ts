import { Inject, Injectable } from '@nestjs/common';
import type { ConvertLeadDto, ConvertLeadResultDto } from '@operix/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { contracts, leads } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { MailerService } from '../../core/mailer/mailer.module.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { ClientsService } from '../clients/clients.service.js';

@Injectable()
export class LeadConversionService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(ClientsService) private readonly clientsService: ClientsService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
    @Inject(MailerService) private readonly mailerService: MailerService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
  ) {}

  async convert(params: {
    principal: AuthenticatedPrincipal;
    leadId: string;
    dto: ConvertLeadDto;
    ipAddress: string | null;
  }): Promise<ConvertLeadResultDto> {
    const { principal, leadId, dto, ipAddress } = params;
    const isGlobalConvert = principal.globalPermissions.get('crm.leads.convert') === 'GLOBAL';
    const now = new Date();

    const committed = await this.tenantDb.withSystemBypass(async (tx) => {
      const [leadRow] = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
        .limit(1);

      if (!leadRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Lead not found.');
      }

      if (!isGlobalConvert && leadRow.assignedSalesUserId !== principal.userId) {
        throw new DomainException(
          'PERMISSION_DENIED',
          'Sales agents may only convert WON leads assigned directly to them.',
        );
      }

      if (leadRow.convertedTenantId !== null) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          'This lead has already been converted into an active client workspace.',
          { convertedTenantId: leadRow.convertedTenantId },
        );
      }

      if (leadRow.stage !== 'WON') {
        throw new DomainException(
          'INVALID_STATE_TRANSITION',
          `Lead must be in WON stage before conversion (current stage: ${leadRow.stage}).`,
        );
      }

      const provisioned = await this.clientsService.provisionTenantInTx(tx, {
        name: dto.tenantName,
        slug: dto.slug,
        ownerEmail: dto.ownerEmail,
        ownerFullName: dto.ownerFullName,
        planId: dto.planId,
        niche: leadRow.niche,
        escalationPhone: leadRow.phoneNormalized,
        timezone: dto.timezone,
        locale: dto.locale,
        invitedByUserId: principal.userId,
        socialPageUrl: leadRow.socialPageUrl,
        socialHandle: leadRow.socialHandle,
        auditAction: 'crm.lead.converted',
        ipAddress,
      });

      await tx
        .update(leads)
        .set({
          convertedTenantId: provisioned.tenantId,
          convertedAt: now,
          updatedAt: now,
        })
        .where(eq(leads.id, leadId));

      await tx
        .update(contracts)
        .set({ tenantId: provisioned.tenantId, updatedAt: now })
        .where(eq(contracts.leadId, leadId));

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'crm.lead.converted',
        entityType: 'lead',
        entityId: leadId,
        afterData: {
          tenantId: provisioned.tenantId,
          slug: provisioned.slug,
          subscriptionId: provisioned.subscriptionId,
          invitationId: provisioned.invitationId,
        },
        ipAddress,
      });

      return provisioned;
    });

    const inviteUrl = `${this.envService.env.APP_URL}/invite/accept?token=${encodeURIComponent(
      committed.rawInviteToken,
    )}`;
    await this.mailerService.sendInvitationEmail({
      to: committed.ownerEmail,
      roleName: 'Client Owner',
      inviteUrl,
    });
    await this.outboxService.notifyRelayBestEffort(committed.outboxId);

    return {
      tenantId: committed.tenantId,
      slug: committed.slug,
      subscriptionId: committed.subscriptionId,
      invitationId: committed.invitationId,
      alreadyConverted: false,
    };
  }
}
