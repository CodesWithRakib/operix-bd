import { describe, expect, it } from 'vitest';
import type { AuthMeDto, LoginResponseDto } from '@operix/contracts';
import { parseRtkError, resolvePostLoginRoute, sanitizeRedirectPath } from './auth-routing';

describe('Phase 03 Frontend Auth Routing & Error Utilities', () => {
  it('sanitizes relative redirect targets and blocks protocol-relative open redirects', () => {
    expect(sanitizeRedirectPath('/app/settings/security')).toBe('/app/settings/security');
    expect(sanitizeRedirectPath('//evil.example/phish')).toBeNull();
    expect(sanitizeRedirectPath('https://evil.example/phish')).toBeNull();
    expect(sanitizeRedirectPath(null)).toBeNull();
  });

  it('routes users cleanly based on MFA requirement and primary role', () => {
    const baseUser: AuthMeDto['user'] = {
      id: 'u1',
      email: 'owner@operixbd.com',
      fullName: 'Owner',
      phone: null,
      status: 'ACTIVE',
      isPlatformStaff: true,
      mfaEnabled: false,
      mfaVerified: false,
      lastLoginAt: null,
    };

    const enrollLogin: LoginResponseDto = {
      user: baseUser,
      mfaRequired: true,
      mfaEnrollmentRequired: true,
    };
    expect(resolvePostLoginRoute({ login: enrollLogin })).toBe('/app/settings/security?enrollMfa=1');

    const ownerMe: AuthMeDto = {
      user: { ...baseUser, mfaEnabled: true, mfaVerified: true },
      roles: [{ roleId: 'r1', roleCode: 'PLATFORM_OWNER', roleName: 'Owner', roleCategory: 'PLATFORM', tenantId: null }],
      tenants: [],
      permissions: [],
      mfaEnrollmentRequired: false,
    };
    expect(resolvePostLoginRoute({ me: ownerMe })).toBe('/platform/overview');

    const clientMe: AuthMeDto = {
      user: { ...baseUser, isPlatformStaff: false, mfaVerified: true },
      roles: [{ roleId: 'r2', roleCode: 'CLIENT_OWNER', roleName: 'Client Owner', roleCategory: 'CLIENT', tenantId: 't1' }],
      tenants: [{ id: 't1', name: 'Dhaka Style Hub', slug: 'dhaka-style-hub', status: 'ACTIVE' }],
      permissions: [],
      mfaEnrollmentRequired: false,
    };
    expect(resolvePostLoginRoute({ me: clientMe })).toBe('/portal/dashboard');
  });

  it('extracts structured API error metadata cleanly', () => {
    const parsed = parseRtkError({
      status: 429,
      data: {
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many attempts',
          details: { retryAfterSeconds: 45 },
          requestId: 'req-999',
        },
      },
    });
    expect(parsed).toEqual({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many attempts',
      requestId: 'req-999',
      retryAfterSeconds: 45,
      fieldErrors: {},
    });
  });
});
