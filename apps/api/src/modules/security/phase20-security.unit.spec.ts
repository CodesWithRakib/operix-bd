import { describe, expect, it } from 'vitest';
import { AuditService } from '../../core/audit/audit.module.js';
import { scrubPinoPayload, scrubSentryEvent } from '../../core/observability/correlation.js';

describe('Phase 20 Security & Log Redaction Unit Tests (TEST-104, TEST-129)', () => {
  it('AuditService.sanitize and Pino/Sentry scrubbers strip secrets, tokens, keys, and BD phone numbers', () => {
    const audit = new AuditService();
    const raw = {
      password: 'MySecretPassword#2026',
      refreshToken: 'rt_123456',
      apiKey: 'opx_live_supersecret123456',
      note: 'Caller +8801711223344 sent Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqrstuv and opx_live_inlineSecret1234',
      nested: {
        secret: 'hidden',
        customerPhone: '01812345678',
      },
    };

    const audited = audit.sanitize(raw) as Record<string, unknown>;
    const pino = scrubPinoPayload(raw);
    const sentry = scrubSentryEvent({
      message: 'Failed with +8801911223344 and opx_live_errorKey12345678',
      extra: raw,
    });

    for (const serialized of [
      JSON.stringify(audited),
      JSON.stringify(pino),
      JSON.stringify(sentry),
    ]) {
      expect(serialized).not.toContain('MySecretPassword#2026');
      expect(serialized).not.toContain('opx_live_');
      expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(serialized).not.toContain('01711223344');
      expect(serialized).not.toContain('01812345678');
      expect(serialized).not.toContain('01911223344');
      expect(serialized).toContain('[REDACTED]');
      expect(serialized).toContain('[PHONE_REDACTED]');
    }
  });
});
