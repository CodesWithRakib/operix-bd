import { sql } from 'drizzle-orm';
import {
  boolean,
  inet,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { scopeTypeEnum, userStatusEnum } from './enums.schema.js';
import { tenants } from './tenants-infra.schema.js';

// DB-001: users (GLOBAL_REFERENCE)
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: varchar('email', { length: 255 }).notNull(),
    phone: varchar('phone', { length: 20 }),
    fullName: varchar('full_name', { length: 180 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    status: userStatusEnum('status').notNull().default('INVITED'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    isPlatformStaff: boolean('is_platform_staff').notNull().default(false),
    tokenVersion: integer('token_version').notNull().default(1),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_users_email_lower').on(sql`LOWER(${table.email})`),
    index('idx_users_status').on(table.status),
  ],
);

// DB-002: user_sessions (SYSTEM_INFRA)
export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    activeTenantId: uuid('active_tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    mfaVerified: boolean('mfa_verified').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: varchar('revoked_reason', { length: 120 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_user_sessions_user_revoked').on(table.userId, table.revokedAt),
    index('idx_user_sessions_expires_at').on(table.expiresAt),
  ],
);

// DB-003: refresh_tokens (SYSTEM_INFRA)
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => userSessions.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    replacedByTokenId: uuid('replaced_by_token_id'),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_refresh_tokens_token_hash').on(table.tokenHash),
    index('idx_refresh_tokens_family_id').on(table.familyId),
    index('idx_refresh_tokens_session_id').on(table.sessionId),
  ],
);

// DB-004: mfa_methods (SYSTEM_INFRA)
export const mfaMethods = pgTable(
  'mfa_methods',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    methodType: varchar('method_type', { length: 20 }).notNull().default('TOTP'),
    secretEncrypted: text('secret_encrypted').notNull(),
    backupCodesHashes: jsonb('backup_codes_hashes').$type<string[]>().notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('uq_mfa_methods_user_type').on(table.userId, table.methodType)],
);

// DB-005: password_reset_tokens (SYSTEM_INFRA)
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_password_reset_tokens_hash').on(table.tokenHash),
    index('idx_password_reset_tokens_user_id').on(table.userId),
  ],
);

// DB-012: roles (GLOBAL_REFERENCE)
export const roles = pgTable(
  'roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    roleCategory: varchar('role_category', { length: 20 }).notNull(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    isSystem: boolean('is_system').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_roles_tenant_code').on(
      sql`COALESCE(${table.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      table.code,
    ),
  ],
);

// DB-013: permissions (GLOBAL_REFERENCE)
export const permissions = pgTable(
  'permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    permId: varchar('perm_id', { length: 16 }).notNull(),
    key: varchar('key', { length: 120 }).notNull(),
    moduleCode: varchar('module_code', { length: 16 }).notNull(),
    description: text('description').notNull(),
  },
  (table) => [
    uniqueIndex('uq_permissions_perm_id').on(table.permId),
    uniqueIndex('uq_permissions_key').on(table.key),
  ],
);

// DB-014: role_permissions (GLOBAL_REFERENCE)
export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    defaultScope: scopeTypeEnum('default_scope').notNull(),
  },
  (table) => [
    uniqueIndex('uq_role_permissions_role_perm').on(table.roleId, table.permissionId),
  ],
);

// DB-015: user_roles (SYSTEM_INFRA)
export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    scopeOverride: scopeTypeEnum('scope_override'),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_user_roles_user_role_tenant').on(
      table.userId,
      table.roleId,
      sql`COALESCE(${table.tenantId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    index('idx_user_roles_user_id').on(table.userId),
  ],
);

// DB-006: user_invitations (SYSTEM_INFRA)
export const userInvitations = pgTable(
  'user_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    email: varchar('email', { length: 255 }).notNull(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    invitationType: varchar('invitation_type', { length: 30 }).notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull(),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_user_invitations_token_hash').on(table.tokenHash),
    index('idx_user_invitations_email_accepted').on(sql`LOWER(${table.email})`, table.acceptedAt),
  ],
);
