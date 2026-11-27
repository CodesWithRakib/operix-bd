import '@operix/config/load-env';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/core/database/schema/index.ts',
  out: './src/core/database/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_MIGRATOR_URL ??
      process.env.DATABASE_URL ??
      'postgresql://postgres:postgres@localhost:5433/operix_bd_dev',
  },
  strict: true,
  verbose: true,
});
