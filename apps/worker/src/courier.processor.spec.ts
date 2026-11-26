import { describe, expect, it, vi } from 'vitest';
import { CourierProcessor } from './courier.processor.js';

describe('Phase 11 Worker CourierProcessor', () => {
  it('books Manual Courier shipments from bulk courier-booking queue safely', async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const mockClient = {
      query: vi.fn(async (sqlText: string, params?: unknown[]) => {
        queries.push({ sql: sqlText, params });
        if (sqlText.includes('FROM orders WHERE tenant_id')) {
          return {
            rows: [
              {
                id: 'ord-1',
                order_number: 'OPX-2026-000010',
                status: 'READY_TO_SHIP',
                cod_collectible_minor: '172000',
                created_by: 'usr-1',
              },
            ],
          };
        }
        if (sqlText.includes('FROM shipments WHERE tenant_id')) {
          return { rows: [] };
        }
        if (sqlText.includes('FROM courier_accounts')) {
          return {
            rows: [{ id: 'acc-1', provider_id: 'prov-man', provider_code: 'MANUAL' }],
          };
        }
        if (sqlText.includes('UPDATE shipments SET status')) {
          return { rows: [{ order_id: 'ord-1', status: 'BOOKED' }] };
        }
        if (sqlText.includes('FROM orders WHERE id = $1 FOR UPDATE')) {
          return {
            rows: [
              {
                id: 'ord-1',
                status: 'READY_TO_SHIP',
                customer_id: 'cust-1',
                created_by: 'usr-1',
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const processor = new CourierProcessor() as unknown as {
      pool: { connect: () => Promise<typeof mockClient> };
      processBookingJob: CourierProcessor['processBookingJob'];
    };
    processor.pool = { connect: async () => mockClient };

    const ok = await processor.processBookingJob('shipment.book', {
      batchId: 'batch-1',
      tenantId: 't-1',
      orderId: 'ord-1',
      courierAccountId: 'acc-1',
      actorUserId: 'usr-1',
    });

    expect(ok).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO shipments'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('INSERT INTO shipment_events'))).toBe(true);
    expect(queries.some((q) => q.sql.includes('UPDATE orders SET status'))).toBe(true);
  });

  it('skips duplicate booking when an active outbound shipment already exists', async () => {
    const mockClient = {
      query: vi.fn(async (sqlText: string) => {
        if (sqlText.includes('FROM orders WHERE tenant_id')) {
          return {
            rows: [
              {
                id: 'ord-1',
                order_number: 'OPX-2026-000010',
                status: 'READY_TO_SHIP',
                cod_collectible_minor: '172000',
                created_by: 'usr-1',
              },
            ],
          };
        }
        if (sqlText.includes('FROM shipments WHERE tenant_id')) {
          return { rows: [{ id: 'existing-shp' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const processor = new CourierProcessor() as unknown as {
      pool: { connect: () => Promise<typeof mockClient> };
      processBookingJob: CourierProcessor['processBookingJob'];
    };
    processor.pool = { connect: async () => mockClient };

    const ok = await processor.processBookingJob('shipment.book', {
      tenantId: 't-1',
      orderId: 'ord-1',
      courierAccountId: 'acc-1',
    });

    expect(ok).toBe(false);
  });
});
