import { describe, expect, it } from 'vitest';
import { BdPhoneSchema, maskBdPhone, normalizeBdPhone } from './phone.js';
import { formatBdtMinor, parseBdtStringToMinor } from './money.js';
import { ErrorEnvelopeSchema, OffsetPaginationQuerySchema } from './envelopes.js';

describe('@operix/contracts phone & money', () => {
  it('[TEST-001] normalizes valid Bangladesh mobile numbers to +8801XXXXXXXXX', () => {
    expect(normalizeBdPhone('01712345678')).toBe('+8801712345678');
    expect(normalizeBdPhone('8801812-345678')).toBe('+8801812345678');
    expect(normalizeBdPhone('+880 1912 345678')).toBe('+8801912345678');
    expect(() => normalizeBdPhone('01112345678')).toThrow();
    expect(BdPhoneSchema.safeParse('01612345678').success).toBe(true);
    expect(BdPhoneSchema.safeParse('12345').success).toBe(false);
  });

  it('masks Bangladesh phone numbers safely', () => {
    expect(maskBdPhone('01712345678')).toBe('+88017****5678');
    expect(maskBdPhone('invalid')).toBe('****');
  });

  it('[TEST-043] parses BDT decimal strings cleanly into integer poysha minor units', () => {
    expect(parseBdtStringToMinor('70')).toBe(7000);
    expect(parseBdtStringToMinor('149.99')).toBe(14999);
    expect(parseBdtStringToMinor('1,250.5')).toBe(125050);
    expect(() => parseBdtStringToMinor('-5')).toThrow();
    expect(() => parseBdtStringToMinor('10.999')).toThrow();
    expect(formatBdtMinor(7000, 'en')).toContain('70.00');
    expect(formatBdtMinor(7000, 'bn')).toContain('৳');
  });

  it('validates API error envelope and pagination bounds', () => {
    const validErr = ErrorEnvelopeSchema.safeParse({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid input',
        requestId: 'req-123',
      },
    });
    expect(validErr.success).toBe(true);
    expect(OffsetPaginationQuerySchema.parse({}).limit).toBe(25);
    expect(OffsetPaginationQuerySchema.safeParse({ limit: 500 }).success).toBe(false);
  });
});
