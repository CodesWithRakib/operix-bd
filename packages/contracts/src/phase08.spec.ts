import { describe, expect, it } from 'vitest';
import {
  generateWidgetPublicKey,
  isOriginAllowed,
  normalizeOriginHeader,
  validateAllowedWidgetOrigin,
} from './widget.js';

describe('Phase 08 Website Widget Security Contracts', () => {
  it('matches exact and wildcard origins strictly while rejecting bypasses', () => {
    const allowed = ['https://shop.example.com', 'https://*.mybrand.com.bd', 'http://localhost:5000'];

    expect(isOriginAllowed('https://shop.example.com', allowed)).toBe(true);
    expect(isOriginAllowed('https://SHOP.EXAMPLE.COM/', allowed)).toBe(true);
    expect(isOriginAllowed('https://store.mybrand.com.bd', allowed)).toBe(true);
    expect(isOriginAllowed('https://mybrand.com.bd', allowed)).toBe(true);
    expect(isOriginAllowed('http://localhost:5000', allowed)).toBe(true);

    expect(isOriginAllowed('https://evil.com', allowed)).toBe(false);
    expect(isOriginAllowed('https://evil-mybrand.com.bd', allowed)).toBe(false);
    expect(isOriginAllowed('http://shop.example.com', allowed)).toBe(false);
    expect(isOriginAllowed('http://localhost:9999', allowed)).toBe(false);
    expect(isOriginAllowed(undefined, allowed)).toBe(false);
    expect(isOriginAllowed('null', allowed)).toBe(false);
    expect(normalizeOriginHeader('javascript:alert(1)')).toBeNull();
  });

  it('validates HTTPS origins and generates unique public widget keys', () => {
    expect(validateAllowedWidgetOrigin('https://Shop.Dhaka.com/', false)).toBe('https://shop.dhaka.com');
    expect(validateAllowedWidgetOrigin('https://*.dhakastyle.bd', false)).toBe('https://*.dhakastyle.bd');
    expect(() => validateAllowedWidgetOrigin('http://insecure.com', false)).toThrow();
    expect(() => validateAllowedWidgetOrigin('https://shop.dhaka.com/chat', false)).toThrow();
    expect(validateAllowedWidgetOrigin('http://localhost:5000', true)).toBe('http://localhost:5000');

    const k1 = generateWidgetPublicKey();
    const k2 = generateWidgetPublicKey();
    expect(k1.startsWith('opx_wk_')).toBe(true);
    expect(k1).not.toBe(k2);
  });
});
