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
  type AddOrderNoteDto,
  AddOrderNoteSchema,
  type ApproveCancelOrderDto,
  ApproveCancelOrderSchema,
  type CancelOrderRequestDto,
  CancelOrderRequestSchema,
  type CreateOrderDto,
  CreateOrderSchema,
  type OrdersQueryDto,
  OrdersQuerySchema,
  type TransitionOrderStatusDto,
  TransitionOrderStatusSchema,
  type UpdateOrderDto,
  UpdateOrderSchema,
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
  RequireEntitlement,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { extractCsvUploadFromRequest } from '../catalog/csv-request.util.js';
import { OrderImportService } from './order-import.service.js';
import { OrdersService } from './orders.service.js';

@ApiTags('Orders & Fulfillment')
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('orders')
export class OrdersController {
  constructor(
    @Inject(OrdersService) private readonly ordersService: OrdersService,
    @Inject(OrderImportService) private readonly importService: OrderImportService,
  ) {}

  @Get()
  @RequirePermissions('orders.read')
  @ApiOperation({ summary: 'List paginated tenant orders within caller scope (API-078)' })
  async listOrders(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(OrdersQuerySchema)) query: OrdersQueryDto,
  ) {
    return this.ordersService.listOrders(principal, tenant.tenantId, query);
  }

  @Get('export')
  @RequirePermissions('orders.export')
  @ApiOperation({ summary: 'Export tenant orders CSV within scope (API-047)' })
  async exportOrders(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const csv = await this.ordersService.exportOrdersCsv({
      principal,
      tenantId: tenant.tenantId,
      ipAddress: req.ip || null,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="operix-orders.csv"');
    res.status(200).send(`\uFEFF${csv}`);
  }

  @Post()
  @RequirePermissions('orders.create')
  @RequireEntitlement({ quotaMetric: 'ORDERS' })
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary:
      'Create order with server-authoritative BDT poysha pricing, snapshots & FOR UPDATE stock reserve (API-079)',
  })
  async createOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateOrderSchema)) body: CreateOrderDto,
    @Req() req: Request,
  ) {
    return this.ordersService.createOrder({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('import')
  @RequirePermissions('orders.create')
  @RequireEntitlement({ quotaMetric: 'ORDERS' })
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Bulk import orders from CSV with downloadable error CSV (API-080)' })
  async importOrders(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Req() req: Request,
  ) {
    const upload = await extractCsvUploadFromRequest(req);
    return this.importService.importOrdersCsv({
      principal,
      tenantId: tenant.tenantId,
      csvContent: upload.csvContent,
      mode: upload.mode,
      ipAddress: req.ip || null,
    });
  }

  @Get(':orderId')
  @RequirePermissions('orders.read')
  @ApiOperation({ summary: 'Get order detail with immutable snapshots, timeline & notes (API-081)' })
  async getOrderDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('orderId', ParseUuidPipe) orderId: string,
  ) {
    return this.ordersService.getOrderDetail(principal, tenant.tenantId, orderId);
  }

  @Patch(':orderId')
  @RequirePermissions('orders.update')
  @ApiOperation({
    summary: 'Update shipping address, discount, delivery fee, or notes on editable orders (API-082)',
  })
  async updateOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('orderId', ParseUuidPipe) orderId: string,
    @Body(new ZodValidationPipe(UpdateOrderSchema)) body: UpdateOrderDto,
    @Req() req: Request,
  ) {
    return this.ordersService.updateOrder({
      principal,
      tenantId: tenant.tenantId,
      orderId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':orderId/status')
  @RequirePermissions('orders.update')
  @ApiOperation({ summary: 'Transition order state along validated finite-state graph (API-083)' })
  async transitionStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('orderId', ParseUuidPipe) orderId: string,
    @Body(new ZodValidationPipe(TransitionOrderStatusSchema)) body: TransitionOrderStatusDto,
    @Req() req: Request,
  ) {
    return this.ordersService.transitionStatus({
      principal,
      tenantId: tenant.tenantId,
      orderId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':orderId/cancel-request')
  @RequirePermissions('orders.cancel.request')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Request order cancellation (immediate or threshold-gated HIGH_VALUE_CANCEL approval) (API-084)',
  })
  async requestCancel(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('orderId', ParseUuidPipe) orderId: string,
    @Body(new ZodValidationPipe(CancelOrderRequestSchema)) body: CancelOrderRequestDto,
    @Req() req: Request,
  ) {
    return this.ordersService.requestCancel({
      principal,
      tenantId: tenant.tenantId,
      orderId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':orderId/cancel-approve')
  @RequirePermissions('orders.cancel.approve')
  @ApiOperation({
    summary: 'Approve or reject pending high-value order cancellation & release reserved stock (API-085)',
  })
  async approveCancel(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('orderId', ParseUuidPipe) orderId: string,
    @Body(new ZodValidationPipe(ApproveCancelOrderSchema)) body: ApproveCancelOrderDto,
    @Req() req: Request,
  ) {
    return this.ordersService.approveCancel({
      principal,
      tenantId: tenant.tenantId,
      orderId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':orderId/notes')
  @RequirePermissions('orders.update')
  @ApiOperation({ summary: 'Append client-visible or internal order note (API-086)' })
  async addNote(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('orderId', ParseUuidPipe) orderId: string,
    @Body(new ZodValidationPipe(AddOrderNoteSchema)) body: AddOrderNoteDto,
    @Req() req: Request,
  ) {
    return this.ordersService.addNote({
      principal,
      tenantId: tenant.tenantId,
      orderId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
