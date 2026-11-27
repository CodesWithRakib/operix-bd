import { Inject, Injectable } from '@nestjs/common';
import {
  formatBdtMinor,
  serializeCsvRows,
  type AdjustStockDto,
  type CategoriesQueryDto,
  type CategoryDto,
  type CreateCategoryDto,
  type CreateProductDto,
  type InventoryMovementDto,
  type InventoryMovementsQueryDto,
  type InventoryMovementType,
  type ProductDetailDto,
  type ProductListDto,
  type ProductsQueryDto,
  type UpdateProductDto,
  type VariantDto,
} from '@operix/contracts';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { resolveSortOrder } from '../../common/helpers/list-query.helper.js';
import { PaginatedResult } from '../../common/interceptors/response-envelope.interceptor.js';
import { AuditService } from '../../core/audit/audit.module.js';
import {
  inventoryMovements,
  productCategories,
  productImages,
  products,
  productVariants,
  users,
} from '../../core/database/schema/index.js';
import { type OperixTx, TenantDbService } from '../../core/database/tenant-db.service.js';
import { OutboxService } from '../../core/outbox/outbox.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

function isUniqueViolation(err: unknown): boolean {
  let cursor: unknown = err;
  for (let depth = 0; depth < 3 && typeof cursor === 'object' && cursor !== null; depth += 1) {
    if ('code' in cursor && (cursor as { code?: string }).code === '23505') {
      return true;
    }
    cursor = 'cause' in cursor ? (cursor as { cause?: unknown }).cause : null;
  }
  return false;
}

@Injectable()
export class CatalogService {
  constructor(
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(OutboxService) private readonly outboxService: OutboxService,
  ) {}

  private toVariantDto(
    row: typeof productVariants.$inferSelect,
    canReadCost: boolean,
  ): VariantDto {
    const base: VariantDto = {
      id: row.id,
      tenantId: row.tenantId,
      productId: row.productId,
      sku: row.sku,
      variantName: row.variantName,
      sellingPriceMinor: row.sellingPriceMinor,
      currency: 'BDT',
      stockQuantity: row.stockQuantity,
      lowStockThreshold: row.lowStockThreshold,
      isLowStock: row.stockQuantity <= row.lowStockThreshold,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    if (canReadCost) {
      base.costPriceMinor = row.costPriceMinor;
    }
    return base;
  }

  private async loadVariantsByProductIds(
    tx: OperixTx,
    tenantId: string,
    productIds: string[],
    canReadCost: boolean,
  ): Promise<Map<string, VariantDto[]>> {
    const map = new Map<string, VariantDto[]>();
    if (productIds.length === 0) {
      return map;
    }

    const rows = await tx
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.tenantId, tenantId),
          inArray(productVariants.productId, productIds),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.createdAt));

    for (const row of rows) {
      const arr = map.get(row.productId) ?? [];
      arr.push(this.toVariantDto(row, canReadCost));
      map.set(row.productId, arr);
    }
    return map;
  }

  private toProductListDto(
    row: typeof products.$inferSelect,
    categoryName: string | null,
    variants: VariantDto[],
  ): ProductListDto {
    const totalStock = variants.reduce((acc, v) => acc + v.stockQuantity, 0);
    const hasLowStock = variants.some((v) => v.isActive && v.isLowStock);
    return {
      id: row.id,
      tenantId: row.tenantId,
      categoryId: row.categoryId,
      categoryName,
      name: row.name,
      description: row.description,
      isActive: row.isActive,
      variants,
      totalStock,
      hasLowStock,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listCategories(
    tenantId: string,
    query: CategoriesQueryDto,
  ): Promise<PaginatedResult<CategoryDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters = [eq(productCategories.tenantId, tenantId)];
      if (query.parentId) {
        filters.push(eq(productCategories.parentId, query.parentId));
      }
      if (query.search?.trim()) {
        filters.push(ilike(productCategories.name, `%${query.search.trim()}%`));
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(productCategories)
        .where(and(...filters));
      const count = countRow?.count ?? 0;

      const rows = await tx
        .select()
        .from(productCategories)
        .where(and(...filters))
        .orderBy(asc(productCategories.name))
        .limit(query.limit)
        .offset(offset);

      const items: CategoryDto[] = rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        name: r.name,
        parentId: r.parentId,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total: count ?? 0,
        totalPages: Math.max(1, Math.ceil((count ?? 0) / query.limit)),
      });
    });
  }

  async createCategory(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateCategoryDto;
    ipAddress: string | null;
  }): Promise<CategoryDto> {
    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      if (input.dto.parentId) {
        const [parent] = await tx
          .select({ id: productCategories.id })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.tenantId, input.tenantId),
              eq(productCategories.id, input.dto.parentId),
            ),
          )
          .limit(1);
        if (!parent) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Parent category not found.');
        }
      }

      try {
        const [created] = await tx
          .insert(productCategories)
          .values({
            tenantId: input.tenantId,
            name: input.dto.name,
            parentId: input.dto.parentId ?? null,
          })
          .returning();

        if (!created) {
          throw new Error('Failed to insert product category');
        }

        await this.auditService.record(tx, {
          tenantId: input.tenantId,
          actorUserId: input.principal.userId,
          actorType: 'USER',
          action: 'catalog.category_saved',
          entityType: 'product_category',
          entityId: created.id,
          afterData: { name: created.name, parentId: created.parentId },
          ipAddress: input.ipAddress,
        });

        return {
          id: created.id,
          tenantId: created.tenantId,
          name: created.name,
          parentId: created.parentId,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        };
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            `Category "${input.dto.name}" already exists in this workspace.`,
          );
        }
        throw err;
      }
    });
  }

  async listProducts(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    query: ProductsQueryDto,
  ): Promise<PaginatedResult<ProductListDto>> {
    const canReadCost = principal.effectivePermissions.has('catalog.products.cost_read');
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters = [eq(products.tenantId, tenantId), isNull(products.deletedAt)];

      if (query.categoryId) {
        filters.push(eq(products.categoryId, query.categoryId));
      }
      if (query.isActive !== undefined) {
        filters.push(eq(products.isActive, query.isActive));
      }
      if (query.lowStockOnly) {
        filters.push(
          sql`EXISTS (
            SELECT 1 FROM product_variants pv
            WHERE pv.product_id = ${products.id}
              AND pv.tenant_id = ${tenantId}
              AND pv.deleted_at IS NULL
              AND pv.is_active = true
              AND pv.stock_quantity <= pv.low_stock_threshold
          )`,
        );
      }
      if (query.search?.trim()) {
        const term = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(products.name, term),
            sql`EXISTS (
              SELECT 1 FROM product_variants pv
              WHERE pv.product_id = ${products.id}
                AND pv.tenant_id = ${tenantId}
                AND pv.deleted_at IS NULL
                AND (pv.sku ILIKE ${term} OR pv.variant_name ILIKE ${term})
            )`,
          )!,
        );
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(products)
        .where(and(...filters));
      const count = countRow?.count ?? 0;

      const orderExprs = resolveSortOrder(
        {
          name: products.name,
          categoryName: productCategories.name,
          isActive: products.isActive,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
        },
        query.sortBy,
        query.sortOrder,
        desc(products.createdAt),
      );

      const rows = await tx
        .select({
          product: products,
          categoryName: productCategories.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(and(...filters))
        .orderBy(...orderExprs)
        .limit(query.limit)
        .offset(offset);

      const variantsMap = await this.loadVariantsByProductIds(
        tx,
        tenantId,
        rows.map((r) => r.product.id),
        canReadCost,
      );

      const items = rows.map((r) =>
        this.toProductListDto(r.product, r.categoryName ?? null, variantsMap.get(r.product.id) ?? []),
      );

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total: count ?? 0,
        totalPages: Math.max(1, Math.ceil((count ?? 0) / query.limit)),
      });
    });
  }

  private async fetchProductDetailInTx(
    tx: OperixTx,
    tenantId: string,
    productId: string,
    canReadCost: boolean,
  ): Promise<ProductDetailDto> {
    const [row] = await tx
      .select({
        product: products,
        categoryName: productCategories.name,
      })
      .from(products)
      .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
      .where(
        and(eq(products.tenantId, tenantId), eq(products.id, productId), isNull(products.deletedAt)),
      )
      .limit(1);

    if (!row) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Product not found.');
    }

    const variantsMap = await this.loadVariantsByProductIds(tx, tenantId, [productId], canReadCost);
    const images = await tx
      .select({
        id: productImages.id,
        objectKey: productImages.objectKey,
        sortOrder: productImages.sortOrder,
      })
      .from(productImages)
      .where(and(eq(productImages.tenantId, tenantId), eq(productImages.productId, productId)))
      .orderBy(asc(productImages.sortOrder));

    return {
      ...this.toProductListDto(row.product, row.categoryName ?? null, variantsMap.get(productId) ?? []),
      images,
    };
  }

  async getProductDetail(
    principal: AuthenticatedPrincipal,
    tenantId: string,
    productId: string,
  ): Promise<ProductDetailDto> {
    const canReadCost = principal.effectivePermissions.has('catalog.products.cost_read');
    return this.tenantDb.withTenant(tenantId, (tx) =>
      this.fetchProductDetailInTx(tx, tenantId, productId, canReadCost),
    );
  }

  async createProduct(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    dto: CreateProductDto;
    ipAddress: string | null;
  }): Promise<ProductDetailDto> {
    const canReadCost = input.principal.effectivePermissions.has('catalog.products.cost_read');

    const skuSet = new Set<string>();
    for (const v of input.dto.variants) {
      const normalized = v.sku.trim().toUpperCase();
      if (skuSet.has(normalized)) {
        throw new DomainException(
          'DUPLICATE_RESOURCE',
          `Duplicate SKU "${v.sku}" within request variants.`,
        );
      }
      skuSet.add(normalized);
    }

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      if (input.dto.categoryId) {
        const [cat] = await tx
          .select({ id: productCategories.id })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.tenantId, input.tenantId),
              eq(productCategories.id, input.dto.categoryId),
            ),
          )
          .limit(1);
        if (!cat) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Product category not found.');
        }
      }

      const [productRow] = await tx
        .insert(products)
        .values({
          tenantId: input.tenantId,
          categoryId: input.dto.categoryId ?? null,
          name: input.dto.name,
          description: input.dto.description ?? null,
          isActive: input.dto.isActive,
        })
        .returning();

      if (!productRow) {
        throw new Error('Failed to create product');
      }

      try {
        const insertedVariants = await tx
          .insert(productVariants)
          .values(
            input.dto.variants.map((v) => ({
              tenantId: input.tenantId,
              productId: productRow.id,
              sku: v.sku.trim(),
              variantName: v.variantName,
              sellingPriceMinor: v.sellingPriceMinor,
              costPriceMinor: v.costPriceMinor ?? null,
              stockQuantity: v.stockQuantity,
              lowStockThreshold: v.lowStockThreshold,
              isActive: v.isActive,
            })),
          )
          .returning();

        for (const variant of insertedVariants) {
          if (variant.stockQuantity > 0) {
            await tx.insert(inventoryMovements).values({
              tenantId: input.tenantId,
              variantId: variant.id,
              movementType: 'MANUAL_ADJUST',
              quantityDelta: variant.stockQuantity,
              balanceAfter: variant.stockQuantity,
              referenceType: 'product',
              referenceId: productRow.id,
              reason: `Opening inventory on product creation (${variant.sku})`,
              actorUserId: input.principal.userId,
            });
          }
        }
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new DomainException(
            'DUPLICATE_RESOURCE',
            'One or more variant SKUs already exist in this tenant workspace.',
          );
        }
        throw err;
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'catalog.product_created',
        entityType: 'product',
        entityId: productRow.id,
        afterData: {
          name: productRow.name,
          skus: input.dto.variants.map((v) => v.sku),
        },
        ipAddress: input.ipAddress,
      });

      return this.fetchProductDetailInTx(tx, input.tenantId, productRow.id, canReadCost);
    });
  }

  async updateProduct(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    productId: string;
    dto: UpdateProductDto;
    ipAddress: string | null;
  }): Promise<ProductDetailDto> {
    const canReadCost = input.principal.effectivePermissions.has('catalog.products.cost_read');

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.tenantId, input.tenantId),
            eq(products.id, input.productId),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new DomainException('RESOURCE_NOT_FOUND', 'Product not found.');
      }

      if (input.dto.categoryId) {
        const [cat] = await tx
          .select({ id: productCategories.id })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.tenantId, input.tenantId),
              eq(productCategories.id, input.dto.categoryId),
            ),
          )
          .limit(1);
        if (!cat) {
          throw new DomainException('RESOURCE_NOT_FOUND', 'Product category not found.');
        }
      }

      await tx
        .update(products)
        .set({
          ...(input.dto.name !== undefined ? { name: input.dto.name } : {}),
          ...(input.dto.categoryId !== undefined ? { categoryId: input.dto.categoryId } : {}),
          ...(input.dto.description !== undefined ? { description: input.dto.description } : {}),
          ...(input.dto.isActive !== undefined ? { isActive: input.dto.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(products.tenantId, input.tenantId), eq(products.id, input.productId)));

      if (input.dto.variants) {
        for (const variantDto of input.dto.variants) {
          if (variantDto.id) {
            try {
              await tx
                .update(productVariants)
                .set({
                  ...(variantDto.sku !== undefined ? { sku: variantDto.sku.trim() } : {}),
                  ...(variantDto.variantName !== undefined
                    ? { variantName: variantDto.variantName }
                    : {}),
                  ...(variantDto.sellingPriceMinor !== undefined
                    ? { sellingPriceMinor: variantDto.sellingPriceMinor }
                    : {}),
                  ...(variantDto.costPriceMinor !== undefined
                    ? { costPriceMinor: variantDto.costPriceMinor }
                    : {}),
                  ...(variantDto.lowStockThreshold !== undefined
                    ? { lowStockThreshold: variantDto.lowStockThreshold }
                    : {}),
                  ...(variantDto.isActive !== undefined ? { isActive: variantDto.isActive } : {}),
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(productVariants.tenantId, input.tenantId),
                    eq(productVariants.productId, input.productId),
                    eq(productVariants.id, variantDto.id),
                    isNull(productVariants.deletedAt),
                  ),
                );
            } catch (err) {
              if (isUniqueViolation(err)) {
                throw new DomainException(
                  'DUPLICATE_RESOURCE',
                  `SKU "${variantDto.sku ?? ''}" already exists in this workspace.`,
                );
              }
              throw err;
            }
          } else {
            if (!variantDto.sku || !variantDto.variantName || variantDto.sellingPriceMinor === undefined) {
              throw new DomainException(
                'VALIDATION_ERROR',
                'New variants require sku, variantName, and sellingPriceMinor.',
              );
            }
            try {
              await tx.insert(productVariants).values({
                tenantId: input.tenantId,
                productId: input.productId,
                sku: variantDto.sku.trim(),
                variantName: variantDto.variantName,
                sellingPriceMinor: variantDto.sellingPriceMinor,
                costPriceMinor: variantDto.costPriceMinor ?? null,
                stockQuantity: 0,
                lowStockThreshold: variantDto.lowStockThreshold ?? 5,
                isActive: variantDto.isActive ?? true,
              });
            } catch (err) {
              if (isUniqueViolation(err)) {
                throw new DomainException(
                  'DUPLICATE_RESOURCE',
                  `SKU "${variantDto.sku}" already exists in this workspace.`,
                );
              }
              throw err;
            }
          }
        }
      }

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'catalog.product_updated',
        entityType: 'product',
        entityId: input.productId,
        beforeData: { name: existing.name, isActive: existing.isActive },
        afterData: { name: input.dto.name ?? existing.name, isActive: input.dto.isActive ?? existing.isActive },
        ipAddress: input.ipAddress,
      });

      return this.fetchProductDetailInTx(tx, input.tenantId, input.productId, canReadCost);
    });
  }

  /**
   * Acquires row-level FOR UPDATE lock on variant stock, prevents negative balances,
   * appends immutable movement ledger row, and emits low-stock alert when crossing threshold.
   */
  async adjustStockInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      variantId: string;
      productId?: string;
      quantityDelta: number;
      movementType: InventoryMovementType;
      reason: string;
      actorUserId: string;
      referenceType?: string | null;
      referenceId?: string | null;
      ipAddress?: string | null;
      writeAudit?: boolean;
    },
  ): Promise<{ variant: typeof productVariants.$inferSelect; lowStockOutboxId: string | null }> {
    const lockedRows = await tx
      .select()
      .from(productVariants)
      .where(
        and(
          eq(productVariants.tenantId, input.tenantId),
          eq(productVariants.id, input.variantId),
          ...(input.productId ? [eq(productVariants.productId, input.productId)] : []),
          isNull(productVariants.deletedAt),
        ),
      )
      .for('update');

    const variant = lockedRows[0];
    if (!variant) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Product variant not found.');
    }

    const balanceAfter = variant.stockQuantity + input.quantityDelta;
    if (balanceAfter < 0) {
      throw new DomainException(
        'VALIDATION_ERROR',
        `INSUFFICIENT_STOCK: Variant SKU ${variant.sku} has ${variant.stockQuantity} in stock (requested change ${input.quantityDelta}).`,
        {
          fieldErrors: {
            quantityDelta: [
              `INSUFFICIENT_STOCK for SKU ${variant.sku}: available ${variant.stockQuantity}`,
            ],
          },
        },
      );
    }

    const [updated] = await tx
      .update(productVariants)
      .set({
        stockQuantity: balanceAfter,
        updatedAt: new Date(),
      })
      .where(and(eq(productVariants.tenantId, input.tenantId), eq(productVariants.id, variant.id)))
      .returning();

    if (!updated) {
      throw new Error('Failed to update variant stock');
    }

    await tx.insert(inventoryMovements).values({
      tenantId: input.tenantId,
      variantId: variant.id,
      movementType: input.movementType,
      quantityDelta: input.quantityDelta,
      balanceAfter,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      reason: input.reason,
      actorUserId: input.actorUserId,
    });

    if (input.writeAudit) {
      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        actorType: 'USER',
        action: 'catalog.stock_adjusted',
        entityType: 'product_variant',
        entityId: variant.id,
        beforeData: { stockQuantity: variant.stockQuantity },
        afterData: { stockQuantity: balanceAfter, movementType: input.movementType },
        reason: input.reason,
        ipAddress: input.ipAddress ?? null,
      });
    }

    let lowStockOutboxId: string | null = null;
    if (
      variant.stockQuantity > variant.lowStockThreshold &&
      balanceAfter <= variant.lowStockThreshold
    ) {
      lowStockOutboxId = await this.outboxService.writeInTx(tx, {
        tenantId: input.tenantId,
        aggregateType: 'product_variant',
        aggregateId: variant.id,
        eventName: 'catalog.low_stock',
        queueName: 'notifications',
        payload: {
          tenantId: input.tenantId,
          variantId: variant.id,
          sku: variant.sku,
          balanceAfter,
          lowStockThreshold: variant.lowStockThreshold,
        },
      });
    }

    return { variant: updated, lowStockOutboxId };
  }

  async adjustStock(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    productId: string;
    variantId: string;
    dto: AdjustStockDto;
    ipAddress: string | null;
  }): Promise<VariantDto> {
    const canReadCost = input.principal.effectivePermissions.has('catalog.products.cost_read');

    const { variant, lowStockOutboxId } = await this.tenantDb.withTenant(
      input.tenantId,
      (tx) =>
        this.adjustStockInTx(tx, {
          tenantId: input.tenantId,
          productId: input.productId,
          variantId: input.variantId,
          quantityDelta: input.dto.quantityDelta,
          movementType: 'MANUAL_ADJUST',
          reason: input.dto.reason,
          actorUserId: input.principal.userId,
          referenceType: 'manual_adjustment',
          ipAddress: input.ipAddress,
          writeAudit: true,
        }),
    );

    if (lowStockOutboxId) {
      await this.outboxService.notifyRelayBestEffort(lowStockOutboxId);
    }

    return this.toVariantDto(variant, canReadCost);
  }

  async listInventoryMovements(
    tenantId: string,
    query: InventoryMovementsQueryDto,
  ): Promise<PaginatedResult<InventoryMovementDto>> {
    const offset = (query.page - 1) * query.limit;

    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const filters = [eq(inventoryMovements.tenantId, tenantId)];
      if (query.variantId) {
        filters.push(eq(inventoryMovements.variantId, query.variantId));
      }
      if (query.movementType) {
        filters.push(eq(inventoryMovements.movementType, query.movementType));
      }
      if (query.from) {
        filters.push(gte(inventoryMovements.createdAt, new Date(query.from)));
      }
      if (query.to) {
        filters.push(lte(inventoryMovements.createdAt, new Date(query.to)));
      }
      if (query.search?.trim()) {
        const term = `%${query.search.trim()}%`;
        filters.push(
          or(
            ilike(productVariants.sku, term),
            ilike(products.name, term),
            ilike(inventoryMovements.reason, term),
          )!,
        );
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(inventoryMovements)
        .innerJoin(productVariants, eq(productVariants.id, inventoryMovements.variantId))
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(and(...filters));
      const count = countRow?.count ?? 0;

      const rows = await tx
        .select({
          id: inventoryMovements.id,
          tenantId: inventoryMovements.tenantId,
          variantId: inventoryMovements.variantId,
          sku: productVariants.sku,
          variantName: productVariants.variantName,
          productName: products.name,
          movementType: inventoryMovements.movementType,
          quantityDelta: inventoryMovements.quantityDelta,
          balanceAfter: inventoryMovements.balanceAfter,
          referenceType: inventoryMovements.referenceType,
          referenceId: inventoryMovements.referenceId,
          reason: inventoryMovements.reason,
          actorUserId: inventoryMovements.actorUserId,
          actorUserName: users.fullName,
          createdAt: inventoryMovements.createdAt,
        })
        .from(inventoryMovements)
        .innerJoin(productVariants, eq(productVariants.id, inventoryMovements.variantId))
        .innerJoin(products, eq(products.id, productVariants.productId))
        .leftJoin(users, eq(users.id, inventoryMovements.actorUserId))
        .where(and(...filters))
        .orderBy(desc(inventoryMovements.createdAt))
        .limit(query.limit)
        .offset(offset);

      const items: InventoryMovementDto[] = rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        variantId: r.variantId,
        sku: r.sku,
        variantName: r.variantName,
        productName: r.productName,
        movementType: r.movementType as InventoryMovementType,
        quantityDelta: r.quantityDelta,
        balanceAfter: r.balanceAfter,
        referenceType: r.referenceType,
        referenceId: r.referenceId,
        reason: r.reason,
        actorUserId: r.actorUserId,
        actorUserName: r.actorUserName ?? null,
        createdAt: r.createdAt.toISOString(),
      }));

      return new PaginatedResult(items, {
        type: 'offset',
        page: query.page,
        limit: query.limit,
        total: count ?? 0,
        totalPages: Math.max(1, Math.ceil((count ?? 0) / query.limit)),
      });
    });
  }

  async exportProductsCsv(input: {
    principal: AuthenticatedPrincipal;
    tenantId: string;
    ipAddress: string | null;
  }): Promise<string> {
    const canReadCost = input.principal.effectivePermissions.has('catalog.products.cost_read');

    return this.tenantDb.withTenant(input.tenantId, async (tx) => {
      const rows = await tx
        .select({
          productName: products.name,
          categoryName: productCategories.name,
          sku: productVariants.sku,
          variantName: productVariants.variantName,
          sellingPriceMinor: productVariants.sellingPriceMinor,
          costPriceMinor: productVariants.costPriceMinor,
          stockQuantity: productVariants.stockQuantity,
          lowStockThreshold: productVariants.lowStockThreshold,
          isActive: productVariants.isActive,
        })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(
          and(
            eq(productVariants.tenantId, input.tenantId),
            isNull(productVariants.deletedAt),
            isNull(products.deletedAt),
          ),
        )
        .orderBy(asc(products.name), asc(productVariants.sku));

      await this.auditService.record(tx, {
        tenantId: input.tenantId,
        actorUserId: input.principal.userId,
        actorType: 'USER',
        action: 'catalog.exported',
        entityType: 'product',
        afterData: { exportedRows: rows.length },
        ipAddress: input.ipAddress,
      });

      const headers = canReadCost
        ? [
            'product_name',
            'category_name',
            'sku',
            'variant_name',
            'selling_price_bdt',
            'cost_price_bdt',
            'stock_quantity',
            'low_stock_threshold',
            'is_active',
          ]
        : [
            'product_name',
            'category_name',
            'sku',
            'variant_name',
            'selling_price_bdt',
            'stock_quantity',
            'low_stock_threshold',
            'is_active',
          ];

      const csvRows = rows.map((r) => {
        const selling = formatBdtMinor(r.sellingPriceMinor, 'en').replace(/^৳\s*/, '').replace(/,/g, '');
        const cost =
          r.costPriceMinor !== null && r.costPriceMinor !== undefined
            ? formatBdtMinor(r.costPriceMinor, 'en').replace(/^৳\s*/, '').replace(/,/g, '')
            : '';
        return canReadCost
          ? [
              r.productName,
              r.categoryName ?? '',
              r.sku,
              r.variantName,
              selling,
              cost,
              r.stockQuantity,
              r.lowStockThreshold,
              r.isActive ? 'true' : 'false',
            ]
          : [
              r.productName,
              r.categoryName ?? '',
              r.sku,
              r.variantName,
              selling,
              r.stockQuantity,
              r.lowStockThreshold,
              r.isActive ? 'true' : 'false',
            ];
      });

      return serializeCsvRows(headers, csvRows);
    });
  }
}
