import { z } from 'zod';
import { OffsetPaginationQuerySchema } from './envelopes.js';
import type { InventoryMovementType } from './enums.js';
import { CurrencyCodeSchema, MinorUnitSchema } from './money.js';

export const CreateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    parentId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CreateCategoryDto = z.infer<typeof CreateCategorySchema>;

export const CategoriesQuerySchema = OffsetPaginationQuerySchema.extend({
  parentId: z.string().uuid().optional(),
});
export type CategoriesQueryDto = z.infer<typeof CategoriesQuerySchema>;

export interface CategoryDto {
  id: string;
  tenantId: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export const CreateVariantInputSchema = z
  .object({
    sku: z.string().trim().min(1).max(100),
    variantName: z.string().trim().min(1).max(150),
    sellingPriceMinor: MinorUnitSchema,
    costPriceMinor: MinorUnitSchema.nullable().optional(),
    stockQuantity: z.number().int().min(0).max(1_000_000).default(0),
    lowStockThreshold: z.number().int().min(0).max(100_000).default(5),
    isActive: z.boolean().default(true),
  })
  .strict();
export type CreateVariantInputDto = z.infer<typeof CreateVariantInputSchema>;

export const UpdateVariantInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    variantName: z.string().trim().min(1).max(150).optional(),
    sellingPriceMinor: MinorUnitSchema.optional(),
    costPriceMinor: MinorUnitSchema.nullable().optional(),
    lowStockThreshold: z.number().int().min(0).max(100_000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export type UpdateVariantInputDto = z.infer<typeof UpdateVariantInputSchema>;

export const CreateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    categoryId: z.string().uuid().nullable().optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    isActive: z.boolean().default(true),
    variants: z.array(CreateVariantInputSchema).min(1).max(50),
  })
  .strict();
export type CreateProductDto = z.infer<typeof CreateProductSchema>;

export const UpdateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    categoryId: z.string().uuid().nullable().optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    isActive: z.boolean().optional(),
    variants: z.array(UpdateVariantInputSchema).min(1).max(50).optional(),
  })
  .strict();
export type UpdateProductDto = z.infer<typeof UpdateProductSchema>;

export const ProductsQuerySchema = OffsetPaginationQuerySchema.extend({
  categoryId: z.string().uuid().optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  lowStockOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ProductsQueryDto = z.infer<typeof ProductsQuerySchema>;

export const AdjustStockSchema = z
  .object({
    quantityDelta: z
      .number()
      .int()
      .min(-100_000)
      .max(100_000)
      .refine((n) => n !== 0, 'quantityDelta must be non-zero'),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
export type AdjustStockDto = z.infer<typeof AdjustStockSchema>;

export const InventoryMovementsQuerySchema = OffsetPaginationQuerySchema.extend({
  variantId: z.string().uuid().optional(),
  movementType: z
    .enum(['ORDER_RESERVE', 'ORDER_RELEASE', 'RETURN_RESTOCK', 'MANUAL_ADJUST', 'CSV_IMPORT'])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type InventoryMovementsQueryDto = z.infer<typeof InventoryMovementsQuerySchema>;

export const CsvImportModeSchema = z.enum(['ATOMIC_ALL_OR_NOTHING', 'SKIP_INVALID_ROWS']);
export type CsvImportMode = z.infer<typeof CsvImportModeSchema>;

export const CsvImportPayloadSchema = z
  .object({
    csvContent: z.string().min(1).max(5 * 1024 * 1024),
    fileName: z.string().trim().max(180).optional(),
    mode: CsvImportModeSchema.default('ATOMIC_ALL_OR_NOTHING'),
  })
  .strict();
export type CsvImportPayloadDto = z.infer<typeof CsvImportPayloadSchema>;

export interface VariantDto {
  id: string;
  tenantId: string;
  productId: string;
  sku: string;
  variantName: string;
  sellingPriceMinor: number;
  costPriceMinor?: number | null;
  currency: z.infer<typeof CurrencyCodeSchema>;
  stockQuantity: number;
  lowStockThreshold: number;
  isLowStock: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductListDto {
  id: string;
  tenantId: string;
  categoryId: string | null;
  categoryName: string | null;
  name: string;
  description: string | null;
  isActive: boolean;
  variants: VariantDto[];
  totalStock: number;
  hasLowStock: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductDetailDto extends ProductListDto {
  images: Array<{
    id: string;
    objectKey: string;
    sortOrder: number;
  }>;
}

export interface InventoryMovementDto {
  id: string;
  tenantId: string;
  variantId: string;
  sku: string;
  variantName: string;
  productName: string;
  movementType: InventoryMovementType;
  quantityDelta: number;
  balanceAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  reason: string;
  actorUserId: string;
  actorUserName: string | null;
  createdAt: string;
}

export interface CsvRowErrorDto {
  rowNumber: number;
  identifier: string;
  field: string;
  message: string;
}

export interface CsvImportResultDto {
  importedCount: number;
  failedCount: number;
  errorReportUrl: string | null;
  errors: CsvRowErrorDto[];
}

/**
 * Strips UTF-8 BOM cleanly and parses RFC 4180 CSV into normalized header/row string matrices.
 */
export function parseCsvMatrix(rawText: string): { headers: string[]; rows: string[][] } {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        records.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        records.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      records.push(row);
    }
  }

  const [headerRow = [], ...dataRows] = records;
  return {
    headers: headerRow.map((h) => h.trim().toLowerCase()),
    rows: dataRows,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeCsvRows(headers: string[], rows: Array<Array<string | number>>): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((r) => r.map((v) => escapeCsvCell(String(v))).join(','));
  return [headerLine, ...bodyLines].join('\r\n');
}

export function buildCsvErrorReport(errors: CsvRowErrorDto[]): string {
  return serializeCsvRows(
    ['row_number', 'identifier', 'field', 'error_message'],
    errors.map((e) => [e.rowNumber, e.identifier, e.field, e.message]),
  );
}
