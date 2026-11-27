import { z } from 'zod';
import { CursorPaginationQuerySchema, OffsetPaginationQuerySchema } from './envelopes.js';
import {
  InvitationTypeSchema,
  RoleCategorySchema,
  RoleCodeSchema,
  ScopeTypeSchema,
  TenantStatusSchema,
  UserStatusSchema,
  type RoleCode,
  type ScopeType,
  type UserStatus,
} from './enums.js';

export const PERMISSION_KEYS = [
  'platform.dashboard.read',
  'platform.settings.manage',
  'platform.users.read',
  'platform.users.manage',
  'platform.tenants.read',
  'platform.tenants.manage',
  'platform.integrations.manage',
  'platform.jobs.read',
  'platform.jobs.retry',
  'platform.feature_flags.manage',
  'platform.backups.read',
  'crm.leads.read',
  'crm.leads.create',
  'crm.leads.update',
  'crm.leads.assign',
  'crm.leads.convert',
  'crm.leads.archive',
  'crm.proposals.manage',
  'clients.read',
  'clients.create',
  'clients.update',
  'clients.suspend',
  'clients.onboarding.manage',
  'subscriptions.plans.manage',
  'subscriptions.read',
  'subscriptions.manage',
  'subscriptions.suspend',
  'channels.read',
  'channels.manage',
  'customers.read',
  'customers.pii.unmasked',
  'customers.create',
  'customers.update',
  'customers.export',
  'inbox.conversations.read',
  'inbox.conversations.assign',
  'inbox.conversations.resolve',
  'inbox.messages.send',
  'inbox.internal_notes.read',
  'inbox.internal_notes.create',
  'inbox.saved_replies.manage',
  'orders.read',
  'orders.create',
  'orders.update',
  'orders.cancel.request',
  'orders.cancel.approve',
  'orders.export',
  'verification.tasks.read',
  'verification.attempts.create',
  'verification.tasks.assign',
  'courier.accounts.manage',
  'courier.shipments.read',
  'courier.shipments.book',
  'courier.shipments.cancel',
  'courier.settlements.reconcile',
  'returns.read',
  'returns.create',
  'returns.approve',
  'refunds.approve',
  'refunds.execute',
  'catalog.products.read',
  'catalog.products.cost_read',
  'catalog.products.manage',
  'catalog.inventory.adjust',
  'workforce.employees.read',
  'workforce.employees.manage',
  'workforce.shifts.manage',
  'tasks.read',
  'tasks.create',
  'tasks.assign',
  'tasks.complete',
  'qa.templates.manage',
  'qa.reviews.read',
  'qa.reviews.create',
  'sla.policies.manage',
  'portal.members.manage',
  'portal.approvals.decide',
  'reports.operations.read',
  'reports.finance.read',
  'reports.export',
  'billing.invoices.read',
  'billing.invoices.create',
  'billing.invoices.issue',
  'billing.payments.read',
  'billing.payments.reconcile',
  'finance.expenses.read',
  'finance.expenses.create',
  'finance.expenses.approve',
  'finance.payroll.manage',
  'marketing.campaigns.manage',
  'notifications.read',
  'notifications.templates.manage',
  'automation.workflows.read',
  'automation.workflows.manage',
  'automation.runs.retry',
  'knowledge.articles.read',
  'knowledge.articles.manage',
  'security.audit.read',
  'security.sessions.revoke',
  'security.data_requests.request',
  'security.data_requests.approve',
  'security.api_keys.manage',
  'support.tickets.read',
  'support.tickets.reply',
  'support.tickets.manage',
] as const;

export const PermissionKeySchema = z.enum(PERMISSION_KEYS);
export type PermissionKey = z.infer<typeof PermissionKeySchema>;

export const PasswordStrengthSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password cannot exceed 128 characters');

export const LoginSchema = z
  .object({
    email: z.string().trim().email('Valid email address required').max(255),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();
export type LoginDto = z.infer<typeof LoginSchema>;

export const MfaVerifySchema = z
  .object({
    mfaToken: z.string().min(16, 'MFA challenge token required'),
    code: z.string().trim().min(6, 'Enter 6-digit TOTP or recovery code').max(24),
  })
  .strict();
export type MfaVerifyDto = z.infer<typeof MfaVerifySchema>;

export const MfaEnableSchema = z
  .object({
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
  })
  .strict();
export type MfaEnableDto = z.infer<typeof MfaEnableSchema>;

export const ForgotPasswordSchema = z
  .object({
    email: z.string().trim().email('Valid email address required').max(255),
  })
  .strict();
export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z
  .object({
    token: z.string().trim().min(16, 'Valid reset token required').max(256),
    newPassword: PasswordStrengthSchema,
  })
  .strict();
export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>;

export const AcceptInvitationSchema = z
  .object({
    token: z.string().trim().min(16, 'Valid invitation token required').max(256),
    fullName: z.string().trim().min(2, 'Full name is required').max(180),
    password: PasswordStrengthSchema,
  })
  .strict();
export type AcceptInvitationDto = z.infer<typeof AcceptInvitationSchema>;

export const AuditLogQuerySchema = CursorPaginationQuerySchema.extend({
  tenantId: z.string().uuid().optional(),
  entityType: z.string().trim().max(80).optional(),
  entityId: z.string().uuid().optional(),
  action: z.string().trim().max(160).optional(),
  actorUserId: z.string().uuid().optional(),
});
export type AuditLogQueryDto = z.infer<typeof AuditLogQuerySchema>;

export const PermissionsCatalogQuerySchema = OffsetPaginationQuerySchema.extend({
  moduleCode: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type PermissionsCatalogQueryDto = z.infer<typeof PermissionsCatalogQuerySchema>;

export const RolePermissionEntryInputSchema = z
  .object({
    permId: z.string().trim().min(1).max(32),
    scope: ScopeTypeSchema,
  })
  .strict();
export type RolePermissionEntryInputDto = z.infer<typeof RolePermissionEntryInputSchema>;

export const UpdateRolePermissionsSchema = z
  .object({
    permissions: z.array(RolePermissionEntryInputSchema).max(200),
  })
  .strict();
export type UpdateRolePermissionsDto = z.infer<typeof UpdateRolePermissionsSchema>;

export const AdminUsersQuerySchema = OffsetPaginationQuerySchema.extend({
  status: UserStatusSchema.optional(),
  roleCode: RoleCodeSchema.optional(),
});
export type AdminUsersQueryDto = z.infer<typeof AdminUsersQuerySchema>;

export const AdminRoleAssignmentInputSchema = z
  .object({
    roleId: z.string().uuid(),
    tenantId: z.string().uuid().nullable().optional(),
    scopeOverride: ScopeTypeSchema.nullable().optional(),
  })
  .strict();
export type AdminRoleAssignmentInputDto = z.infer<typeof AdminRoleAssignmentInputSchema>;

export const UpdateAdminUserSchema = z
  .object({
    status: UserStatusSchema.optional(),
    resetMfa: z.boolean().optional(),
    roleAssignments: z.array(AdminRoleAssignmentInputSchema).optional(),
  })
  .strict()
  .refine(
    (v) => v.status !== undefined || v.resetMfa !== undefined || v.roleAssignments !== undefined,
    { message: 'Provide at least one field to update (status, resetMfa, roleAssignments)' },
  );
export type UpdateAdminUserDto = z.infer<typeof UpdateAdminUserSchema>;

export interface AuthUserDto {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  isPlatformStaff: boolean;
  mfaEnabled: boolean;
  mfaVerified: boolean;
  lastLoginAt: string | null;
}

export interface AuthTenantAccessDto {
  id: string;
  name: string;
  slug: string;
  status: z.infer<typeof TenantStatusSchema>;
}

export interface AuthRoleBindingDto {
  roleId: string;
  roleCode: RoleCode;
  roleName: string;
  roleCategory: z.infer<typeof RoleCategorySchema>;
  tenantId: string | null;
}

export interface AuthPermissionGrantDto {
  key: PermissionKey;
  scope: ScopeType;
}

export interface AuthMeDto {
  user: AuthUserDto;
  roles: AuthRoleBindingDto[];
  tenants: AuthTenantAccessDto[];
  permissions: AuthPermissionGrantDto[];
  mfaEnrollmentRequired: boolean;
}

export interface LoginResponseDto {
  user: AuthUserDto;
  mfaRequired: boolean;
  mfaEnrollmentRequired: boolean;
  mfaToken?: string;
}

export interface MfaSetupResponseDto {
  otpauthUri: string;
  qrDataUrl: string;
  manualKey: string;
  backupCodes: string[];
}

export interface SessionDto {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  activeTenantId: string | null;
  mfaVerified: boolean;
  expiresAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export interface AuditLogDto {
  id: string;
  tenantId: string | null;
  actorUserId: string | null;
  actorType: string;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeData: unknown;
  afterData: unknown;
  reason: string | null;
  requestId: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface AdminUserDto {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  isPlatformStaff: boolean;
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  roles: AuthRoleBindingDto[];
}

export interface PermissionCatalogDto {
  id: string;
  permId: string;
  key: PermissionKey;
  moduleCode: string;
  description: string;
}

export interface RoleMatrixDto {
  id: string;
  code: RoleCode;
  name: string;
  roleCategory: z.infer<typeof RoleCategorySchema>;
  isSystem: boolean;
  permissions: Array<{
    permId: string;
    key: PermissionKey;
    scope: ScopeType;
  }>;
}

export interface InvitationPreviewDto {
  valid: boolean;
  email: string;
  invitationType: z.infer<typeof InvitationTypeSchema>;
  roleName: string;
  tenantName: string | null;
  expiresAt: string;
}

export interface RbacUpdatedRealtimePayload {
  reason:
    | 'ROLE_PERMISSIONS_UPDATED'
    | 'USER_ROLES_UPDATED'
    | 'PORTAL_MEMBERSHIP_UPDATED'
    | 'STAFF_ASSIGNMENTS_UPDATED';
  roleId?: string;
  roleCode?: RoleCode;
  affectedUserId?: string;
  tenantId?: string | null;
  updatedAt: string;
}
