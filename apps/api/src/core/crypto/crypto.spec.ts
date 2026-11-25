import { describe, expect, it } from 'vitest';
import { ApiEnvService } from '../config/core-config.module.js';
import { AesGcmService } from './aes-gcm.service.js';
import { BlindIndexService } from './blind-index.service.js';

function createEnvService(): ApiEnvService {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    return new ApiEnvService();
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }
}

describe('Phase 02 Crypto Services (TEST-103)', () => {
  it('encrypts and decrypts Unicode/Bengali PII with versioned AES-256-GCM envelopes', () => {
    const envService = createEnvService();
    const aes = new AesGcmService(envService);

    const sample = 'রাকিব আহমেদ — +8801711223344';
    const env1 = aes.encrypt(sample, 'pii');
    const env2 = aes.encrypt(sample, 'pii');

    expect(env1.startsWith('v1:')).toBe(true);
    expect(env1).not.toBe(env2); // fresh random IV every encryption
    expect(aes.decrypt(env1, 'pii')).toBe(sample);
    expect(aes.decrypt(env2, 'pii')).toBe(sample);

    // Cross-purpose decryption (credentials key vs pii key) must fail authentication
    expect(() => aes.decrypt(env1, 'credentials')).toThrow();
  });

  it('rejects tampered ciphertext or auth tags', () => {
    const envService = createEnvService();
    const aes = new AesGcmService(envService);

    const envelope = aes.encrypt('secret-page-token', 'credentials');
    const [ver, iv, tag, data] = envelope.split(':');
    const flippedData = `${data?.slice(0, -2) ?? ''}AA`;
    const tampered = `${ver}:${iv}:${tag}:${flippedData}`;

    expect(() => aes.decrypt(tampered, 'credentials')).toThrow();
  });

  it('produces tenant-isolated blind indexes for identical normalized phone numbers', () => {
    const envService = createEnvService();
    const blindIndex = new BlindIndexService(envService);

    const tenantA = '11111111-1111-4111-8111-111111111111';
    const tenantB = '22222222-2222-4222-8222-222222222222';
    const phone = '+8801711223344';

    const hashA1 = blindIndex.computeTenantScopedHash(tenantA, phone);
    const hashA2 = blindIndex.computeTenantScopedHash(tenantA, phone);
    const hashB = blindIndex.computeTenantScopedHash(tenantB, phone);

    expect(hashA1).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA1).toBe(hashA2);
    expect(hashA1).not.toBe(hashB);
  });
});
