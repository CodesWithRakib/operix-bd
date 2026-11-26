import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  DecideApprovalSchema,
  type DecideApprovalDto,
  PortalApprovalsQuerySchema,
  type PortalApprovalsQueryDto,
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
import { PortalApprovalsService } from './portal-approvals.service.js';

@ApiTags('Client Portal Approvals')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('portal/approvals')
export class PortalApprovalsController {
  constructor(
    @Inject(PortalApprovalsService) private readonly approvalsService: PortalApprovalsService,
  ) {}

  @Get('summary')
  @RequirePermissions('portal.approvals.decide')
  @ApiOperation({ summary: 'Get pending/decided client approvals summary counts' })
  async getSummary(@TenantContext() tenant: TenantContextData) {
    return this.approvalsService.getSummary(tenant.tenantId);
  }

  @Get()
  @RequirePermissions('portal.approvals.decide')
  @ApiOperation({ summary: 'List tenant client approvals queue (API-139)' })
  async listApprovals(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(PortalApprovalsQuerySchema)) query: PortalApprovalsQueryDto,
  ) {
    return this.approvalsService.listApprovals(tenant.tenantId, query);
  }

  @Post(':approvalId/decide')
  @RequirePermissions('portal.approvals.decide')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({
    summary: 'Approve or reject a pending client approval and dispatch downstream action (API-139)',
  })
  async decideApproval(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('approvalId', ParseUuidPipe) approvalId: string,
    @Body(new ZodValidationPipe(DecideApprovalSchema)) body: DecideApprovalDto,
    @Req() req: Request,
  ) {
    return this.approvalsService.decideApproval({
      principal,
      tenantId: tenant.tenantId,
      approvalId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
