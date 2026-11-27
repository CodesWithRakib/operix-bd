import { describe, expect, it } from 'vitest';
import {
  CreateApiKeySchema,
  CreateConsentSchema,
  CreateDataRequestSchema,
  scrubSensitivePiiAndSecrets,
} from './security.js';

describe('Phase 20 Security & Privacy Contracts', () => {
  it('validates consent, data request (EXPORT vs DELETION), and scoped API key payloads', () => {
    expect(
      CreateConsentSchema.safeParse({
        subjectType: 'CUSTOMER',
        subjectId: '11111111-1111-4111-8111-111111111111',
        consentType: 'SMS_OPT_IN',
        granted: true,
        evidenceRef: 'checkout-opt-in',
      }).success,
    ).toBe(true);

    expect(
      CreateDataRequestSchema.safeParse({
        requestType: 'DELETION',
        reason: 'Customer requested erasure',
      }).success,
    ).toBe(false);

    expect(
      CreateDataRequestSchema.safeParse({
        requestType: 'EXPORT',
        reason: 'Quarterly tenant compliance export',
      }).success,
    ).toBe(true);

    expect(
      CreateApiKeySchema.safeParse({
        name: 'ERP Sync Key',
        permissions: ['orders.read', 'courier.shipments.read'],
      }).success,
    ).toBe(true);
  });

  it('scrubs secrets, JWTs, opx_live keys, and Bangladesh phone numbers cleanly [TEST-129]', () => {
    const scrubbed = scrubSensitivePiiAndSecrets({
      password: 'SuperSecretPassword#123',
      token: 'abc-123',
      nested: {
        apiKey: 'opx_live_secret1234567890',
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghi.jklmnop',
        message: 'Failed lookup for customer +8801711223344 with opx_live_abcdef123456',
      },
    });

    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain('SuperSecretPassword#123');
    expect(serialized).not.toContain('01711223344');
    expect(serialized).not.toContain('opx_live_');
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(scrubbed.nested.message).toContain('[PHONE_REDACTED]');
    expect(scrubbed.nested.message).toContain('[API_KEY_REDACTED]');
  });
});
