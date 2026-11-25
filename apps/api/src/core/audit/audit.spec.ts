import { describe, expect, it } from 'vitest';
import { AuditService } from './audit.module.js';

describe('Phase 02 AuditService Sanitization (TEST-104)', () => {
  const audit = new AuditService();

  it('recursively redacts secrets, tokens, passwords, and encrypted blobs while preserving business fields', () => {
    const sanitized = audit.sanitize({
      orderNumber: 'OPX-2026-000123',
      customerName: 'আরিফ হোসেন',
      passwordHash: '$argon2id$secret',
      accessToken: 'eyJhbGciOiJIUzI1NiJ9.payload',
      meta: {
        appSecret: 'fb-secret-xyz',
        encryptedPageToken: 'v1:abc:def:ghi',
        channelStatus: 'ACTIVE',
      },
      headers: [
        { authorization: 'Bearer abc', cookie: 'sid=123', requestId: 'req-1' },
        { apiKey: 'key-123', backupCodes: ['1111', '2222'] },
      ],
    });

    expect(sanitized).toEqual({
      orderNumber: 'OPX-2026-000123',
      customerName: 'আরিফ হোসেন',
      passwordHash: '[REDACTED]',
      accessToken: '[REDACTED]',
      meta: {
        appSecret: '[REDACTED]',
        encryptedPageToken: '[REDACTED]',
        channelStatus: 'ACTIVE',
      },
      headers: [
        { authorization: '[REDACTED]', cookie: '[REDACTED]', requestId: 'req-1' },
        { apiKey: '[REDACTED]', backupCodes: '[REDACTED]' },
      ],
    });
  });

  it('handles null, undefined, and deep nesting cleanly without stack overflow', () => {
    expect(audit.sanitize(undefined)).toBeNull();
    expect(audit.sanitize(null)).toBeNull();

    let nested: Record<string, unknown> = { password: 'hidden' };
    for (let i = 0; i < 12; i += 1) {
      nested = { child: nested };
    }
    expect(() => audit.sanitize(nested)).not.toThrow();
  });
});
