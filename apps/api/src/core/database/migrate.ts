import '@operix/config/load-env';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseApiEnv } from '@operix/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

export function resolveMigrationsFolder(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const localDir = resolve(currentDir, 'migrations');
  if (existsSync(localDir)) {
    return localDir;
  }
  return resolve(process.cwd(), 'src/core/database/migrations');
}

export async function runMigrations(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString, max: 2 });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: resolveMigrationsFolder() });
  } finally {
    await pool.end();
  }
}

async function runCli(): Promise<void> {
  const env = parseApiEnv(process.env);
  const url = env.DATABASE_MIGRATOR_URL ?? env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_MIGRATOR_URL or DATABASE_URL must be set to run migrations');
  }
  await runMigrations(url);
  console.log('Operix BD database migrations applied successfully.');
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  void runCli().catch((err: unknown) => {
    console.error('Database migration failed:', err);
    process.exit(1);
  });
}
