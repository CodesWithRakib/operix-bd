import { Body, Controller, Get, Inject, Injectable, Module, Optional, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ACCESS_TOKEN_TTL_SECONDS, REDIS_REVOKED_SESSION_PREFIX } from '@operix/config';
import {
  AdminUsersQuerySchema,
  type AdminUsersQueryDto,
  type AdminUserDto,
  type AuthRoleBindingDto,
  type RoleCategory,
  type RoleCode,
  UpdateAdminUserSchema,
  type UpdateAdminUserDto,
} from '@operix/contracts';
import { and, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  mfaMethods,
  refreshTokens,
  roles,
  userRoles,
  users,
  userSessions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { RealtimeEmitterService } from '../../realtime/realtime-emitter.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { AllowPlatformOnly, CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';

@Injectable()
export class AdminUsersService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Optional() @Inject(RealtimeEmitterService) private readonly realtimeEmitter?: RealtimeEmitterService,
  ) {}

  async listUsers(query: AdminUsersQueryDto): Promise<PaginatedResult<AdminUserDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withSystemBypass(async (tx) => {
      const filters = [];
      if (query.status) {
        filters.push(eq(users.status, query.status));
      }
      if (query.search?.trim()) {
        const pattern = `%${query.search.trim()}%`;
        filters.push(or(ilike(users.email, pattern), ilike(users.fullName, pattern)));
      }
      if (query.roleCode) {
        const usersWithRole = await tx
          .select({ userId: userRoles.userId })
          .from(userRoles)
          .innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(eq(roles.code, query.roleCode));
        const matchedIds = usersWithRole.map((r) => r.userId);
        if (matchedIds.length === 0) {
          return new PaginatedResult([], {
            type: 'offset',
            page: query.page,
            limit: query.limit,
            total: 0,
            totalPages: 0,
          });
        }
        filters.push(inArray(users.id, matchedIds));
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const countRows = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(users)
        .where(whereClause);
      const total = countRows[0]?.total ?? 0;

      const orderExprs = resolveSortOrder(
        {
          fullName: users.fullName,
          email: users.email,
          status: users.status,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(users.createdAt),
      );

      const userRows = await tx
        .select()
        .from(users)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      if (userRows.length === 0) {
        return new PaginatedResult([], {
          type: 'offset',
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        });
      }

      const userIds = userRows.map((u) => u.id);
      const [mfaRows, roleBindingRows] = await Promise.all([
        tx
          .select({ userId: mfaMethods.userId, isEnabled: mfaMethods.isEnabled })
          .from(mfaMethods)
          .where(inArray(mfaMethods.userId, userIds)),
        tx
          .select({
            userId: userRoles.userId,
            roleId: roles.id,
            roleCode: roles.code,
            roleName: roles.name,
            roleCategory: roles.roleCategory,
            tenantId: userRoles.tenantId,
          })
          .from(userRoles)
          .innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(inArray(userRoles.userId, userIds)),
      ]);

      const mfaByUser = new Map<string, boolean>();
      for (const m of mfaRows) {
        if (m.isEnabled) {
          mfaByUser.set(m.userId, true);
        }
      }

      const rolesByUser = new Map<string, AuthRoleBindingDto[]>();
      for (const rb of roleBindingRows) {
        const list = rolesByUser.get(rb.userId) ?? [];
        list.push({
          roleId: rb.roleId,
          roleCode: rb.roleCode as RoleCode,
          roleName: rb.roleName,
          roleCategory: rb.roleCategory as RoleCategory,
          tenantId: rb.tenantId,
        });
        rolesByUser.set(rb.userId, list);
      }

      const items: AdminUserDto[] = userRows.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        phone: u.phone,
        status: u.status,
        isPlatformStaff: u.isPlatformStaff,
        mfaEnabled: Boolean(mfaByUser.get(u.id)),
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        createdAt: u.createdAt.toISOString(),
        roles: rolesByUser.get(u.id) ?? [],
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      });
    });
  }

  async updateUser(params: {
    principal: AuthenticatedPrincipal;
    targetUserId: string;
    dto: UpdateAdminUserDto;
    ipAddress: string | null;
  }): Promise<AdminUserDto> {
    const { principal, targetUserId, dto, ipAddress } = params;

    if (targetUserId === principal.userId && dto.status && dto.status !== 'ACTIVE') {
      throw new DomainException('VALIDATION_ERROR', 'Administrators cannot suspend or terminate themselves.');
    }

    const callerIsOwner = principal.roles.some((r) => r.roleCode === 'PLATFORM_OWNER');
    const now = new Date();

    const outcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const [targetUser] = await tx.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      if (!targetUser) {
        return { kind: 'NOT_FOUND' as const };
      }

      const existingRoles = await tx
        .select({
          roleId: roles.id,
          roleCode: roles.code,
          roleName: roles.name,
          roleCategory: roles.roleCategory,
          tenantId: userRoles.tenantId,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, targetUserId));

      const targetIsOwner = existingRoles.some((r) => r.roleCode === 'PLATFORM_OWNER');
      if (targetIsOwner && !callerIsOwner) {
        return { kind: 'OWNER_PROTECTED' as const };
      }

      const beforeData = {
        status: targetUser.status,
        roles: existingRoles.map((r) => ({ roleCode: r.roleCode, tenantId: r.tenantId })),
      };

      const revokedSessionIds: string[] = [];

      if (dto.status !== undefined) {
        await tx
          .update(users)
          .set({
            status: dto.status,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: now,
          })
          .where(eq(users.id, targetUserId));

        if (dto.status === 'SUSPENDED' || dto.status === 'TERMINATED') {
          const killed = await tx
            .update(userSessions)
            .set({ revokedAt: now, revokedReason: `USER_STATUS_${dto.status}` })
            .where(and(eq(userSessions.userId, targetUserId), isNull(userSessions.revokedAt)))
            .returning({ id: userSessions.id });
          for (const s of killed) {
            revokedSessionIds.push(s.id);
          }
          if (killed.length > 0) {
            await tx
              .update(refreshTokens)
              .set({ revokedAt: now })
              .where(inArray(refreshTokens.sessionId, killed.map((k) => k.id)));
          }
        }
      }

      if (dto.resetMfa) {
        await tx.delete(mfaMethods).where(eq(mfaMethods.userId, targetUserId));
        await tx
          .update(userSessions)
          .set({ mfaVerified: false })
          .where(and(eq(userSessions.userId, targetUserId), isNull(userSessions.revokedAt)));
      }

      if (dto.roleAssignments) {
        if (dto.roleAssignments.length > 0) {
          const requestedRoleIds = Array.from(new Set(dto.roleAssignments.map((a) => a.roleId)));
          const roleRows = await tx.select().from(roles).where(inArray(roles.id, requestedRoleIds));
          if (roleRows.length !== requestedRoleIds.length) {
            return { kind: 'INVALID_ROLE' as const };
          }
          const assignsOwner = roleRows.some((r) => r.code === 'PLATFORM_OWNER');
          if (assignsOwner && !callerIsOwner) {
            return { kind: 'OWNER_PROTECTED' as const };
          }
        }

        await tx.delete(userRoles).where(eq(userRoles.userId, targetUserId));
        for (const assignment of dto.roleAssignments) {
          await tx.insert(userRoles).values({
            userId: targetUserId,
            roleId: assignment.roleId,
            tenantId: assignment.tenantId ?? null,
            scopeOverride: assignment.scopeOverride ?? null,
            assignedBy: principal.userId,
          });
        }
      }

      const [updatedUser] = await tx.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      const updatedRoles = await tx
        .select({
          roleId: roles.id,
          roleCode: roles.code,
          roleName: roles.name,
          roleCategory: roles.roleCategory,
          tenantId: userRoles.tenantId,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, targetUserId));

      const [mfaRow] = await tx
        .select({ isEnabled: mfaMethods.isEnabled })
        .from(mfaMethods)
        .where(eq(mfaMethods.userId, targetUserId))
        .limit(1);

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'platform.user_updated',
        entityType: 'user',
        entityId: targetUserId,
        beforeData,
        afterData: {
          status: updatedUser?.status,
          resetMfa: Boolean(dto.resetMfa),
          roles: updatedRoles.map((r) => ({ roleCode: r.roleCode, tenantId: r.tenantId })),
        },
        ipAddress,
      });

      if (!updatedUser) {
        return { kind: 'NOT_FOUND' as const };
      }

      return {
        kind: 'OK' as const,
        revokedSessionIds,
        userDto: {
          id: updatedUser.id,
          email: updatedUser.email,
          fullName: updatedUser.fullName,
          phone: updatedUser.phone,
          status: updatedUser.status,
          isPlatformStaff: updatedUser.isPlatformStaff,
          mfaEnabled: Boolean(mfaRow?.isEnabled),
          lastLoginAt: updatedUser.lastLoginAt ? updatedUser.lastLoginAt.toISOString() : null,
          createdAt: updatedUser.createdAt.toISOString(),
          roles: updatedRoles.map((rb) => ({
            roleId: rb.roleId,
            roleCode: rb.roleCode as RoleCode,
            roleName: rb.roleName,
            roleCategory: rb.roleCategory as RoleCategory,
            tenantId: rb.tenantId,
          })),
        } satisfies AdminUserDto,
      };
    });

    if (outcome.kind === 'NOT_FOUND') {
      throw new DomainException('RESOURCE_NOT_FOUND', 'User not found.');
    }
    if (outcome.kind === 'OWNER_PROTECTED') {
      throw new DomainException('PERMISSION_DENIED', 'Only Platform Owner may modify an Owner account.');
    }
    if (outcome.kind === 'INVALID_ROLE') {
      throw new DomainException('VALIDATION_ERROR', 'One or more referenced roles do not exist.');
    }

    if (outcome.revokedSessionIds.length > 0 && (await this.redisService.ensureConnected())) {
      for (const sid of outcome.revokedSessionIds) {
        await this.redisService.client.set(
          `${REDIS_REVOKED_SESSION_PREFIX}${sid}`,
          '1',
          'EX',
          ACCESS_TOKEN_TTL_SECONDS,
        );
      }
    }

    await this.realtimeEmitter?.emitRbacUpdated([targetUserId], {
      reason: 'USER_ROLES_UPDATED',
      affectedUserId: targetUserId,
      tenantId: null,
      updatedAt: new Date().toISOString(),
    });

    return outcome.userDto;
  }
}

@ApiTags('Platform Admin Users')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('admin/users')
export class AdminUsersController {
  constructor(@Inject(AdminUsersService) private readonly adminUsersService: AdminUsersService) {}

  @Get()
  @RequirePermissions('platform.users.read')
  @ApiOperation({ summary: 'List global users with offset pagination & filters (API-149)' })
  async listUsers(@Query(new ZodValidationPipe(AdminUsersQuerySchema)) query: AdminUsersQueryDto) {
    return this.adminUsersService.listUsers(query);
  }

  @Patch(':userId')
  @RequirePermissions('platform.users.manage')
  @ApiOperation({ summary: 'Update user status, MFA reset, or role assignments (API-149)' })
  async updateUser(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(UpdateAdminUserSchema)) body: UpdateAdminUserDto,
    @Req() req: Request,
  ) {
    return this.adminUsersService.updateUser({
      principal,
      targetUserId: userId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}

@Module({
  controllers: [AdminUsersController],
  providers: [AdminUsersService],
  exports: [AdminUsersService],
})
export class AdminUsersModule {}
