import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  type BulkBookShipmentsDto,
  BulkBookShipmentsSchema,
  type CancelShipmentDto,
  CancelShipmentSchema,
  type CourierAreasQueryDto,
  CourierAreasQuerySchema,
  type CourierSettlementsQueryDto,
  CourierSettlementsQuerySchema,
  type CreateCourierAccountDto,
  CreateCourierAccountSchema,
  type CreatePickupStoreDto,
  CreatePickupStoreSchema,
  type CreateShipmentDto,
  CreateShipmentSchema,
  type RecordSettlementDto,
  RecordSettlementSchema,
  type RecordShipmentManualEventDto,
  RecordShipmentManualEventSchema,
  type ShipmentsQueryDto,
  ShipmentsQuerySchema,
  type ShipmentTrackingQueryDto,
  ShipmentTrackingQuerySchema,
  type UpdateCourierAccountDto,
  UpdateCourierAccountSchema,
} from '@operix/contracts';
import type { Request } from 'express';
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
import { CourierService } from './courier.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { SettlementsService } from './settlements.service.js';

@ApiTags('Courier & Shipments')
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller()
export class CourierController {
  constructor(
    @Inject(CourierService) private readonly courierService: CourierService,
    @Inject(ReconciliationService) private readonly reconciliationService: ReconciliationService,
    @Inject(SettlementsService) private readonly settlementsService: SettlementsService,
  ) {}

  @Get('couriers/providers')
  @RequirePermissions('courier.shipments.read')
  @ApiOperation({ summary: 'List supported BD courier providers and capabilities (API-091)' })
  async listProviders() {
    return this.courierService.listProviders();
  }

  @Get('couriers/accounts')
  @RequirePermissions('courier.shipments.read')
  @ApiOperation({ summary: 'List tenant courier accounts without decrypted secrets (API-091)' })
  async listAccounts(@TenantContext() tenant: TenantContextData) {
    return this.courierService.listAccounts(tenant.tenantId);
  }

  @Post('couriers/accounts')
  @RequirePermissions('courier.accounts.manage')
  @ApiOperation({ summary: 'Configure encrypted courier account and optional pickup store (API-092)' })
  async createAccount(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateCourierAccountSchema)) dto: CreateCourierAccountDto,
    @Req() req: Request,
  ) {
    return this.courierService.saveAccount({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Patch('couriers/accounts/:accountId')
  @RequirePermissions('courier.accounts.manage')
  @ApiOperation({ summary: 'Update courier account status, label, or rotated credentials (API-092)' })
  async updateAccount(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('accountId', ParseUuidPipe) accountId: string,
    @Body(new ZodValidationPipe(UpdateCourierAccountSchema)) dto: UpdateCourierAccountDto,
    @Req() req: Request,
  ) {
    return this.courierService.updateAccount({
      principal,
      tenantId: tenant.tenantId,
      accountId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('couriers/accounts/:accountId/pickup-stores')
  @RequirePermissions('courier.accounts.manage')
  @ApiOperation({ summary: 'Add pickup warehouse/store mapping to a courier account (API-092)' })
  async addPickupStore(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('accountId', ParseUuidPipe) accountId: string,
    @Body(new ZodValidationPipe(CreatePickupStoreSchema)) dto: CreatePickupStoreDto,
    @Req() req: Request,
  ) {
    return this.courierService.addPickupStore({
      principal,
      tenantId: tenant.tenantId,
      accountId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Get('couriers/accounts/:accountId/areas')
  @RequirePermissions('courier.shipments.read')
  @ApiOperation({ summary: 'List or search delivery areas supported by courier account (API-093)' })
  async listAreas(
    @TenantContext() tenant: TenantContextData,
    @Param('accountId', ParseUuidPipe) accountId: string,
    @Query(new ZodValidationPipe(CourierAreasQuerySchema)) query: CourierAreasQueryDto,
  ) {
    return this.courierService.listAreas({
      tenantId: tenant.tenantId,
      accountId,
      search: query.search,
    });
  }

  @Get('couriers/settlements')
  @RequirePermissions('courier.settlements.reconcile')
  @ApiOperation({ summary: 'List courier COD settlements and fee deductions (API-100)' })
  async listSettlements(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(CourierSettlementsQuerySchema)) query: CourierSettlementsQueryDto,
  ) {
    return this.settlementsService.listSettlements(tenant.tenantId, query);
  }

  @Post('couriers/settlements')
  @RequirePermissions('courier.settlements.reconcile')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Record immutable courier COD settlement batch/entry (API-100)' })
  async recordSettlement(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(RecordSettlementSchema)) dto: RecordSettlementDto,
    @Req() req: Request,
  ) {
    return this.settlementsService.recordSettlement({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Get('shipments')
  @RequirePermissions('courier.shipments.read')
  @ApiOperation({ summary: 'List tenant shipments filterable by status and UNKNOWN flags (API-094)' })
  async listShipments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(ShipmentsQuerySchema)) query: ShipmentsQueryDto,
  ) {
    return this.courierService.listShipments(principal, tenant.tenantId, query);
  }

  @Post('shipments')
  @RequirePermissions('courier.shipments.book')
  @RequireEntitlement({ featureKey: 'courier.booking' })
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Book single courier shipment with Redis lock & UNKNOWN timeout handling (API-095)' })
  async createShipment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateShipmentSchema)) dto: CreateShipmentDto,
    @Headers(HEADER_IDEMPOTENCY_KEY) idempotencyKey: string | undefined,
    @Req() req: Request,
  ) {
    return this.courierService.bookSingle({
      principal,
      tenantId: tenant.tenantId,
      dto,
      idempotencyKey,
      ipAddress: req.ip || null,
    });
  }

  @Post('shipments/bulk-book')
  @RequirePermissions('courier.shipments.book')
  @RequireEntitlement({ featureKey: 'courier.booking' })
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Preflight-validate bulk order shipment booking and queue accepted jobs (API-096)' })
  async bulkBookShipments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(BulkBookShipmentsSchema)) dto: BulkBookShipmentsDto,
    @Req() req: Request,
  ) {
    return this.courierService.bulkBook({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Get('shipments/:shipmentId/tracking')
  @RequirePermissions('courier.shipments.read')
  @ApiOperation({ summary: 'Get shipment tracking events with optional live provider sync (API-097)' })
  async getTracking(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('shipmentId', ParseUuidPipe) shipmentId: string,
    @Query(new ZodValidationPipe(ShipmentTrackingQuerySchema)) query: ShipmentTrackingQueryDto,
  ) {
    return this.courierService.getTracking({
      principal,
      tenantId: tenant.tenantId,
      shipmentId,
      query,
    });
  }

  @Post('shipments/:shipmentId/manual-event')
  @RequirePermissions('courier.shipments.book')
  @ApiOperation({ summary: 'Record manual rider/tracking progression event on a shipment' })
  async recordManualEvent(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('shipmentId', ParseUuidPipe) shipmentId: string,
    @Body(new ZodValidationPipe(RecordShipmentManualEventSchema)) dto: RecordShipmentManualEventDto,
    @Req() req: Request,
  ) {
    return this.courierService.recordManualEvent({
      principal,
      tenantId: tenant.tenantId,
      shipmentId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('shipments/:shipmentId/reconcile')
  @RequirePermissions('courier.shipments.book')
  @ApiOperation({ summary: 'Reconcile UNKNOWN timeout shipment against provider by invoice ID (API-098)' })
  async reconcileShipment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('shipmentId', ParseUuidPipe) shipmentId: string,
    @Req() req: Request,
  ) {
    return this.reconciliationService.reconcileShipment({
      principal,
      tenantId: tenant.tenantId,
      shipmentId,
      ipAddress: req.ip || null,
    });
  }

  @Post('shipments/:shipmentId/cancel')
  @RequirePermissions('courier.shipments.cancel')
  @ApiOperation({ summary: 'Cancel pre-pickup shipment or flag post-pickup manual courier check (API-099)' })
  async cancelShipment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('shipmentId', ParseUuidPipe) shipmentId: string,
    @Body(new ZodValidationPipe(CancelShipmentSchema)) dto: CancelShipmentDto,
    @Req() req: Request,
  ) {
    return this.courierService.cancelShipment({
      principal,
      tenantId: tenant.tenantId,
      shipmentId,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
