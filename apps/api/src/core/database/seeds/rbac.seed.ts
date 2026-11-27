import '@operix/config/load-env';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../schema/index.js';
import { getRolePermissionMappings, PERMISSION_CATALOG, SYSTEM_ROLES } from './rbac.catalog.js';

export interface SeededRbacResult {
  rolesByCode: Record<string, string>;
  permissionsCount: number;
  mappingsCount: number;
}

export async function seedRbacCatalog(connectionString: string): Promise<SeededRbacResult> {
  const pool = new Pool({ connectionString, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);

      const rolesByCode: Record<string, string> = {};

      for (const roleDef of SYSTEM_ROLES) {
        const existing = await tx
          .select({ id: schema.roles.id })
          .from(schema.roles)
          .where(sql`${schema.roles.tenantId} IS NULL AND ${schema.roles.code} = ${roleDef.code}`)
          .limit(1);

        let roleId = existing[0]?.id;
        if (!roleId) {
          const [inserted] = await tx
            .insert(schema.roles)
            .values({
              code: roleDef.code,
              name: roleDef.name,
              roleCategory: roleDef.roleCategory,
              tenantId: null,
              isSystem: true,
            })
            .returning({ id: schema.roles.id });
          if (!inserted) {
            throw new Error(`Failed to seed system role ${roleDef.code}`);
          }
          roleId = inserted.id;
        } else {
          await tx
            .update(schema.roles)
            .set({ name: roleDef.name, roleCategory: roleDef.roleCategory, updatedAt: new Date() })
            .where(eq(schema.roles.id, roleId));
        }
        rolesByCode[roleDef.code] = roleId;
      }

      const permissionsByKey: Record<string, string> = {};
      for (const permDef of PERMISSION_CATALOG) {
        const existing = await tx
          .select({ id: schema.permissions.id })
          .from(schema.permissions)
          .where(eq(schema.permissions.key, permDef.key))
          .limit(1);

        let permUuid = existing[0]?.id;
        if (!permUuid) {
          const [inserted] = await tx
            .insert(schema.permissions)
            .values({
              permId: permDef.permId,
              key: permDef.key,
              moduleCode: permDef.moduleCode,
              description: permDef.description,
            })
            .returning({ id: schema.permissions.id });
          if (!inserted) {
            throw new Error(`Failed to seed permission ${permDef.key}`);
          }
          permUuid = inserted.id;
        } else {
          await tx
            .update(schema.permissions)
            .set({
              permId: permDef.permId,
              moduleCode: permDef.moduleCode,
              description: permDef.description,
            })
            .where(eq(schema.permissions.id, permUuid));
        }
        permissionsByKey[permDef.key] = permUuid;
      }

      const mappings = getRolePermissionMappings();
      for (const mapping of mappings) {
        const roleId = rolesByCode[mapping.roleCode];
        const permissionId = permissionsByKey[mapping.permissionKey];
        if (!roleId || !permissionId) {
          throw new Error(
            `Missing role or permission reference for ${mapping.roleCode} -> ${mapping.permissionKey}`,
          );
        }

        await tx
          .insert(schema.rolePermissions)
          .values({
            roleId,
            permissionId,
            defaultScope: mapping.defaultScope,
          })
          .onConflictDoUpdate({
            target: [schema.rolePermissions.roleId, schema.rolePermissions.permissionId],
            set: { defaultScope: mapping.defaultScope },
          });
      }

      return {
        rolesByCode,
        permissionsCount: PERMISSION_CATALOG.length,
        mappingsCount: mappings.length,
      };
    });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to seed RBAC catalog');
  }
  const result = await seedRbacCatalog(url);
  console.log('Seeded RBAC reference catalog:', {
    rolesCount: Object.keys(result.rolesByCode).length,
    permissionsCount: result.permissionsCount,
    mappingsCount: result.mappingsCount,
  });
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('RBAC seed failed:', err);
    process.exit(1);
  });
}
