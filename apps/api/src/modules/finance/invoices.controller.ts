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
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  CreateAdjustmentSchema,
  type CreateAdjustmentDto,
  CreateInvoiceSchema,
  type CreateInvoiceDto,
  InitiatePaymentSchema,
  type InitiatePaymentDto,
  InvoicesQuerySchema,
  type InvoicesQueryDto,
  UpdateInvoiceDraftSchema,
  type UpdateInvoiceDraftDto,
} from '@operix/contracts';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequireEntitlement,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { InvoicesService } from './invoices.service.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('Finance & Billing')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: false })
@Controller('invoices')
export class InvoicesController {
  constructor(
    @Inject(InvoicesService) private readonly invoicesService: InvoicesService,
    @Inject(PaymentsService) private readonly paymentsService: PaymentsService,
  ) {}

  @Get()
  @RequirePermissions('billing.invoices.read')
  @RequireEntitlement({ allowDuringSuspendedBilling: true })
  @ApiOperation({ summary: 'List subscription and SaaS invoices (API-125)' })
  async listInvoices(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(InvoicesQuerySchema)) query: InvoicesQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.invoicesService.listInvoices(
      principal,
      req.tenantContext?.tenantId ?? null,
      query,
    );
  }

  @Get('approvers')
  @AllowPlatformOnly()
  @RequirePermissions('billing.invoices.issue')
  @ApiOperation({ summary: 'List eligible distinct platform finance approvers for maker-checker adjustments' })
  async listApprovers(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.invoicesService.listFinanceApprovers(principal.userId);
  }

  @Get(':id')
  @RequirePermissions('billing.invoices.read')
  @RequireEntitlement({ allowDuringSuspendedBilling: true })
  @ApiOperation({ summary: 'Get invoice details, line items, adjustments, and signed PDF URL (API-125)' })
  async getInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUuidPipe) invoiceId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.invoicesService.getInvoice(
      principal,
      req.tenantContext?.tenantId ?? null,
      invoiceId,
    );
  }

  @Post()
  @AllowPlatformOnly()
  @RequirePermissions('billing.invoices.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create a draft SaaS invoice in BDT minor units (API-125)' })
  async createInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateInvoiceSchema)) body: CreateInvoiceDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.invoicesService.createInvoice({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':id')
  @AllowPlatformOnly()
  @RequirePermissions('billing.invoices.create')
  @ApiOperation({ summary: 'Update a DRAFT invoice; rejects ISSUED invoices cleanly (API-125)' })
  async updateDraftInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUuidPipe) invoiceId: string,
    @Body(new ZodValidationPipe(UpdateInvoiceDraftSchema)) body: UpdateInvoiceDraftDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.invoicesService.updateDraftInvoice({
      principal,
      invoiceId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':invoiceId/issue')
  @AllowPlatformOnly()
  @RequirePermissions('billing.invoices.issue')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Lock invoice as ISSUED, render PDF to storage, and emit notification (API-126)' })
  async issueInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('invoiceId', ParseUuidPipe) invoiceId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.invoicesService.issueInvoice({
      principal,
      invoiceId,
      ipAddress: req.ip || null,
    });
  }

  @Post(':invoiceId/adjustments')
  @AllowPlatformOnly()
  @RequirePermissions('billing.invoices.issue')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Record maker-checker Credit/Debit Note or Waiver against an issued invoice (API-127)' })
  async createAdjustment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('invoiceId', ParseUuidPipe) invoiceId: string,
    @Body(new ZodValidationPipe(CreateAdjustmentSchema)) body: CreateAdjustmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.invoicesService.createAdjustment({
      principal,
      invoiceId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':invoiceId/pay')
  @RequirePermissions('billing.invoices.read')
  @RequireEntitlement({ allowDuringSuspendedBilling: true })
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary:
      'Initialize subscription invoice payment session (permits SUSPENDED self-cure billing) (API-128)',
  })
  async initiatePayment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('invoiceId', ParseUuidPipe) invoiceId: string,
    @Body(new ZodValidationPipe(InitiatePaymentSchema)) body: InitiatePaymentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.initiatePayment({
      principal,
      tenantContextId: req.tenantContext?.tenantId ?? null,
      invoiceId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
