import type { PermissionKey, RoleCategory, RoleCode, ScopeType, TenantStatus } from '@operix/contracts';

export interface ResolvedRoleBinding {
  roleId: string;
  roleCode: RoleCode;
  roleName: string;
  roleCategory: RoleCategory;
  tenantId: string | null;
}

export interface TenantContextData {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: TenantStatus;
  accessSource: 'CLIENT_MEMBER' | 'STAFF_ASSIGNMENT' | 'PLATFORM_GLOBAL_ADMIN';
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
  isApiKey?: boolean;
  apiKeyId?: string | null;
  apiKeyTenantId?: string | null;
  roles: ResolvedRoleBinding[];
  /**
   * Effective permission scopes keyed by PermissionKey:
   * 'global' grants are platform-wide; 'tenant' maps tenantId -> PermissionKey -> ScopeType
   */
  globalPermissions: Map<PermissionKey, ScopeType>;
  tenantPermissions: Map<string, Map<PermissionKey, ScopeType>>;
  effectivePermissions: Map<PermissionKey, ScopeType>;
  resolvedTenantContexts?: Map<string, TenantContextData>;
}

export interface AuthenticatedRequest {
  user?: AuthenticatedPrincipal;
  tenantContext?: TenantContextData;
  cookies?: Record<string, string | undefined>;
  params?: Record<string, string | undefined>;
  headers: Record<string, string | string[] | undefined>;
  method: string;
  ip?: string;
  header(name: string): string | undefined;
}
