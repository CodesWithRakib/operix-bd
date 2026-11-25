import { Inject, Injectable } from '@nestjs/common';
import {
  buildCsvErrorReport,
  parseBdtStringToMinor,
  parseCsvMatrix,
  type CsvImportMode,
  type CsvImportResultDto,
  type CsvRowErrorDto,
} from '@operix/contracts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  inventoryMovements,
  productCategories,
  products,
  productVariants,
} from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

export interface ValidatedCatalogCsvRow {
  rowNumber: number;
  productName: string;
  categoryName: string | null;
  description: string | null;
  sku: string;
  variantName: string;
  sellingPriceMinor: number;
  costPriceMinor: number | null;
  stockQuantity: number;
  lowStockThreshold: number;
}

@Injectable()
export class CatalogImportService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(StorageService) private readonly storageService: StorageService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  validate(
    csvContent: string,
    existingSkus: ReadonlySet<string> = new Set(),
  ): { validRows: ValidatedCatalogCsvRow[]; errors: CsvRowErrorDto[] } {
    const { headers, rows } = parseCsvMatrix(csvContent);
    const errors: CsvRowErrorDto[] = [];
    const validRows: ValidatedCatalogCsvRow[] = [];

    const requiredHeaders = ['product_name', 'sku', 'variant_name', 'selling_price_bdt'];
    for (const reqHeader of requiredHeaders) {
      if (!headers.includes(reqHeader)) {
        errors.push({
          rowNumber: 1,
          identifier: 'header',
          field: reqHeader,
          message: `Missing required CSV header "${reqHeader}".`,
        });
      }
    }

    if (errors.length > 0 || rows.length === 0) {
      if (errors.length === 0) {
        errors.push({
          rowNumber: 1,
          identifier: 'file',
          field: 'rows',
          message: 'CSV contains no data rows.',
        });
      }
      return { validRows: [], errors };
    }

    const colIdx = (name: string) => headers.indexOf(name);
    const seenFileSkus = new Set<string>();

    for (let idx = 0; idx < rows.length; idx += 1) {
      const cells = rows[idx]!;
      const rowNumber = idx + 2;
      const cell = (name: string): string => {
        const pos = colIdx(name);
        return pos >= 0 ? (cells[pos] ?? '').trim() : '';
      };

      const productName = cell('product_name');
      const sku = cell('sku');
      const variantName = cell('variant_name');
      const sellingRaw = cell('selling_price_bdt');
      const costRaw = cell('cost_price_bdt');
      const stockRaw = cell('stock_quantity');
      const lowStockRaw = cell('low_stock_threshold');
      const categoryName = cell('category_name') || null;
      const description = cell('description') || null;

      const rowId = sku || productName || `row-${rowNumber}`;
      const rowErrors: CsvRowErrorDto[] = [];

      if (!productName) {
        rowErrors.push({
          rowNumber,
          identifier: rowId,
          field: 'product_name',
          message: 'product_name is required.',
        });
      }
      if (!sku || sku.length > 100) {
        rowErrors.push({
          rowNumber,
          identifier: rowId,
          field: 'sku',
          message: 'sku is required (1..100 chars).',
        });
      } else {
        const skuUpper = sku.toUpperCase();
        if (seenFileSkus.has(skuUpper)) {
          rowErrors.push({
            rowNumber,
            identifier: rowId,
            field: 'sku',
            message: `Duplicate SKU "${sku}" inside uploaded CSV.`,
          });
        } else if (existingSkus.has(skuUpper)) {
          rowErrors.push({
            rowNumber,
            identifier: rowId,
            field: 'sku',
            message: `SKU "${sku}" already exists in tenant catalog.`,
          });
        } else {
          seenFileSkus.add(skuUpper);
        }
      }

      if (!variantName) {
        rowErrors.push({
          rowNumber,
          identifier: rowId,
          field: 'variant_name',
          message: 'variant_name is required.',
        });
      }

      let sellingPriceMinor = 0;
      try {
        sellingPriceMinor = parseBdtStringToMinor(sellingRaw);
      } catch {
        rowErrors.push({
          rowNumber,
          identifier: rowId,
          field: 'selling_price_bdt',
          message: `Invalid selling_price_bdt "${sellingRaw}". Expected non-negative BDT decimal.`,
        });
      }

      let costPriceMinor: number | null = null;
      if (costRaw) {
        try {
          costPriceMinor = parseBdtStringToMinor(costRaw);
        } catch {
          rowErrors.push({
            rowNumber,
            identifier: rowId,
            field: 'cost_price_bdt',
            message: `Invalid cost_price_bdt "${costRaw}".`,
          });
        }
      }

      let stockQuantity = 0;
      if (stockRaw) {
        const parsedStock = Number(stockRaw);
        if (!Number.isInteger(parsedStock) || parsedStock < 0) {
          rowErrors.push({
            rowNumber,
            identifier: rowId,
            field: 'stock_quantity',
            message: `stock_quantity "${stockRaw}" must be a non-negative integer.`,
          });
        } else {
          stockQuantity = parsedStock;
        }
      }

      let lowStockThreshold = 5;
      if (lowStockRaw) {
        const parsedThreshold = Number(lowStockRaw);
        if (!Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
          rowErrors.push({
            rowNumber,
            identifier: rowId,
            field: 'low_stock_threshold',
            message: `low_stock_threshold "${lowStockRaw}" must be a non-negative integer.`,
          });
        } else {
          lowStockThreshold = parsedThreshold;
        }
      }

      if (rowErrors.length > 0) {
        errors.push(...rowErrors);
        continue;
      }

      validRows.push({
        rowNumber,
        productName,
        categoryName,
        description,
        sku,
        variantName,
        sellingPriceMinor,
        costPriceMinor,
        stockQuantity,
        lowStockThreshold,
      });
    }

    return { validRows, errors };
  }

  async importProductsCsv(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    csvContent: string;
    mode: CsvImportMode;
    ipAddress: string | null;
  }): Promise<CsvImportResultDto> {
    const initialParse = this.validate(input.csvContent);
    const candidateSkus = initialParse.validRows.map((r) => r.sku);

    const existingSkuRows =
      candidateSkus.length > 0
        ? await this.tenantDb.withTenant(input.tenantId, (tx) =>
            tx
              .select({ sku: productVariants.sku })
              .from(productVariants)
              .where(
                and(
                  eq(productVariants.tenantId, input.tenantId),
                  inArray(productVariants.sku, candidateSkus),
                  isNull(productVariants.deletedAt),
                ),
              ),
          )
        : [];

    const existingSkuSet = new Set(existingSkuRows.map((r) => r.sku.trim().toUpperCase()));
    const { validRows, errors } = this.validate(input.csvContent, existingSkuSet);

    let errorReportUrl: string | null = null;
    if (errors.length > 0) {
      const reportCsv = buildCsvErrorReport(errors);
      const stored = await this.storageService.storeGeneratedObject({
        tenantId: input.tenantId,
        folder: 'exports',
        fileName: `catalog-import-errors-${Date.now()}.csv`,
        mimeType: 'text/csv; charset=utf-8',
        buffer: Buffer.from(`\uFEFF${reportCsv}`, 'utf8'),
      });
      errorReportUrl = stored.downloadUrl;
    }

    if (
      validRows.length === 0 ||
      (input.mode === 'ATOMIC_ALL_OR_NOTHING' && errors.length > 0)
    ) {
      return {
        importedCount: 0,
        failedCount: errors.length,
        errorReportUrl,
        errors,
      };
    }

    const importedCount = await this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const categoryCache = new Map<string, string>();
      const existingCats = await tx
        .select({ id: productCategories.id, name: productCategories.name })
        .from(productCategories)
        .where(eq(productCategories.tenantId, input.tenantId));
      for (const c of existingCats) {
        categoryCache.set(c.name.trim().toLowerCase(), c.id);
      }

      const productCache = new Map<string, string>();
      let count = 0;

      for (const row of validRows) {
        let categoryId: string | null = null;
        if (row.categoryName) {
          const catKey = row.categoryName.trim().toLowerCase();
          categoryId = categoryCache.get(catKey) ?? null;
          if (!categoryId) {
            const [createdCat] = await tx
              .insert(productCategories)
              .values({ tenantId: input.tenantId, name: row.categoryName })
              .returning({ id: productCategories.id });
            if (createdCat) {
              categoryId = createdCat.id;
              categoryCache.set(catKey, createdCat.id);
            }
          }
        }

        const productKey = `${row.productName.toLowerCase()}::${categoryId ?? 'none'}`;
        let productId = productCache.get(productKey);
        if (!productId) {
          const [createdProduct] = await tx
            .insert(products)
            .values({
              tenantId: input.tenantId,
              categoryId,
              name: row.productName,
              description: row.description,
              isActive: true,
            })
            .returning({ id: products.id });
          if (!createdProduct) {
            throw new Error(`Failed to create imported product ${row.productName}`);
          }
          productId = createdProduct.id;
          productCache.set(productKey, productId);
        }

        const [createdVariant] = await tx
          .insert(productVariants)
          .values({
            tenantId: input.tenantId,
            productId,
            sku: row.sku,
            variantName: row.variantName,
            sellingPriceMinor: row.sellingPriceMinor,
            costPriceMinor: row.costPriceMinor,
            stockQuantity: row.stockQuantity,
            lowStockThreshold: row.lowStockThreshold,
            isActive: true,
          })
          .returning();

        if (createdVariant && createdVariant.stockQuantity > 0) {
          await tx.insert(inventoryMovements).values({
            tenantId: input.tenantId,
            variantId: createdVariant.id,
            movementType: 'CSV_IMPORT',
            quantityDelta: createdVariant.stockQuantity,
            balanceAfter: createdVariant.stockQuantity,
            referenceType: 'csv_import',
            reason: `CSV import row ${row.rowNumber} (${createdVariant.sku})`,
            actorUserId: input.principal.userId,
          });
        }
        count += 1;
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'catalog.csv_imported',
        entityType: 'product',
        afterData: {
          mode: input.mode,
          importedCount: count,
          failedCount: errors.length,
        },
        ipAddress: input.ipAddress,
      });

      return count;
    });

    return {
      importedCount,
      failedCount: errors.length,
      errorReportUrl,
      errors,
    };
  }
}
