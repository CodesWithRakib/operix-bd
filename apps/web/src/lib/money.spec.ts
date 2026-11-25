import { describe, expect, it } from 'vitest';
import { formatMoney, tryParseBdtToMinor } from './money';

describe('BDT currency utilities', () => {
  it('parses decimal and integer BDT amounts into minor paisa safely', () => {
    expect(tryParseBdtToMinor('5000')).toBe(500000);
    expect(tryParseBdtToMinor('1499.50')).toBe(149950);
    expect(tryParseBdtToMinor('invalid')).toBeNull();
  });

  it('formats minor paisa consistently across English and Bangla locales', () => {
    expect(formatMoney(500000, 'en')).toContain('5,000');
    expect(formatMoney(500000, 'bn')).toContain('৳');
  });
});
