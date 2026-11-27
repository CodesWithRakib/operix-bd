import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ApiEnvService } from '../config/core-config.module.js';
import * as schema from './schema/index.js';

export type OperixDatabase = NodePgDatabase<typeof schema>;
export type OperixTx = Parameters<Parameters<OperixDatabase['transaction']>[0]>[0];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class TenantDbService implements OnModuleDestroy {
  private readonly pool: Pool | null;
  private readonly db: OperixDatabase | null;

  constructor(@Inject(ApiEnvService) envService: ApiEnvService) {
    if (envService.env.DATABASE_URL) {
      this.pool = new Pool({
        connectionString: envService.env.DATABASE_URL,
        max: envService.env.NODE_ENV === 'test' ? 20 : 60,
        connectionTimeoutMillis: 5000,
      });
      this.db = drizzle(this.pool, { schema });
    } else {
      this.pool = null;
      this.db = null;
    }
  }

  private getDb(): OperixDatabase {
    if (!this.db) {
      throw new Error('DATABASE_URL is not configured; cannot execute database transaction');
    }
    return this.db;
  }

  async withTenant<T>(tenantId: string, fn: (tx: OperixTx) => Promise<T>): Promise<T> {
    if (!UUID_REGEX.test(tenantId)) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Invalid tenant identifier format');
    }
    return this.getDb().transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      return fn(tx);
    });
  }

  async withPlatformScope<T>(fn: (tx: OperixTx) => Promise<T>): Promise<T> {
    return this.getDb().transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.platform_scope', 'true', true)`);
      return fn(tx);
    });
  }

  async withUser<T>(userId: string, fn: (tx: OperixTx) => Promise<T>): Promise<T> {
    if (!UUID_REGEX.test(userId)) {
      throw new DomainException('AUTHENTICATION_REQUIRED', 'Invalid user identifier format');
    }
    return this.getDb().transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  /**
   * Restricted strictly to pre-auth login / webhook tenant resolution before membership is known.
   */
  async withSystemBypass<T>(fn: (tx: OperixTx) => Promise<T>): Promise<T> {
    return this.getDb().transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'true', true)`);
      return fn(tx);
    });
  }

  async ping(): Promise<boolean> {
    if (!this.pool) {
      return false;
    }
    await this.pool.query('SELECT 1');
    return true;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
    }
  }
}
