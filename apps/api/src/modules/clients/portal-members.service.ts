import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  INVITATION_TTL_HOURS,
  REDIS_REVOKED_SESSION_PREFIX,
} from '@operix/config';
import {
  CLIENT_ROLE_CODES,
  type InvitePortalMemberDto,
  type PortalMembersQueryDto,
  type RoleCode,
  type TenantMemberDto,
  type UpdatePortalMemberDto,
} from '@operix/contracts';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  refreshTokens,
  roles,
  tenantMembers,
  userInvitations,
  userRoles,
  users,
  userSessions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { MailerService } from '../../core/mailer/mailer.module.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { TokenService } from '../auth/token.service.js';

@Injectable()
export class PortalMembersService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(MailerService) private readonly mailerService: MailerService,
    @Inject(TokenService) private readonly tokenService: TokenService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Optional() @Inject(RealtimeEmitterService) private readonly realtimeEmitter?: RealtimeEmitterService,
  ) {}

  async listMembers(
    tenantId: string,
    query: PortalMembersQueryDto,
  ): Promise<PaginatedResult<TenantMemberDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters = [eq(tenantMembers.tenantId, tenantId)];
      if (query.status) {
        filters.push(eq(tenantMembers.status, query.status));
      }

      const whereClause = and(...filters);
      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(tenantMembers)
        .where(whereClause);
      const total = countRow?.total ?? 0;

      const memberRows = await tx
        .select({
          member: tenantMembers,
          email: users.email,
          fullName: users.fullName,
        })
        .from(tenantMembers)
        .innerJoin(users, eq(users.id, tenantMembers.userId))
        .where(whereClause)
        .orderBy(desc(tenantMembers.isPrimaryOwner), desc(tenantMembers.joinedAt))
        .limit(query.limit)
        .offset(offset);

      if (memberRows.length === 0) {
        return new PaginatedResult([], {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        });
      }

      const userIds = memberRows.map((m) => m.member.userId);
      const roleBindings = await tx
        .select({
          userId: userRoles.userId,
          roleCode: roles.code,
          roleName: roles.name,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(inArray(userRoles.userId, userIds), eq(userRoles.tenantId, tenantId)));

      const roleByUser = new Map<string, { roleCode: RoleCode; roleName: string }>();
      for (const rb of roleBindings) {
        roleByUser.set(rb.userId, {
          roleCode: rb.roleCode as RoleCode,
          roleName: rb.roleName,
        });
      }

      const items: TenantMemberDto[] = memberRows.map((row) => {
        const rb = roleByUser.get(row.member.userId);
        return {
          id: row.member.id,
          tenantId: row.member.tenantId,
          userId: row.member.userId,
          email: row.email,
          fullName: row.fullName,
          status: row.member.status,
          isPrimaryOwner: row.member.isPrimaryOwner,
          roleCode: rb?.roleCode ?? null,
          roleName: rb?.roleName ?? null,
          joinedAt: row.member.joinedAt.toISOString(),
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

  async inviteMember(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: InvitePortalMemberDto;
    ipAddress: string | null;
  }): Promise<{ invitationId: string; email: string; roleCode: string; expiresAt: string }> {
    const { principal, tenantId, dto, ipAddress } = params;

    if (!(CLIENT_ROLE_CODES as readonly string[]).includes(dto.roleCode)) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Portal invitations may only assign CLIENT_* roles.',
      );
    }

    const rawToken = this.tokenService.generateOpaqueToken();
    const tokenHash = this.tokenService.hashOpaqueToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600 * 1000);
    const emailLower = dto.email.trim().toLowerCase();

    const created = await this.tenantDb.withSystemBypass(async (tx) => {
      const [roleRow] = await tx
        .select()
        .from(roles)
        .where(sql`${roles.tenantId} IS NULL AND ${roles.code} = ${dto.roleCode}`)
        .limit(1);

      if (!roleRow || roleRow.roleCategory !== 'CLIENT') {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Role "${dto.roleCode}" is not a valid CLIENT category role.`,
        );
      }

      const [existingUser] = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.email}) = ${emailLower}`)
        .limit(1);

      if (existingUser) {
        const [activeMember] = await tx
          .select({ id: tenantMembers.id })
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tenantId),
              eq(tenantMembers.userId, existingUser.id),
              eq(tenantMembers.status, 'ACTIVE'),
            ),
          )
          .limit(1);
        if (activeMember) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            'This user is already an active member of the organization.',
          );
        }
      }

      const [invite] = await tx
        .insert(userInvitations)
        .values({
          tenantId,
          email: emailLower,
          roleId: roleRow.id,
          invitationType: 'CLIENT_MEMBER',
          tokenHash,
          invitedBy: principal.userId,
          expiresAt,
        })
        .returning({ id: userInvitations.id });

      if (!invite) {
        throw new Error('Failed to insert portal member invitation');
      }

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'portal.member_changed',
        entityType: 'user_invitation',
        entityId: invite.id,
        afterData: { email: emailLower, roleCode: dto.roleCode },
        ipAddress,
      });

      return { id: invite.id, roleName: roleRow.name };
    });

    const inviteUrl = `${this.envService.env.APP_URL}/invite/accept?token=${encodeURIComponent(rawToken)}`;
    await this.mailerService.sendInvitationEmail({
      to: emailLower,
      roleName: created.roleName,
      inviteUrl,
    });

    return {
      invitationId: created.id,
      email: emailLower,
      roleCode: dto.roleCode,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async updateMemberRole(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    memberId: string;
    dto: UpdatePortalMemberDto;
    ipAddress: string | null;
  }): Promise<TenantMemberDto> {
    const { principal, tenantId, memberId, dto, ipAddress } = params;

    if (!(CLIENT_ROLE_CODES as readonly string[]).includes(dto.roleCode)) {
      throw new DomainException(
        'VALIDATION_ERROR',
        'Portal role changes are restricted to CLIENT_* roles.',
      );
    }

    const updated = await this.tenantDb.withSystemBypass(async (tx) => {
      const [memberRow] = await tx
        .select({
          member: tenantMembers,
          email: users.email,
          fullName: users.fullName,
        })
        .from(tenantMembers)
        .innerJoin(users, eq(users.id, tenantMembers.userId))
        .where(and(eq(tenantMembers.id, memberId), eq(tenantMembers.tenantId, tenantId)))
        .limit(1);

      if (!memberRow) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Tenant member not found.');
      }
      if (memberRow.member.isPrimaryOwner && dto.roleCode !== 'CLIENT_OWNER') {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Primary organization owner must retain CLIENT_OWNER role.',
        );
      }

      const [nextRole] = await tx
        .select()
        .from(roles)
        .where(sql`${roles.tenantId} IS NULL AND ${roles.code} = ${dto.roleCode}`)
        .limit(1);
      if (!nextRole || nextRole.roleCategory !== 'CLIENT') {
        throw new DomainException(
          'VALIDATION_ERROR',
          `Role "${dto.roleCode}" is not a valid CLIENT category role.`,
        );
      }

      const existingRoles = await tx
        .select({
          id: userRoles.id,
          roleCode: roles.code,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(eq(userRoles.userId, memberRow.member.userId), eq(userRoles.tenantId, tenantId)));

      await tx
        .delete(userRoles)
        .where(and(eq(userRoles.userId, memberRow.member.userId), eq(userRoles.tenantId, tenantId)));

      await tx.insert(userRoles).values({
        userId: memberRow.member.userId,
        roleId: nextRole.id,
        tenantId,
        assignedBy: principal.userId,
      });

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'portal.member_changed',
        entityType: 'tenant_member',
        entityId: memberId,
        beforeData: { roleCodes: existingRoles.map((r) => r.roleCode) },
        afterData: { userId: memberRow.member.userId, roleCode: nextRole.code },
        ipAddress,
      });

      return {
        id: memberRow.member.id,
        tenantId: memberRow.member.tenantId,
        userId: memberRow.member.userId,
        email: memberRow.email,
        fullName: memberRow.fullName,
        status: memberRow.member.status,
        isPrimaryOwner: memberRow.member.isPrimaryOwner,
        roleCode: nextRole.code as RoleCode,
        roleName: nextRole.name,
        joinedAt: memberRow.member.joinedAt.toISOString(),
      } satisfies TenantMemberDto;
    });

    await this.realtimeEmitter?.emitRbacUpdated([updated.userId], {
      reason: 'PORTAL_MEMBERSHIP_UPDATED',
      affectedUserId: updated.userId,
      roleCode: updated.roleCode ?? undefined,
      tenantId,
      updatedAt: new Date().toISOString(),
    });

    return updated;
  }

  async removeMember(params: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    memberId: string;
    ipAddress: string | null;
  }): Promise<{ removed: true }> {
    const { principal, tenantId, memberId, ipAddress } = params;
    const now = new Date();

    const { revokedSessionIds, affectedUserId } = await this.tenantDb.withSystemBypass(async (tx) => {
      const [member] = await tx
        .select()
        .from(tenantMembers)
        .where(and(eq(tenantMembers.id, memberId), eq(tenantMembers.tenantId, tenantId)))
        .limit(1);

      if (!member) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Tenant member not found.');
      }
      if (member.isPrimaryOwner) {
        throw new DomainException(
          'VALIDATION_ERROR',
          'Primary organization owner cannot be removed directly.',
        );
      }

      await tx
        .update(tenantMembers)
        .set({ status: 'REMOVED', updatedAt: now })
        .where(eq(tenantMembers.id, memberId));

      const killed = await tx
        .update(userSessions)
        .set({ revokedAt: now, revokedReason: 'TENANT_MEMBER_REMOVED' })
        .where(and(eq(userSessions.userId, member.userId), isNull(userSessions.revokedAt)))
        .returning({ id: userSessions.id });

      if (killed.length > 0) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(inArray(refreshTokens.sessionId, killed.map((k) => k.id)));
      }

      await this.auditService.record(tx, {
        tenantId,
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'portal.member_changed',
        entityType: 'tenant_member',
        entityId: memberId,
        beforeData: { status: member.status },
        afterData: { status: 'REMOVED', userId: member.userId },
        ipAddress,
      });

      return { revokedSessionIds: killed.map((k) => k.id), affectedUserId: member.userId };
    });

    if (revokedSessionIds.length > 0 && (await this.redisService.ensureConnected())) {
      for (const sid of revokedSessionIds) {
        await this.redisService.client.set(
          `${REDIS_REVOKED_SESSION_PREFIX}${sid}`,
          '1',
          'EX',
          ACCESS_TOKEN_TTL_SECONDS,
        );
      }
    }

    await this.realtimeEmitter?.emitRbacUpdated([affectedUserId], {
      reason: 'PORTAL_MEMBERSHIP_UPDATED',
      affectedUserId,
      tenantId,
      updatedAt: new Date().toISOString(),
    });

    return { removed: true };
  }
}
