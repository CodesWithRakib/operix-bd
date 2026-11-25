import { describe, expect, it } from 'vitest';
import type { AuditService } from '../../core/audit/audit.module.js';
import type { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { StorageService } from '../../core/storage/storage.service.js';
import { CatalogImportService } from './catalog-import.service.js';

describe('Phase 09 Catalog CSV Import Validation Unit Tests (TEST-044)', () => {
  const importService = new CatalogImportService(
    {} as TenantDbService,
    {} as StorageService,
    {} as AuditService,
  );

  it('rejects malformed prices, duplicate file SKUs, and existing catalog SKUs with exact row diagnostics', () => {
    const csv = [
      'product_name,category_name,sku,variant_name,selling_price_bdt,cost_price_bdt,stock_quantity',
      'Katan Saree,Sarees,KTN-01,Crimson Red,3200.50,2100.00,12',
      'Jamdani Saree,Sarees,JMD-DUP,Royal Blue,2500,,5',
      'Punjabi Set,Menswear,JMD-DUP,Ivory M,1400,,4',
      'T-Shirt,Casual,TSH-BAD,Black L,-5,,2',
      'Kurti,Womenswear,EXIST-01,Rose S,1200,,8',
    ].join('\n');

    const { validRows, errors } = importService.validate(csv, new Set(['EXIST-01']));

    expect(validRows).toHaveLength(2);
    expect(validRows[0]?.sellingPriceMinor).toBe(320050);
    expect(validRows[0]?.costPriceMinor).toBe(210000);

    expect(errors).toEqual([
      expect.objectContaining({
        rowNumber: 4,
        identifier: 'JMD-DUP',
        field: 'sku',
      }),
      expect.objectContaining({
        rowNumber: 5,
        identifier: 'TSH-BAD',
        field: 'selling_price_bdt',
      }),
      expect.objectContaining({
        rowNumber: 6,
        identifier: 'EXIST-01',
        field: 'sku',
      }),
    ]);
  });
});
