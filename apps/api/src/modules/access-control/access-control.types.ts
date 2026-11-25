import type { PermissionKey, RoleCategory, RoleCode, ScopeType } from '@operix/contracts';

export interface ResolvedRoleBinding {
  roleId: string;
  roleCode: RoleCode;
  roleName: string;
  roleCategory: RoleCategory;
  tenantId: string | null;
}

export interface AuthenticatedPrincipal {
  userId: string;
  email: string;
  fullName: string;
  phone: string | null;
  isPlatformStaff: boolean;
  sessionId: string;
  tokenVersion: number;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  mfaEnrollmentRequired: boolean;
  activeTenantId: string | null;
  authTransport: 'cookie' | 'bearer';
  roles: ResolvedRoleBinding[];
  /**
   * Effective permission scopes keyed by PermissionKey:
   * 'global' grants are platform-wide; 'tenant' maps tenantId -> PermissionKey -> ScopeType
   */
  globalPermissions: Map<PermissionKey, ScopeType>;
  tenantPermissions: Map<string, Map<PermissionKey, ScopeType>>;
  effectivePermissions: Map<PermissionKey, ScopeType>;
}

export interface AuthenticatedRequest {
  user?: AuthenticatedPrincipal;
  cookies?: Record<string, string | undefined>;
  headers: Record<string, string | string[] | undefined>;
  method: string;
  ip?: string;
  header(name: string): string | undefined;
}
