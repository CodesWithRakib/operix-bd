import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  PaymentsQuerySchema,
  type PaymentsQueryDto,
  PresignAttachmentSchema,
  type PresignAttachmentDto,
  ReconcileManualPaymentSchema,
  type ReconcileManualPaymentDto,
  VerifyPaymentRedirectSchema,
  type VerifyPaymentRedirectDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import { StorageService } from '../../core/storage/storage.service.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  Public,
  RequireEntitlement,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('Finance & Billing')
@Controller('payments')
export class PaymentsController {
  constructor(
    @Inject(PaymentsService) private readonly paymentsService: PaymentsService,
    @Inject(StorageService) private readonly storageService: StorageService,
  ) {}

  @Public()
  @Post('webhooks/:provider')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Receive payment gateway IPN callback and execute mandatory server-to-server validation (API-129)',
  })
  async receivePaymentWebhook(
    @Param('provider') providerParam: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    const payload =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    return this.paymentsService.handleGatewayWebhook({
      providerParam,
      payload,
      ipAddress: req.ip || null,
    });
  }

  @Get()
  @ApiBearerAuth()
  @ApiHeader({ name: HEADER_TENANT_ID, required: false })
  @RequirePermissions('billing.payments.read')
  @RequireEntitlement({ allowDuringSuspendedBilling: true })
  @ApiOperation({ summary: 'List subscription payment records (API-130)' })
  async listPayments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(PaymentsQuerySchema)) query: PaymentsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.listPayments(
      principal,
      req.tenantContext?.tenantId ?? null,
      query,
    );
  }

  @Post('verify')
  @ApiBearerAuth()
  @ApiHeader({ name: HEADER_TENANT_ID, required: false })
  @RequirePermissions('billing.payments.read')
  @RequireEntitlement({ allowDuringSuspendedBilling: true })
  @ApiOperation({
    summary: 'Verify a payment return flow via server-to-server Order Validation API',
  })
  async verifyRedirectPayment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(VerifyPaymentRedirectSchema)) body: VerifyPaymentRedirectDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.verifyRedirectPayment({
      principal,
      tenantContextId: req.tenantContext?.tenantId ?? null,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('reconcile')
  @ApiBearerAuth()
  @AllowPlatformOnly()
  @RequirePermissions('billing.payments.reconcile')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Reconcile manual bKash/Nagad/Bank payment proof against invoice (API-130)' })
  async reconcileManualPayment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(ReconcileManualPaymentSchema)) body: ReconcileManualPaymentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.reconcileManualPayment({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('proof-presign')
  @ApiBearerAuth()
  @ApiHeader({ name: HEADER_TENANT_ID, required: false })
  @RequirePermissions('billing.payments.read')
  @ApiOperation({ summary: 'Presign upload URL for manual bank/MFS transfer receipt proof' })
  async presignProof(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(PresignAttachmentSchema)) body: PresignAttachmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const tenantId = req.tenantContext?.tenantId ?? principal.activeTenantId;
    if (!tenantId) {
      throw new DomainException('TENANT_SCOPE_VIOLATION', 'Active tenant context required.');
    }
    return this.storageService.createPresignedUpload({
      tenantId,
      fileName: body.fileName,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      folder: 'invoices',
    });
  }
}
