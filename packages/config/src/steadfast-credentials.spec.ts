import { describe, expect, it } from 'vitest';
import { resolveSteadfastCredentials } from './steadfast-credentials.js';

const env = {
  STEADFAST_BASE_URL: 'https://platform.test/api/v1/',
  STEADFAST_API_KEY: 'platform-key',
  STEADFAST_SECRET_KEY: 'platform-secret',
};

describe('resolveSteadfastCredentials', () => {
  it('prefers a complete account key pair', () => {
    const result = resolveSteadfastCredentials({ apiKey: 'own-key', secretKey: 'own-secret' }, env);
    expect(result).toMatchObject({
      source: 'ACCOUNT',
      apiKey: 'own-key',
      secretKey: 'own-secret',
      baseUrl: 'https://portal.packzy.com/api/v1',
      webhookSecret: 'own-secret',
    });
  });

  it('falls back to platform keys when the account stores none', () => {
    expect(resolveSteadfastCredentials(null, env)).toMatchObject({
      source: 'PLATFORM',
      apiKey: 'platform-key',
      baseUrl: 'https://platform.test/api/v1',
      webhookSecret: 'platform-secret',
    });
  });

  it('never sends platform keys to an account-supplied base URL', () => {
    const result = resolveSteadfastCredentials({ baseUrl: 'https://attacker.test' }, env);
    expect(result?.baseUrl).toBe('https://platform.test/api/v1');
  });

  it('does not mix a partial account pair with platform keys', () => {
    expect(resolveSteadfastCredentials({ apiKey: 'own-key' }, env)).toBeNull();
  });

  it('returns null when nothing is configured', () => {
    expect(resolveSteadfastCredentials(null, {})).toBeNull();
    expect(resolveSteadfastCredentials(null)).toBeNull();
  });

  it('uses the dedicated platform webhook secret when set', () => {
    const result = resolveSteadfastCredentials(null, {
      ...env,
      STEADFAST_WEBHOOK_SECRET: 'hook-secret',
    });
    expect(result?.webhookSecret).toBe('hook-secret');
  });
});
