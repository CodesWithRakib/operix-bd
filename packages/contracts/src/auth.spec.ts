import { describe, expect, it } from 'vitest';
import {
  AcceptInvitationSchema,
  LoginSchema,
  PERMISSION_KEYS,
  ResetPasswordSchema,
  UpdateAdminUserSchema,
} from './auth.js';

describe('@operix/contracts auth schemas', () => {
  it('defines all 105 canonical permission keys', () => {
    expect(PERMISSION_KEYS).toHaveLength(105);
    expect(new Set(PERMISSION_KEYS).size).toBe(105);
  });

  it('enforces minimum 12-character passwords on reset and invitation acceptance', () => {
    expect(
      ResetPasswordSchema.safeParse({
        token: 'a'.repeat(32),
        newPassword: 'short',
      }).success,
    ).toBe(false);

    expect(
      AcceptInvitationSchema.safeParse({
        token: 'b'.repeat(32),
        fullName: 'Farhana Rahman',
        password: 'StrongPassword#2026',
      }).success,
    ).toBe(true);
  });

  it('rejects empty login password or empty admin user update payload', () => {
    expect(LoginSchema.safeParse({ email: 'user@operixbd.com', password: '' }).success).toBe(false);
    expect(UpdateAdminUserSchema.safeParse({}).success).toBe(false);
    expect(UpdateAdminUserSchema.safeParse({ resetMfa: true }).success).toBe(true);
  });
});
