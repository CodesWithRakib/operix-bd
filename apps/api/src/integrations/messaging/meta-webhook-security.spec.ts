import { describe, expect, it } from 'vitest';
import { computeMetaSignature256, verifyMetaSignature256 } from './meta-webhook-security.js';

describe('Phase 07 Meta Webhook HMAC Security (TEST-014)', () => {
  const secret = 'test_meta_app_secret_0123456789abcdef';

  it('passes timing-safe HMAC-SHA256 verification on exact raw bytes', () => {
    const raw = Buffer.from('{"object":"page","entry":[{"id":"p1","url":"https://a.com/x"}]}', 'utf8');
    const sig = computeMetaSignature256(raw, secret);
    expect(verifyMetaSignature256(raw, sig, secret)).toBe(true);
  });

  it('rejects if 1 byte changes or JSON Unicode escaping differs (/ vs \\u002F)', () => {
    const rawOriginal = Buffer.from(
      '{"object":"page","entry":[{"id":"p1","url":"https://a.com/x"}]}',
      'utf8',
    );
    const sig = computeMetaSignature256(rawOriginal, secret);

    const escaped = Buffer.from(
      '{"object":"page","entry":[{"id":"p1","url":"https:\\/\\/a.com\\/x"}]}',
      'utf8',
    );
    expect(verifyMetaSignature256(escaped, sig, secret)).toBe(false);

    const mutated = Buffer.from(rawOriginal);
    mutated[mutated.length - 3] = 121; // x -> y
    expect(verifyMetaSignature256(mutated, sig, secret)).toBe(false);

    expect(verifyMetaSignature256(rawOriginal, undefined, secret)).toBe(false);
    expect(verifyMetaSignature256(rawOriginal, 'sha256=short', secret)).toBe(false);
  });
});
