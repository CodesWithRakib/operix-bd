import { Injectable } from '@nestjs/common';
import type { ChannelType } from '@operix/contracts';
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { resolveSortOrder, type SortDirection } from '../../common/helpers/list-query.helper.js';
import { customerIdentities, customers } from '../../core/database/schema/index.js';
import type { OperixTx } from '../../core/database/tenant-db.service.js';

export type CustomerRow = typeof customers.$inferSelect;
export type CustomerIdentityRow = typeof customerIdentities.$inferSelect;

@Injectable()
export class CustomersRepository {
  async list(
    tx: OperixTx,
    input: {
      tenantId: string;
      search?: string;
      phoneSearchHash?: string;
      exactPhoneHash?: string;
      channel?: ChannelType;
      includeMerged?: boolean;
      sortBy?: string;
      sortOrder?: SortDirection;
      limit: number;
      offset: number;
    },
  ): Promise<{
    rows: CustomerRow[];
    identitiesByCustomerId: Map<string, CustomerIdentityRow[]>;
    total: number;
  }> {
    const conditions: SQL[] = [eq(customers.tenantId, input.tenantId)];

    if (!input.includeMerged) {
      conditions.push(isNull(customers.deletedAt));
      conditions.push(isNull(customers.mergedIntoCustomerId));
    }

    if (input.exactPhoneHash) {
      conditions.push(eq(customers.phoneSearchHash, input.exactPhoneHash));
    } else if (input.search) {
      const pattern = `%${input.search}%`;
      const nameCond = or(
        ilike(customers.displayName, pattern),
        ilike(customers.defaultDistrict, pattern),
        ilike(customers.defaultArea, pattern),
      );
      if (input.phoneSearchHash && nameCond) {
        const combined = or(nameCond, eq(customers.phoneSearchHash, input.phoneSearchHash));
        if (combined) conditions.push(combined);
      } else if (nameCond) {
        conditions.push(nameCond);
      }
    }

    if (input.channel) {
      conditions.push(
        sql`EXISTS (
          SELECT 1 FROM customer_identities ci
          WHERE ci.customer_id = ${customers.id}
            AND ci.tenant_id = ${input.tenantId}
            AND ci.channel = ${input.channel}
        )`,
      );
    }

    const whereClause = and(...conditions);
    const orderExprs = resolveSortOrder(
      {
        displayName: customers.displayName,
        defaultDistrict: customers.defaultDistrict,
        totalOrdersCount: customers.totalOrdersCount,
        rtoCount: customers.rtoCount,
        createdAt: customers.createdAt,
      },
      input.sortBy,
      input.sortOrder,
      desc(customers.createdAt),
    );

    const [rows, countRows] = await Promise.all([
      tx
        .select()
        .from(customers)
        .where(whereClause)
        .orderBy(...orderExprs)
        .limit(input.limit)
        .offset(input.offset),
      tx
        .select({ count: sql<number>`count(*)::int` })
        .from(customers)
        .where(whereClause),
    ]);

    const customerIds = rows.map((r) => r.id);
    const identityRows =
      customerIds.length > 0
        ? await tx
            .select()
            .from(customerIdentities)
            .where(inArray(customerIdentities.customerId, customerIds))
        : [];

    const identitiesByCustomerId = new Map<string, CustomerIdentityRow[]>();
    for (const idRow of identityRows) {
      const list = identitiesByCustomerId.get(idRow.customerId) ?? [];
      list.push(idRow);
      identitiesByCustomerId.set(idRow.customerId, list);
    }

    return {
      rows,
      identitiesByCustomerId,
      total: countRows[0]?.count ?? 0,
    };
  }

  async findById(
    tx: OperixTx,
    tenantId: string,
    customerId: string,
    options?: { forUpdate?: boolean },
  ): Promise<CustomerRow | null> {
    const query = tx
      .select()
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), eq(customers.id, customerId)))
      .limit(1);

    const rows = options?.forUpdate ? await query.for('update') : await query;
    return rows[0] ?? null;
  }

  async findActiveByPhoneHash(
    tx: OperixTx,
    tenantId: string,
    phoneHash: string,
  ): Promise<CustomerRow | null> {
    const [row] = await tx
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, tenantId),
          eq(customers.phoneSearchHash, phoneHash),
          isNull(customers.deletedAt),
          isNull(customers.mergedIntoCustomerId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findIdentity(
    tx: OperixTx,
    tenantId: string,
    channel: ChannelType,
    externalUserId: string,
  ): Promise<CustomerIdentityRow | null> {
    const [row] = await tx
      .select()
      .from(customerIdentities)
      .where(
        and(
          eq(customerIdentities.tenantId, tenantId),
          eq(customerIdentities.channel, channel),
          eq(customerIdentities.externalUserId, externalUserId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listIdentitiesByCustomerId(tx: OperixTx, customerId: string): Promise<CustomerIdentityRow[]> {
    return tx
      .select()
      .from(customerIdentities)
      .where(eq(customerIdentities.customerId, customerId));
  }
}
