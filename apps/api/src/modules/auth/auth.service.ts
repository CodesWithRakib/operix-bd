import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DEV_MFA_BYPASS_OTP,
  INVITATION_TTL_HOURS,
  PASSWORD_RESET_TTL_MINUTES,
  PRIVILEGED_MFA_ROLES,
  REDIS_REVOKED_SESSION_PREFIX,
  REFRESH_TOKEN_TTL_DAYS,
  ACCESS_TOKEN_TTL_SECONDS,
} from '@operix/config';
import type {
  AcceptInvitationDto,
  AuthMeDto,
  AuthUserDto,
  InvitationPreviewDto,
  LoginResponseDto,
  MfaSetupResponseDto,
  PermissionKey,
  SessionDto,
} from '@operix/contracts';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { AuditService } from '../../core/audit/audit.module.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import {
  mfaMethods,
  passwordResetTokens,
  refreshTokens,
  roles,
  securityEvents,
  tenantMembers,
  tenants,
  tenantSettings,
  userInvitations,
  userRoles,
  users,
  userSessions,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { MailerService } from '../../core/mailer/mailer.module.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { AccessControlService } from '../access-control/access-control.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import { AuthRateLimitService } from './auth-rate-limit.service.js';
import { MfaService } from './mfa.service.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';

export interface AuthCookieBundle {
  accessToken: string;
  refreshToken?: string;
  csrfToken: string;
}

@Injectable()
export class AuthService {
  private readonly dummyHashPromise: Promise<string>;

  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(TokenService) private readonly tokenService: TokenService,
    @Inject(MfaService) private readonly mfaService: MfaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(MailerService) private readonly mailerService: MailerService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
    @Inject(AccessControlService) private readonly accessControl: AccessControlService,
    @Inject(AuthRateLimitService) private readonly rateLimit: AuthRateLimitService,
  ) {
    this.dummyHashPromise = this.passwordService.hash('operix-constant-time-dummy-password');
  }

  async login(input: {
    email: string;
    password: string;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<{ payload: LoginResponseDto; cookies: AuthCookieBundle | null }> {
    const emailLower = input.email.trim().toLowerCase();
    await this.rateLimit.consume({
      bucketKey: `login:${emailLower}`,
      maxAttempts: 10,
      windowSeconds: 300,
    });

    const userRow = await this.tenantDb.withSystemBypass(async (tx) => {
      const [found] = await tx
        .select()
        .from(users)
        .where(sql`LOWER(${users.email}) = ${emailLower}`)
        .limit(1);
      return found ?? null;
    });

    const hashToCheck = userRow?.passwordHash ?? (await this.dummyHashPromise);
    const passwordMatches = await this.passwordService.verify(hashToCheck, input.password);

    if (!userRow || !passwordMatches || userRow.status !== 'ACTIVE') {
      await this.tenantDb.withSystemBypass(async (tx) => {
        await tx.insert(securityEvents).values({
          userId: userRow?.id ?? null,
          eventType: 'LOGIN_FAILED',
          severity: 'WARN',
          details: { email: emailLower, reason: !userRow ? 'UNKNOWN_EMAIL' : 'INVALID_CREDENTIALS_OR_INACTIVE' },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
      });
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Invalid email or password.');
    }

    const result = await this.tenantDb.withSystemBypass(async (tx) => {
      const [mfaRow] = await tx
        .select()
        .from(mfaMethods)
        .where(eq(mfaMethods.userId, userRow.id))
        .limit(1);

      const userRoleRows = await tx
        .select({
          roleCode: roles.code,
          tenantId: userRoles.tenantId,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, userRow.id));

      const hasPrivilegedRole = userRoleRows.some((r) =>
        (PRIVILEGED_MFA_ROLES as readonly string[]).includes(r.roleCode),
      );

      let tenantRequiresMfa = false;
      const boundTenantIds = userRoleRows
        .map((r) => r.tenantId)
        .filter((tid): tid is string => tid !== null);
      if (boundTenantIds.length > 0) {
        const tenantSettingsRows = await tx
          .select({ requireMfa: tenantSettings.requireMfaForMembers })
          .from(tenantSettings)
          .where(inArray(tenantSettings.tenantId, boundTenantIds));
        tenantRequiresMfa = tenantSettingsRows.some((s) => s.requireMfa);
      }

      const mfaEnabled = Boolean(mfaRow?.isEnabled);
      const mustEnrollMfa = (hasPrivilegedRole || tenantRequiresMfa) && !mfaEnabled;

      const sessionExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 86400 * 1000);
      const initialMfaVerified = !mfaEnabled && !mustEnrollMfa;

      const [session] = await tx
        .insert(userSessions)
        .values({
          userId: userRow.id,
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
          mfaVerified: initialMfaVerified,
          expiresAt: sessionExpiresAt,
        })
        .returning();

      if (!session) {
        throw new Error('Failed to create user session');
      }

      if (mfaEnabled) {
        await this.auditService.record(tx, {
          actorUserId: userRow.id,
          actorType: 'USER',
          action: 'auth.login_mfa_challenge',
          entityType: 'user_session',
          entityId: session.id,
          ipAddress: input.ipAddress,
        });

        return {
          mode: 'MFA_CHALLENGE' as const,
          sessionId: session.id,
          mfaEnabled,
          mustEnrollMfa: false,
          refreshToken: undefined,
        };
      }

      await tx
        .update(users)
        .set({ lastLoginAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, userRow.id));

      const rawRefresh = this.tokenService.generateOpaqueToken();
      await tx.insert(refreshTokens).values({
        sessionId: session.id,
        familyId: randomUUID(),
        tokenHash: this.tokenService.hashOpaqueToken(rawRefresh),
        expiresAt: sessionExpiresAt,
      });

      await this.auditService.record(tx, {
        actorUserId: userRow.id,
        actorType: 'USER',
        action: 'auth.login',
        entityType: 'user_session',
        entityId: session.id,
        afterData: { mfaEnrollmentRequired: mustEnrollMfa },
        ipAddress: input.ipAddress,
      });

      return {
        mode: 'ISSUED' as const,
        sessionId: session.id,
        mfaEnabled,
        mustEnrollMfa,
        mfaVerified: initialMfaVerified,
        refreshToken: rawRefresh,
      };
    });

    const userDto: AuthUserDto = {
      id: userRow.id,
      email: userRow.email,
      fullName: userRow.fullName,
      phone: userRow.phone,
      status: userRow.status,
      isPlatformStaff: userRow.isPlatformStaff,
      mfaEnabled: result.mfaEnabled,
      mfaVerified: result.mode === 'ISSUED' ? result.mfaVerified : false,
      lastLoginAt: new Date().toISOString(),
    };

    if (result.mode === 'MFA_CHALLENGE') {
      const mfaToken = await this.tokenService.signMfaChallengeToken({
        sub: userRow.id,
        sid: result.sessionId,
      });
      return {
        payload: {
          user: userDto,
          mfaRequired: true,
          mfaEnrollmentRequired: false,
          mfaToken,
        },
        cookies: null,
      };
    }

    const accessToken = await this.tokenService.signAccessToken({
      sub: userRow.id,
      sid: result.sessionId,
      tv: userRow.tokenVersion,
      mfa: result.mfaVerified,
      isStaff: userRow.isPlatformStaff,
    });

    return {
      payload: {
        user: userDto,
        mfaRequired: result.mustEnrollMfa,
        mfaEnrollmentRequired: result.mustEnrollMfa,
      },
      cookies: {
        accessToken,
        refreshToken: result.refreshToken,
        csrfToken: this.tokenService.generateOpaqueToken(),
      },
    };
  }

  async verifyMfaChallenge(input: {
    mfaToken: string;
    code: string;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<{ payload: { user: AuthUserDto }; cookies: AuthCookieBundle }> {
    const claims = await this.tokenService.verifyMfaChallengeToken(input.mfaToken);
    if (!claims) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Invalid or expired MFA challenge token.');
    }

    await this.rateLimit.consume({
      bucketKey: `mfa:${claims.sub}`,
      maxAttempts: 8,
      windowSeconds: 300,
    });

    const txOutcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const [sessionRow] = await tx
        .select()
        .from(userSessions)
        .where(eq(userSessions.id, claims.sid))
        .limit(1);

      const [userRow] = await tx
        .select()
        .from(users)
        .where(eq(users.id, claims.sub))
        .limit(1);

      const [mfaRow] = await tx
        .select()
        .from(mfaMethods)
        .where(eq(mfaMethods.userId, claims.sub))
        .limit(1);

      if (
        !sessionRow ||
        !userRow ||
        !mfaRow ||
        !mfaRow.isEnabled ||
        sessionRow.revokedAt !== null ||
        sessionRow.expiresAt <= new Date() ||
        userRow.status !== 'ACTIVE'
      ) {
        return { kind: 'EXPIRED' as const };
      }

      const isDevBypassAllowed =
        this.envService.env.NODE_ENV === 'development' &&
        input.code.trim() === DEV_MFA_BYPASS_OTP;

      let verified = this.mfaService.verifyTotpCode(
        mfaRow.secretEncrypted,
        userRow.email,
        input.code,
      );
      let verificationMethod: 'TOTP' | 'BACKUP_CODE' | 'DEV_BYPASS_OTP' = 'TOTP';

      if (!verified && isDevBypassAllowed) {
        verified = true;
        verificationMethod = 'DEV_BYPASS_OTP';
      }

      if (!verified) {
        const backupResult = this.mfaService.consumeBackupCode(mfaRow.backupCodesHashes, input.code);
        if (backupResult.matched) {
          verified = true;
          verificationMethod = 'BACKUP_CODE';
          await tx
            .update(mfaMethods)
            .set({ backupCodesHashes: backupResult.remainingHashes, updatedAt: new Date() })
            .where(eq(mfaMethods.id, mfaRow.id));
        }
      }

      if (!verified) {
        await tx.insert(securityEvents).values({
          userId: userRow.id,
          eventType: 'MFA_VERIFICATION_FAILED',
          severity: 'WARN',
          details: { sessionId: sessionRow.id },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });
        return { kind: 'INVALID_CODE' as const };
      }

      const now = new Date();
      await tx
        .update(userSessions)
        .set({ mfaVerified: true })
        .where(eq(userSessions.id, sessionRow.id));

      await tx
        .update(users)
        .set({ lastLoginAt: now, updatedAt: now })
        .where(eq(users.id, userRow.id));

      const rawRefresh = this.tokenService.generateOpaqueToken();
      await tx.insert(refreshTokens).values({
        sessionId: sessionRow.id,
        familyId: randomUUID(),
        tokenHash: this.tokenService.hashOpaqueToken(rawRefresh),
        expiresAt: sessionRow.expiresAt,
      });

      await this.auditService.record(tx, {
        actorUserId: userRow.id,
        actorType: 'USER',
        action: 'auth.mfa_verified',
        entityType: 'user_session',
        entityId: sessionRow.id,
        afterData: { method: verificationMethod },
        ipAddress: input.ipAddress,
      });

      return {
        kind: 'VERIFIED' as const,
        userRow,
        sessionId: sessionRow.id,
        rawRefresh,
      };
    });

    if (txOutcome.kind === 'EXPIRED') {
      throw new DomainException('SESSION_EXPIRED', 'MFA session expired.');
    }
    if (txOutcome.kind === 'INVALID_CODE') {
      throw new DomainException('PERMISSION_DENIED', 'Invalid authenticator or backup code.');
    }

    const accessToken = await this.tokenService.signAccessToken({
      sub: txOutcome.userRow.id,
      sid: txOutcome.sessionId,
      tv: txOutcome.userRow.tokenVersion,
      mfa: true,
      isStaff: txOutcome.userRow.isPlatformStaff,
    });

    return {
      payload: {
        user: {
          id: txOutcome.userRow.id,
          email: txOutcome.userRow.email,
          fullName: txOutcome.userRow.fullName,
          phone: txOutcome.userRow.phone,
          status: txOutcome.userRow.status,
          isPlatformStaff: txOutcome.userRow.isPlatformStaff,
          mfaEnabled: true,
          mfaVerified: true,
          lastLoginAt: new Date().toISOString(),
        },
      },
      cookies: {
        accessToken,
        refreshToken: txOutcome.rawRefresh,
        csrfToken: this.tokenService.generateOpaqueToken(),
      },
    };
  }

  async refreshTokens(input: {
    rawRefreshToken: string | undefined;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<{ cookies: AuthCookieBundle }> {
    if (!input.rawRefreshToken) {
      throw new DomainException('SESSION_EXPIRED', 'Refresh token missing.');
    }

    const tokenHash = this.tokenService.hashOpaqueToken(input.rawRefreshToken);
    const now = new Date();

    const outcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const locked = await tx.execute<{
        token_id: string;
        session_id: string;
        family_id: string;
        used_at: Date | null;
        revoked_at: Date | null;
        token_expires_at: Date | string;
        user_id: string;
        session_revoked_at: Date | string | null;
        session_expires_at: Date | string;
        mfa_verified: boolean;
        user_status: string;
        token_version: number;
        is_platform_staff: boolean;
      }>(sql`
        SELECT
          rt.id AS token_id,
          rt.session_id,
          rt.family_id,
          rt.used_at,
          rt.revoked_at,
          rt.expires_at AS token_expires_at,
          us.user_id,
          us.revoked_at AS session_revoked_at,
          us.expires_at AS session_expires_at,
          us.mfa_verified,
          u.status::text AS user_status,
          u.token_version,
          u.is_platform_staff
        FROM refresh_tokens rt
        INNER JOIN user_sessions us ON us.id = rt.session_id
        INNER JOIN users u ON u.id = us.user_id
        WHERE rt.token_hash = ${tokenHash}
        FOR UPDATE OF rt
      `);

      const row = locked.rows[0];
      if (!row) {
        return { status: 'INVALID' as const };
      }

      if (row.used_at !== null || row.revoked_at !== null) {
        // Refresh token reuse detected -> revoke entire token family + user session
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(and(eq(refreshTokens.familyId, row.family_id), isNull(refreshTokens.revokedAt)));

        await tx
          .update(userSessions)
          .set({ revokedAt: now, revokedReason: 'REFRESH_TOKEN_REUSE_DETECTED' })
          .where(and(eq(userSessions.id, row.session_id), isNull(userSessions.revokedAt)));

        await tx.insert(securityEvents).values({
          userId: row.user_id,
          eventType: 'REFRESH_TOKEN_REUSE_DETECTED',
          severity: 'HIGH',
          details: {
            sessionId: row.session_id,
            familyId: row.family_id,
            reusedTokenId: row.token_id,
          },
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        });

        await this.auditService.record(tx, {
          actorUserId: row.user_id,
          actorType: 'SYSTEM_WORKER',
          action: 'auth.token_reuse',
          entityType: 'user_session',
          entityId: row.session_id,
          afterData: { familyId: row.family_id },
          ipAddress: input.ipAddress,
        });

        return { status: 'REUSED' as const, sessionId: row.session_id };
      }

      const tokenExpiresAt = new Date(row.token_expires_at);
      const sessionExpiresAt = new Date(row.session_expires_at);

      if (
        tokenExpiresAt <= now ||
        sessionExpiresAt <= now ||
        row.session_revoked_at !== null ||
        row.user_status !== 'ACTIVE'
      ) {
        return { status: 'EXPIRED' as const, sessionId: row.session_id };
      }

      const nextRawRefresh = this.tokenService.generateOpaqueToken();
      const [inserted] = await tx
        .insert(refreshTokens)
        .values({
          sessionId: row.session_id,
          familyId: row.family_id,
          tokenHash: this.tokenService.hashOpaqueToken(nextRawRefresh),
          expiresAt: sessionExpiresAt,
        })
        .returning({ id: refreshTokens.id });

      if (!inserted) {
        throw new Error('Failed to issue rotated refresh token');
      }

      await tx
        .update(refreshTokens)
        .set({ usedAt: now, replacedByTokenId: inserted.id })
        .where(eq(refreshTokens.id, row.token_id));

      return {
        status: 'ROTATED' as const,
        userId: row.user_id,
        sessionId: row.session_id,
        tokenVersion: row.token_version,
        mfaVerified: row.mfa_verified,
        isPlatformStaff: row.is_platform_staff,
        nextRawRefresh,
      };
    });

    if (outcome.status === 'REUSED') {
      await this.markSessionRevokedInRedis(outcome.sessionId);
      throw new DomainException(
        'SESSION_EXPIRED',
        'Refresh token reuse detected. Session has been revoked.',
      );
    }

    if (outcome.status !== 'ROTATED') {
      throw new DomainException('SESSION_EXPIRED', 'Session has expired or been revoked.');
    }

    const accessToken = await this.tokenService.signAccessToken({
      sub: outcome.userId,
      sid: outcome.sessionId,
      tv: outcome.tokenVersion,
      mfa: outcome.mfaVerified,
      isStaff: outcome.isPlatformStaff,
    });

    return {
      cookies: {
        accessToken,
        refreshToken: outcome.nextRawRefresh,
        csrfToken: this.tokenService.generateOpaqueToken(),
      },
    };
  }

  async logout(principal: AuthenticatedPrincipal, ipAddress: string | null): Promise<void> {
    const now = new Date();
    await this.tenantDb.withSystemBypass(async (tx) => {
      await tx
        .update(userSessions)
        .set({ revokedAt: now, revokedReason: 'USER_LOGOUT' })
        .where(and(eq(userSessions.id, principal.sessionId), isNull(userSessions.revokedAt)));

      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(and(eq(refreshTokens.sessionId, principal.sessionId), isNull(refreshTokens.revokedAt)));

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'auth.logout',
        entityType: 'user_session',
        entityId: principal.sessionId,
        ipAddress,
      });
    });

    await this.markSessionRevokedInRedis(principal.sessionId);
  }

  async getMe(principal: AuthenticatedPrincipal): Promise<AuthMeDto> {
    const { accessibleTenants } = await this.accessControl.resolveSessionPrincipal({
      userId: principal.userId,
      sessionId: principal.sessionId,
      tokenVersion: principal.tokenVersion,
      requestedTenantId: principal.activeTenantId,
      authTransport: principal.authTransport,
    });

    const permissionList = Array.from(principal.effectivePermissions.entries()).map(
      ([key, scope]) => ({ key, scope }),
    );
    // Include tenant-scoped keys for single-tenant or selected-tenant preview clarity
    if (!principal.activeTenantId && principal.tenantPermissions.size === 1) {
      const onlyTenantPerms = Array.from(principal.tenantPermissions.values())[0];
      if (onlyTenantPerms) {
        const seen = new Set<PermissionKey>(permissionList.map((p) => p.key));
        for (const [key, scope] of onlyTenantPerms.entries()) {
          if (!seen.has(key)) {
            permissionList.push({ key, scope });
          }
        }
      }
    }

    return {
      user: {
        id: principal.userId,
        email: principal.email,
        fullName: principal.fullName,
        phone: principal.phone,
        status: 'ACTIVE',
        isPlatformStaff: principal.isPlatformStaff,
        mfaEnabled: principal.mfaEnabled,
        mfaVerified: principal.mfaVerified,
        lastLoginAt: null,
      },
      roles: principal.roles,
      tenants: accessibleTenants,
      permissions: permissionList,
      mfaEnrollmentRequired: principal.mfaEnrollmentRequired,
    };
  }

  async setupMfa(
    principal: AuthenticatedPrincipal,
    ipAddress: string | null,
  ): Promise<MfaSetupResponseDto> {
    const existingEnabled = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select({ id: mfaMethods.id, isEnabled: mfaMethods.isEnabled })
        .from(mfaMethods)
        .where(eq(mfaMethods.userId, principal.userId))
        .limit(1);
      return Boolean(row?.isEnabled);
    });

    if (existingEnabled) {
      throw new DomainException('DUPLICATE_RESOURCE', 'TOTP MFA is already enabled on this account.');
    }

    const generated = await this.mfaService.generateEnrollment(principal.email);

    await this.tenantDb.withSystemBypass(async (tx) => {
      await tx
        .insert(mfaMethods)
        .values({
          userId: principal.userId,
          methodType: 'TOTP',
          secretEncrypted: generated.secretEncrypted,
          backupCodesHashes: generated.backupCodesHashes,
          isEnabled: false,
        })
        .onConflictDoUpdate({
          target: [mfaMethods.userId, mfaMethods.methodType],
          set: {
            secretEncrypted: generated.secretEncrypted,
            backupCodesHashes: generated.backupCodesHashes,
            isEnabled: false,
            updatedAt: new Date(),
          },
        });

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'auth.mfa_setup',
        entityType: 'mfa_method',
        ipAddress,
      });
    });

    return {
      otpauthUri: generated.otpauthUri,
      qrDataUrl: generated.qrDataUrl,
      manualKey: generated.manualKey,
      backupCodes: generated.backupCodesPlaintext,
    };
  }

  async enableMfa(
    principal: AuthenticatedPrincipal,
    code: string,
    ipAddress: string | null,
  ): Promise<{ mfaEnabled: true; cookies: AuthCookieBundle }> {
    const methodRow = await this.tenantDb.withSystemBypass(async (tx) => {
      const [row] = await tx
        .select()
        .from(mfaMethods)
        .where(eq(mfaMethods.userId, principal.userId))
        .limit(1);
      return row ?? null;
    });

    if (!methodRow) {
      throw new DomainException('VALIDATION_ERROR', 'Initiate MFA setup before enabling.');
    }

    const isDevBypassAllowed =
      this.envService.env.NODE_ENV === 'development' && code.trim() === DEV_MFA_BYPASS_OTP;
    const valid =
      isDevBypassAllowed ||
      this.mfaService.verifyTotpCode(methodRow.secretEncrypted, principal.email, code);
    if (!valid) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid 6-digit authenticator verification code.');
    }

    const now = new Date();
    await this.tenantDb.withSystemBypass(async (tx) => {
      await tx
        .update(mfaMethods)
        .set({ isEnabled: true, verifiedAt: now, updatedAt: now })
        .where(eq(mfaMethods.id, methodRow.id));

      await tx
        .update(userSessions)
        .set({ mfaVerified: true })
        .where(eq(userSessions.id, principal.sessionId));

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'auth.mfa_enabled',
        entityType: 'mfa_method',
        entityId: methodRow.id,
        ipAddress,
      });
    });

    const accessToken = await this.tokenService.signAccessToken({
      sub: principal.userId,
      sid: principal.sessionId,
      tv: principal.tokenVersion,
      mfa: true,
      isStaff: principal.isPlatformStaff,
    });

    return {
      mfaEnabled: true,
      cookies: {
        accessToken,
        csrfToken: this.tokenService.generateOpaqueToken(),
      },
    };
  }

  async listSessions(principal: AuthenticatedPrincipal): Promise<SessionDto[]> {
    return this.tenantDb.withSystemBypass(async (tx) => {
      const rows = await tx
        .select()
        .from(userSessions)
        .where(
          and(
            eq(userSessions.userId, principal.userId),
            isNull(userSessions.revokedAt),
            gt(userSessions.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(userSessions.createdAt));

      return rows.map((row) => ({
        id: row.id,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        activeTenantId: row.activeTenantId,
        mfaVerified: row.mfaVerified,
        expiresAt: row.expiresAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        isCurrent: row.id === principal.sessionId,
      }));
    });
  }

  async revokeSession(
    principal: AuthenticatedPrincipal,
    targetSessionId: string,
    ipAddress: string | null,
  ): Promise<{ revoked: true }> {
    const now = new Date();
    const result = await this.tenantDb.withSystemBypass(async (tx) => {
      const [session] = await tx
        .select()
        .from(userSessions)
        .where(eq(userSessions.id, targetSessionId))
        .limit(1);

      if (!session) {
        return { kind: 'NOT_FOUND' as const };
      }

      const canRevokeAny = principal.effectivePermissions.has('security.sessions.revoke');
      if (session.userId !== principal.userId && !canRevokeAny) {
        return { kind: 'FORBIDDEN' as const };
      }

      await tx
        .update(userSessions)
        .set({
          revokedAt: now,
          revokedReason:
            session.userId === principal.userId ? 'USER_SESSION_REVOKED' : 'ADMIN_SESSION_REVOKED',
        })
        .where(and(eq(userSessions.id, targetSessionId), isNull(userSessions.revokedAt)));

      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(and(eq(refreshTokens.sessionId, targetSessionId), isNull(refreshTokens.revokedAt)));

      await this.auditService.record(tx, {
        actorUserId: principal.userId,
        actorType: 'USER',
        action: 'auth.session_revoked',
        entityType: 'user_session',
        entityId: targetSessionId,
        afterData: { targetUserId: session.userId },
        ipAddress,
      });

      return { kind: 'REVOKED' as const };
    });

    if (result.kind === 'NOT_FOUND') {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Target session was not found.');
    }
    if (result.kind === 'FORBIDDEN') {
      throw new DomainException('PERMISSION_DENIED', 'Not authorized to revoke this session.');
    }

    await this.markSessionRevokedInRedis(targetSessionId);
    return { revoked: true };
  }

  async forgotPassword(email: string, ipAddress: string | null): Promise<{ accepted: true }> {
    const emailLower = email.trim().toLowerCase();
    await this.rateLimit.consume({
      bucketKey: `forgot:${emailLower}`,
      maxAttempts: 5,
      windowSeconds: 300,
    });

    const resetPayload = await this.tenantDb.withSystemBypass(async (tx) => {
      const [user] = await tx
        .select({ id: users.id, fullName: users.fullName, email: users.email, status: users.status })
        .from(users)
        .where(sql`LOWER(${users.email}) = ${emailLower}`)
        .limit(1);

      if (!user || user.status !== 'ACTIVE') {
        return null;
      }

      const rawToken = this.tokenService.generateOpaqueToken();
      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: this.tokenService.hashOpaqueToken(rawToken),
        expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000),
      });

      await this.auditService.record(tx, {
        actorUserId: user.id,
        actorType: 'USER',
        action: 'auth.password_reset_requested',
        entityType: 'user',
        entityId: user.id,
        ipAddress,
      });

      return { email: user.email, fullName: user.fullName, rawToken };
    });

    if (resetPayload) {
      const resetUrl = `${this.envService.env.APP_URL}/reset-password?token=${encodeURIComponent(resetPayload.rawToken)}`;
      await this.mailerService.sendPasswordResetEmail({
        to: resetPayload.email,
        fullName: resetPayload.fullName,
        resetUrl,
      });
    }

    return { accepted: true };
  }

  async resetPassword(input: {
    token: string;
    newPassword: string;
    ipAddress: string | null;
  }): Promise<{ reset: true }> {
    const tokenHash = this.tokenService.hashOpaqueToken(input.token);
    const passwordHash = await this.passwordService.hash(input.newPassword);
    const now = new Date();

    const outcome = await this.tenantDb.withSystemBypass(async (tx) => {
      const [tokenRow] = await tx
        .select()
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now),
          ),
        )
        .limit(1);

      if (!tokenRow) {
        return { kind: 'INVALID' as const };
      }

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(eq(passwordResetTokens.id, tokenRow.id));

      await tx
        .update(users)
        .set({
          passwordHash,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: now,
        })
        .where(eq(users.id, tokenRow.userId));

      const revokedSessions = await tx
        .update(userSessions)
        .set({ revokedAt: now, revokedReason: 'PASSWORD_RESET' })
        .where(and(eq(userSessions.userId, tokenRow.userId), isNull(userSessions.revokedAt)))
        .returning({ id: userSessions.id });

      const sessionIds = revokedSessions.map((s) => s.id);
      if (sessionIds.length > 0) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(inArray(refreshTokens.sessionId, sessionIds));
      }

      await this.auditService.record(tx, {
        actorUserId: tokenRow.userId,
        actorType: 'USER',
        action: 'auth.password_reset',
        entityType: 'user',
        entityId: tokenRow.userId,
        ipAddress: input.ipAddress,
      });

      return { kind: 'RESET' as const, sessionIds };
    });

    if (outcome.kind === 'INVALID') {
      throw new DomainException('VALIDATION_ERROR', 'Password reset token is invalid or expired.');
    }

    for (const sid of outcome.sessionIds) {
      await this.markSessionRevokedInRedis(sid);
    }

    return { reset: true };
  }

  async validateInvitation(rawToken: string): Promise<InvitationPreviewDto> {
    const tokenHash = this.tokenService.hashOpaqueToken(rawToken);
    const now = new Date();

    const row = await this.tenantDb.withSystemBypass(async (tx) => {
      const [found] = await tx
        .select({
          email: userInvitations.email,
          invitationType: userInvitations.invitationType,
          expiresAt: userInvitations.expiresAt,
          acceptedAt: userInvitations.acceptedAt,
          roleName: roles.name,
          tenantName: tenants.name,
        })
        .from(userInvitations)
        .innerJoin(roles, eq(roles.id, userInvitations.roleId))
        .leftJoin(tenants, eq(tenants.id, userInvitations.tenantId))
        .where(eq(userInvitations.tokenHash, tokenHash))
        .limit(1);
      return found ?? null;
    });

    if (!row || row.acceptedAt !== null || row.expiresAt <= now) {
      throw new DomainException('VALIDATION_ERROR', 'Invitation link is invalid or has expired.');
    }

    return {
      valid: true,
      email: row.email,
      invitationType: row.invitationType as 'STAFF' | 'CLIENT_MEMBER',
      roleName: row.roleName,
      tenantName: row.tenantName,
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  async acceptInvitation(
    dto: AcceptInvitationDto,
    ipAddress: string | null,
  ): Promise<{ user: AuthUserDto }> {
    const tokenHash = this.tokenService.hashOpaqueToken(dto.token);
    const passwordHash = await this.passwordService.hash(dto.password);
    const now = new Date();

    const result = await this.tenantDb.withSystemBypass(async (tx) => {
      const [invite] = await tx
        .select()
        .from(userInvitations)
        .where(eq(userInvitations.tokenHash, tokenHash))
        .limit(1);

      if (!invite || invite.expiresAt <= now) {
        return { kind: 'INVALID' as const };
      }
      if (invite.acceptedAt !== null) {
        return { kind: 'ALREADY_ACCEPTED' as const };
      }

      const emailLower = invite.email.trim().toLowerCase();
      const [existingUser] = await tx
        .select()
        .from(users)
        .where(sql`LOWER(${users.email}) = ${emailLower}`)
        .limit(1);

      const isPlatformStaff = invite.invitationType === 'STAFF';
      let userRow = existingUser;

      if (!userRow) {
        const [created] = await tx
          .insert(users)
          .values({
            email: emailLower,
            fullName: dto.fullName.trim(),
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: now,
            isPlatformStaff,
          })
          .returning();
        userRow = created;
      } else {
        const [updated] = await tx
          .update(users)
          .set({
            fullName: dto.fullName.trim(),
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: userRow.emailVerifiedAt ?? now,
            isPlatformStaff: userRow.isPlatformStaff || isPlatformStaff,
            updatedAt: now,
          })
          .where(eq(users.id, userRow.id))
          .returning();
        userRow = updated;
      }

      if (!userRow) {
        throw new Error('Failed to activate invited user');
      }

      const existingRole = await tx
        .select({ id: userRoles.id })
        .from(userRoles)
        .where(
          sql`${userRoles.userId} = ${userRow.id} AND ${userRoles.roleId} = ${invite.roleId} AND COALESCE(${userRoles.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid) = ${invite.tenantId ?? '00000000-0000-0000-0000-000000000000'}::uuid`,
        )
        .limit(1);

      if (existingRole.length === 0) {
        await tx.insert(userRoles).values({
          userId: userRow.id,
          roleId: invite.roleId,
          tenantId: invite.tenantId,
          assignedBy: invite.invitedBy,
        });
      }

      if (invite.invitationType === 'CLIENT_MEMBER' && invite.tenantId) {
        const existingPrimary = await tx
          .select({ id: tenantMembers.id })
          .from(tenantMembers)
          .where(and(eq(tenantMembers.tenantId, invite.tenantId), eq(tenantMembers.isPrimaryOwner, true)))
          .limit(1);

        await tx
          .insert(tenantMembers)
          .values({
            tenantId: invite.tenantId,
            userId: userRow.id,
            status: 'ACTIVE',
            isPrimaryOwner: existingPrimary.length === 0,
            joinedAt: now,
          })
          .onConflictDoUpdate({
            target: [tenantMembers.tenantId, tenantMembers.userId],
            set: {
              status: 'ACTIVE',
              updatedAt: now,
            },
          });
      }

      await tx
        .update(userInvitations)
        .set({ acceptedAt: now })
        .where(eq(userInvitations.id, invite.id));

      await this.auditService.record(tx, {
        tenantId: invite.tenantId,
        actorUserId: userRow.id,
        actorType: 'USER',
        action: 'auth.invite_accepted',
        entityType: 'user_invitation',
        entityId: invite.id,
        afterData: { email: emailLower, invitationType: invite.invitationType },
        ipAddress,
      });

      return { kind: 'OK' as const, userRow };
    });

    if (result.kind === 'INVALID') {
      throw new DomainException('VALIDATION_ERROR', 'Invitation token is invalid or expired.');
    }
    if (result.kind === 'ALREADY_ACCEPTED') {
      throw new DomainException('DUPLICATE_RESOURCE', 'Invitation has already been accepted.');
    }

    return {
      user: {
        id: result.userRow.id,
        email: result.userRow.email,
        fullName: result.userRow.fullName,
        phone: result.userRow.phone,
        status: result.userRow.status,
        isPlatformStaff: result.userRow.isPlatformStaff,
        mfaEnabled: false,
        mfaVerified: true,
        lastLoginAt: null,
      },
    };
  }

  async issueWsTicket(principal: AuthenticatedPrincipal): Promise<{ ticket: string }> {
    const ticket = await this.tokenService.issueWsTicket({
      sub: principal.userId,
      sid: principal.sessionId,
      tenantId: principal.activeTenantId,
    });
    return { ticket };
  }

  /** Helper for internal modules/tests creating invitations cleanly */
  async createInvitationRecord(params: {
    tenantId: string | null;
    email: string;
    roleId: string;
    invitationType: 'STAFF' | 'CLIENT_MEMBER';
    invitedBy: string;
  }): Promise<{ id: string; rawToken: string }> {
    const rawToken = this.tokenService.generateOpaqueToken();
    const tokenHash = this.tokenService.hashOpaqueToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 3600 * 1000);

    const id = await this.tenantDb.withSystemBypass(async (tx) => {
      const [created] = await tx
        .insert(userInvitations)
        .values({
          tenantId: params.tenantId,
          email: params.email.trim().toLowerCase(),
          roleId: params.roleId,
          invitationType: params.invitationType,
          tokenHash,
          invitedBy: params.invitedBy,
          expiresAt,
        })
        .returning({ id: userInvitations.id });

      if (!created) {
        throw new Error('Failed to create invitation');
      }
      return created.id;
    });

    return { id, rawToken };
  }

  async markSessionRevokedInRedis(sessionId: string): Promise<void> {
    if (await this.redisService.ensureConnected()) {
      await this.redisService.client.set(
        `${REDIS_REVOKED_SESSION_PREFIX}${sessionId}`,
        '1',
        'EX',
        ACCESS_TOKEN_TTL_SECONDS,
      );
    }
  }
}
