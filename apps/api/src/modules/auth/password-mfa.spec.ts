import * as OTPAuth from 'otpauth';
import { describe, expect, it } from 'vitest';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import { AesGcmService } from '../../core/crypto/aes-gcm.service.js';
import { RedisService } from '../../core/redis/redis.module.js';
import { MfaService } from './mfa.service.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';

function createEnvService(): ApiEnvService {
  Reflect.set(process.env, 'NODE_ENV', 'test');
  return new ApiEnvService();
}

describe('Phase 03 Auth Cryptographic Primitives', () => {
  it('hashes and verifies passwords with Argon2id (64 MiB)', async () => {
    const svc = new PasswordService();
    const hashed = await svc.hash('OperixOwner#2026');
    expect(hashed.startsWith('$argon2id$')).toBe(true);
    expect(hashed).toContain('m=65536');
    expect(await svc.verify(hashed, 'OperixOwner#2026')).toBe(true);
    expect(await svc.verify(hashed, 'wrong-password')).toBe(false);
  });

  it('generates encrypted TOTP enrollment secrets, validates 6-digit codes, and consumes single-use backup codes', async () => {
    const env = createEnvService();
    const aes = new AesGcmService(env);
    const mfa = new MfaService(aes);

    const enrollment = await mfa.generateEnrollment('owner@local.operixbd.com');
    expect(enrollment.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(enrollment.backupCodesPlaintext).toHaveLength(8);
    expect(enrollment.backupCodesHashes).toHaveLength(8);

    const liveCode = new OTPAuth.TOTP({
      issuer: 'Operix BD',
      label: 'owner@local.operixbd.com',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(enrollment.manualKey),
    }).generate();

    expect(mfa.verifyTotpCode(enrollment.secretEncrypted, 'owner@local.operixbd.com', liveCode)).toBe(true);
    expect(mfa.verifyTotpCode(enrollment.secretEncrypted, 'owner@local.operixbd.com', '000000')).toBe(false);

    const backupCode = enrollment.backupCodesPlaintext[0]!;
    const firstConsume = mfa.consumeBackupCode(enrollment.backupCodesHashes, backupCode);
    expect(firstConsume.matched).toBe(true);
    expect(firstConsume.remainingHashes).toHaveLength(7);

    const replayConsume = mfa.consumeBackupCode(firstConsume.remainingHashes, backupCode);
    expect(replayConsume.matched).toBe(false);
  });

  it('signs and verifies access JWTs and MFA challenge tokens cleanly', async () => {
    const env = createEnvService();
    const redis = new RedisService(env);
    const tokens = new TokenService(env, redis);

    const access = await tokens.signAccessToken({
      sub: '11111111-1111-4111-8111-111111111111',
      sid: '22222222-2222-4222-8222-222222222222',
      tv: 3,
      mfa: true,
      isStaff: true,
    });
    const verified = await tokens.verifyAccessToken(access);
    expect(verified).toMatchObject({
      sub: '11111111-1111-4111-8111-111111111111',
      sid: '22222222-2222-4222-8222-222222222222',
      tv: 3,
      mfa: true,
      isStaff: true,
      type: 'access',
    });

    const mfaTok = await tokens.signMfaChallengeToken({
      sub: '11111111-1111-4111-8111-111111111111',
      sid: '22222222-2222-4222-8222-222222222222',
    });
    // MFA challenge token must NOT verify as an access token
    expect(await tokens.verifyAccessToken(mfaTok)).toBeNull();
    expect(await tokens.verifyMfaChallengeToken(mfaTok)).toMatchObject({
      sub: '11111111-1111-4111-8111-111111111111',
      type: 'mfa_challenge',
    });

    await redis.onModuleDestroy();
  });
});
