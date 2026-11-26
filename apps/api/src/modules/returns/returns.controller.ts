import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  type ApproveRefundDto,
  ApproveRefundSchema,
  type CreateExchangeOrderDto,
  CreateExchangeOrderSchema,
  type CreateRefundDto,
  CreateRefundSchema,
  type CreateReturnDto,
  CreateReturnSchema,
  type DecideReturnDto,
  DecideReturnSchema,
  type ExecuteRefundDto,
  ExecuteRefundSchema,
  type PresignReturnEvidenceDto,
  PresignReturnEvidenceSchema,
  type ReceiveReturnDto,
  ReceiveReturnSchema,
  type ReturnsQueryDto,
  ReturnsQuerySchema,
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
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { RefundsService } from './refunds.service.js';
import { ReturnsService } from './returns.service.js';

@ApiTags('Returns, Refunds & Exchanges')
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller()
export class ReturnsController {
  constructor(
    @Inject(ReturnsService) private readonly returnsService: ReturnsService,
    @Inject(RefundsService) private readonly refundsService: RefundsService,
  ) {}

  @Post('returns/evidences/presign')
  @RequirePermissions('returns.create')
  @ApiOperation({ summary: 'Issue presigned upload URL for return damage photo evidence' })
  async presignEvidence(
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(PresignReturnEvidenceSchema)) dto: PresignReturnEvidenceDto,
  ) {
    return this.returnsService.presignEvidence({ tenantId: tenant.tenantId, dto });
  }

  @Get('returns')
  @RequirePermissions('returns.read')
  @ApiOperation({ summary: 'List tenant returns and exchange requests (API-101)' })
  async listReturns(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(ReturnsQuerySchema)) query: ReturnsQueryDto,
  ) {
    return this.returnsService.listReturns(principal, tenant.tenantId, query);
  }

  @Post('returns')
  @RequirePermissions('returns.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Create return or exchange request enforcing remaining returnable quantity (API-102)',
  })
  async createReturn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateReturnSchema)) dto: CreateReturnDto,
    @Req() req: Request,
  ) {
    return this.returnsService.createReturn({
      principal,
      tenantId: tenant.tenantId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Get('returns/:returnId')
  @RequirePermissions('returns.read')
  @ApiOperation({
    summary: 'Get return detail with signed 15m evidence URLs, approvals, and refunds (API-103)',
  })
  async getReturn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('returnId', ParseUuidPipe) returnId: string,
  ) {
    return this.returnsService.getReturnDetail(principal, tenant.tenantId, returnId);
  }

  @Post('returns/:returnId/approve')
  @RequirePermissions('returns.approve')
  @ApiOperation({ summary: 'Approve REQUESTED return or exchange request (API-104)' })
  async approveReturn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('returnId', ParseUuidPipe) returnId: string,
    @Body(new ZodValidationPipe(DecideReturnSchema)) dto: DecideReturnDto,
    @Req() req: Request,
  ) {
    return this.returnsService.decideReturn({
      principal,
      tenantId: tenant.tenantId,
      returnId,
      decision: 'APPROVED',
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('returns/:returnId/reject')
  @RequirePermissions('returns.approve')
  @ApiOperation({ summary: 'Reject REQUESTED return or exchange request (API-104)' })
  async rejectReturn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('returnId', ParseUuidPipe) returnId: string,
    @Body(new ZodValidationPipe(DecideReturnSchema)) dto: DecideReturnDto,
    @Req() req: Request,
  ) {
    return this.returnsService.decideReturn({
      principal,
      tenantId: tenant.tenantId,
      returnId,
      decision: 'REJECTED',
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('returns/:returnId/receive')
  @RequirePermissions('returns.approve')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Record warehouse receipt inspection and atomically restock approved variants (API-105)',
  })
  async receiveReturn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('returnId', ParseUuidPipe) returnId: string,
    @Body(new ZodValidationPipe(ReceiveReturnSchema)) dto: ReceiveReturnDto,
    @Req() req: Request,
  ) {
    return this.returnsService.receiveReturn({
      principal,
      tenantId: tenant.tenantId,
      returnId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('returns/:returnId/exchange')
  @RequirePermissions('returns.approve')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Create linked replacement exchange order atomically from approved return (API-108)',
  })
  async createExchange(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('returnId', ParseUuidPipe) returnId: string,
    @Body(new ZodValidationPipe(CreateExchangeOrderSchema)) dto: CreateExchangeOrderDto,
    @Req() req: Request,
  ) {
    return this.returnsService.createExchangeOrder({
      principal,
      tenantId: tenant.tenantId,
      returnId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('returns/:returnId/refunds')
  @RequirePermissions('returns.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Request server-calculated refund (caps unpaid RTO at 0 BDT unless overridden) (API-106)',
  })
  async requestRefund(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('returnId', ParseUuidPipe) returnId: string,
    @Body(new ZodValidationPipe(CreateRefundSchema)) dto: CreateRefundDto,
    @Req() req: Request,
  ) {
    return this.refundsService.requestRefund({
      principal,
      tenantId: tenant.tenantId,
      returnId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('refunds/:refundId/approve')
  @RequirePermissions('refunds.approve')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Approve pending refund with strict maker-checker requester separation (API-107)',
  })
  async approveRefund(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('refundId', ParseUuidPipe) refundId: string,
    @Body(new ZodValidationPipe(ApproveRefundSchema)) dto: ApproveRefundDto,
    @Req() req: Request,
  ) {
    return this.refundsService.approveRefund({
      principal,
      tenantId: tenant.tenantId,
      refundId,
      dto,
      ipAddress: req.ip || null,
    });
  }

  @Post('refunds/:refundId/execute')
  @RequirePermissions('refunds.execute')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Execute approved refund payout with maker-checker & client approval gate (API-107)',
  })
  async executeRefund(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('refundId', ParseUuidPipe) refundId: string,
    @Body(new ZodValidationPipe(ExecuteRefundSchema)) dto: ExecuteRefundDto,
    @Req() req: Request,
  ) {
    return this.refundsService.executeRefund({
      principal,
      tenantId: tenant.tenantId,
      refundId,
      dto,
      ipAddress: req.ip || null,
    });
  }
}
