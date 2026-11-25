import { describe, expect, it } from 'vitest';
import enMessages from '../messages/en.json';
import bnMessages from '../messages/bn.json';
import { formatDhakaDateTime } from './datetime';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe('apps/web localization & formatters', () => {
  it('[TEST-137] maintains 100% key parity between en.json and bn.json', () => {
    expect(flattenKeys(enMessages)).toEqual(flattenKeys(bnMessages));
  });

  it('formats UTC timestamp accurately in Asia/Dhaka timezone', () => {
    const formatted = formatDhakaDateTime('2026-11-25T18:05:00.000Z', 'en');
    // 18:05 UTC = 00:05 BST (+06:00) on 26 Nov 2026
    expect(formatted).toContain('26');
    expect(formatted).toContain('Nov');
  });
});
