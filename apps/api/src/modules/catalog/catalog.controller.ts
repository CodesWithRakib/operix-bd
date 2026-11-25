import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  type AdjustStockDto,
  AdjustStockSchema,
  type CategoriesQueryDto,
  CategoriesQuerySchema,
  type CreateCategoryDto,
  CreateCategorySchema,
  type CreateProductDto,
  CreateProductSchema,
  type InventoryMovementsQueryDto,
  InventoryMovementsQuerySchema,
  type ProductsQueryDto,
  ProductsQuerySchema,
  type UpdateProductDto,
  UpdateProductSchema,
} from '@operix/contracts';
import type { Request, Response } from 'express';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  CurrentUser,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { CatalogImportService } from './catalog-import.service.js';
import { CatalogService } from './catalog.service.js';
import { extractCsvUploadFromRequest } from './csv-request.util.js';

@ApiTags('Catalog & Inventory')
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller()
export class CatalogController {
  constructor(
    @Inject(CatalogService) private readonly catalogService: CatalogService,
    @Inject(CatalogImportService) private readonly importService: CatalogImportService,
  ) {}

  @Get('catalog/categories')
  @RequirePermissions('catalog.products.read')
  @ApiOperation({ summary: 'List tenant product categories (API-069)' })
  async listCategories(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(CategoriesQuerySchema)) query: CategoriesQueryDto,
  ) {
    return this.catalogService.listCategories(tenant.tenantId, query);
  }

  @Post('catalog/categories')
  @RequirePermissions('catalog.products.manage')
  @ApiOperation({ summary: 'Create product category with case-insensitive uniqueness (API-069)' })
  async createCategory(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateCategorySchema)) body: CreateCategoryDto,
    @Req() req: Request,
  ) {
    return this.catalogService.createCategory({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('products')
  @RequirePermissions('catalog.products.read')
  @ApiOperation({ summary: 'List paginated tenant products & variants (API-070)' })
  async listProducts(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(ProductsQuerySchema)) query: ProductsQueryDto,
  ) {
    return this.catalogService.listProducts(principal, tenant.tenantId, query);
  }

  @Get('products/export')
  @RequirePermissions('catalog.products.read')
  @ApiOperation({ summary: 'Export tenant product catalog CSV (API-077)' })
  async exportProducts(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const csv = await this.catalogService.exportProductsCsv({
      principal,
      tenantId: tenant.tenantId,
      ipAddress: req.ip || null,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="operix-products.csv"');
    res.status(200).send(`\uFEFF${csv}`);
  }

  @Post('products')
  @RequirePermissions('catalog.products.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create product with one or more SKU-unique variants (API-071)' })
  async createProduct(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateProductSchema)) body: CreateProductDto,
    @Req() req: Request,
  ) {
    return this.catalogService.createProduct({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('products/import')
  @RequirePermissions('catalog.products.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Bulk import products via CSV with error CSV report (API-076)' })
  async importProducts(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Req() req: Request,
  ) {
    const upload = await extractCsvUploadFromRequest(req);
    return this.importService.importProductsCsv({
      principal,
      tenantId: tenant.tenantId,
      csvContent: upload.csvContent,
      mode: upload.mode,
      ipAddress: req.ip || null,
    });
  }

  @Get('products/:productId')
  @RequirePermissions('catalog.products.read')
  @ApiOperation({ summary: 'Get product detail with variants (API-072)' })
  async getProductDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('productId', ParseUuidPipe) productId: string,
  ) {
    return this.catalogService.getProductDetail(principal, tenant.tenantId, productId);
  }

  @Patch('products/:productId')
  @RequirePermissions('catalog.products.manage')
  @ApiOperation({ summary: 'Update product & variants without altering past order snapshots (API-073)' })
  async updateProduct(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('productId', ParseUuidPipe) productId: string,
    @Body(new ZodValidationPipe(UpdateProductSchema)) body: UpdateProductDto,
    @Req() req: Request,
  ) {
    return this.catalogService.updateProduct({
      principal,
      tenantId: tenant.tenantId,
      productId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('products/:productId/variants/:variantId/adjust-stock')
  @RequirePermissions('catalog.inventory.adjust')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Perform locked stock adjustment & write immutable movement ledger (API-074)' })
  async adjustStock(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('productId', ParseUuidPipe) productId: string,
    @Param('variantId', ParseUuidPipe) variantId: string,
    @Body(new ZodValidationPipe(AdjustStockSchema)) body: AdjustStockDto,
    @Req() req: Request,
  ) {
    return this.catalogService.adjustStock({
      principal,
      tenantId: tenant.tenantId,
      productId,
      variantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('inventory/movements')
  @RequirePermissions('catalog.products.read')
  @ApiOperation({ summary: 'List append-only inventory movement ledger (API-075)' })
  async listInventoryMovements(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(InventoryMovementsQuerySchema)) query: InventoryMovementsQueryDto,
  ) {
    return this.catalogService.listInventoryMovements(tenant.tenantId, query);
  }
}
