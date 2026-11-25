import { describe, expect, it } from 'vitest';
import {
  CreateCustomerSchema,
  MergeCustomerSchema,
  maskBdPhone,
  maskEmail,
  normalizeBdPhone,
} from './index.js';

describe('Phase 05 Customer CRM Contracts & PII Masking', () => {
  it('normalizes and masks Bangladesh mobile numbers deterministically', () => {
    const normalized = normalizeBdPhone('01712-345678');
    expect(normalized).toBe('+8801712345678');
    expect(maskBdPhone(normalized)).toBe('+88017****5678');
  });

  it('masks email local-part while preserving domain context', () => {
    expect(maskEmail('fatema.akter@example.com')).toBe('f***@example.com');
    expect(maskEmail('invalid')).toBe('***');
  });

  it('validates CreateCustomerSchema with normalized phone and optional identity', () => {
    const parsed = CreateCustomerSchema.parse({
      displayName: 'Farhana Yasmin',
      phone: '01819001122',
      email: 'farhana@example.com',
      district: 'Dhaka',
      area: 'Dhanmondi',
      addressLine: 'House 12, Road 9A',
      identity: {
        channel: 'MESSENGER',
        externalUserId: 'psid_99887766',
        displayName: 'Farhana FB',
      },
    });

    expect(parsed.phone).toBe('+8801819001122');
    expect(parsed.identity?.channel).toBe('MESSENGER');
  });

  it('requires valid UUID for MergeCustomerSchema', () => {
    expect(() => MergeCustomerSchema.parse({ sourceCustomerId: 'not-a-uuid' })).toThrow();
    expect(
      MergeCustomerSchema.parse({
        sourceCustomerId: '11111111-1111-4111-8111-111111111111',
      }).sourceCustomerId,
    ).toBe('11111111-1111-4111-8111-111111111111');
  });
});
