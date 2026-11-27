import { describe, expect, it, vi } from 'vitest';
import { DEV_MFA_BYPASS_OTP } from '@operix/config';
import { AuthService } from './auth.service.js';

function makeAuthServiceHarness(nodeEnv: 'development' | 'test' | 'staging' | 'production') {
  const verifyTotpCode = vi.fn().mockReturnValue(false);
  const consumeBackupCode = vi.fn().mockReturnValue({ matched: false, remainingHashes: [] });
  const auditRecord = vi.fn().mockResolvedValue(undefined);
  const insertValues = vi.fn().mockResolvedValue(undefined);
  const updateSetWhere = vi.fn().mockResolvedValue(undefined);

  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'mfa-row-1',
              userId: 'user-1',
              secretEncrypted: 'enc',
              backupCodesHashes: [],
              isEnabled: true,
              revokedAt: null,
              expiresAt: new Date(Date.now() + 60_000),
              status: 'ACTIVE',
              email: 'owner@local.operixbd.com',
              fullName: 'Owner',
              phone: null,
              isPlatformStaff: true,
              tokenVersion: 1,
            },
          ],
        }),
      }),
    }),
    update: () => ({ set: () => ({ where: updateSetWhere }) }),
    insert: () => ({ values: insertValues }),
  };

  const service = new AuthService(
    { withSystemBypass: async <T>(fn: (t: unknown) => Promise<T>) => fn(tx) } as never,
    { hash: vi.fn().mockResolvedValue('hash') } as never,
    {
      verifyMfaChallengeToken: vi.fn().mockResolvedValue({ sub: 'user-1', sid: 'sess-1' }),
      generateOpaqueToken: vi.fn().mockReturnValue('opaque-token'),
      hashOpaqueToken: vi.fn().mockReturnValue('hashed-token'),
      signAccessToken: vi.fn().mockResolvedValue('jwt-access'),
    } as never,
    { verifyTotpCode, consumeBackupCode } as never,
    { record: auditRecord } as never,
    {} as never,
    {} as never,
    { env: { NODE_ENV: nodeEnv } } as never,
    {} as never,
    { consume: vi.fn().mockResolvedValue(undefined) } as never,
  );

  return { service, verifyTotpCode, consumeBackupCode, auditRecord };
}

describe('MFA dev bypass OTP behavior across environments', () => {
  it('accepts DEV_MFA_BYPASS_OTP in development alongside real TOTP checks', async () => {
    const { service, auditRecord } = makeAuthServiceHarness('development');
    const result = await service.verifyMfaChallenge({
      mfaToken: 'challenge-jwt',
      code: DEV_MFA_BYPASS_OTP,
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(result.payload.user.mfaVerified).toBe(true);
    expect(result.cookies.accessToken).toBe('jwt-access');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'auth.mfa_verified',
        afterData: { method: 'DEV_BYPASS_OTP' },
      }),
    );
  });

  it.each(['test', 'staging', 'production'] as const)(
    'rejects DEV_MFA_BYPASS_OTP when NODE_ENV=%s',
    async (envName) => {
      const { service } = makeAuthServiceHarness(envName);
      await expect(
        service.verifyMfaChallenge({
          mfaToken: 'challenge-jwt',
          code: DEV_MFA_BYPASS_OTP,
          ipAddress: '127.0.0.1',
          userAgent: 'vitest',
        }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    },
  );

  it('allows DEV_MFA_BYPASS_OTP on enableMfa only in development', async () => {
    const devHarness = makeAuthServiceHarness('development');
    const devRes = await devHarness.service.enableMfa(
      {
        userId: 'user-1',
        email: 'owner@local.operixbd.com',
        sessionId: 'sess-1',
        tokenVersion: 1,
        isPlatformStaff: true,
      } as never,
      DEV_MFA_BYPASS_OTP,
      '127.0.0.1',
    );
    expect(devRes.mfaEnabled).toBe(true);

    const prodHarness = makeAuthServiceHarness('production');
    await expect(
      prodHarness.service.enableMfa(
        {
          userId: 'user-1',
          email: 'owner@local.operixbd.com',
          sessionId: 'sess-1',
          tokenVersion: 1,
          isPlatformStaff: true,
        } as never,
        DEV_MFA_BYPASS_OTP,
        '127.0.0.1',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
