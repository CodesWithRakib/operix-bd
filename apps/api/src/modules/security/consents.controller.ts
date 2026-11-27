import { Body, Controller, Get, Inject, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ConsentsQuerySchema,
  type ConsentsQueryDto,
  CreateConsentSchema,
  type CreateConsentDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';
import { ConsentsService } from './consents.service.js';

@ApiTags('Security & Privacy')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: false })
@Controller('security/consents')
export class ConsentsController {
  constructor(@Inject(ConsentsService) private readonly consentsService: ConsentsService) {}

  @Get()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'List append-only consent records (API-152)' })
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ConsentsQuerySchema)) query: ConsentsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.consentsService.listConsents(
      principal,
      req.tenantContext?.tenantId ?? principal.activeTenantId,
      query,
    );
  }

  @Post()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'Append client/customer/visitor consent opt-in or revocation (API-152)' })
  async record(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateConsentSchema)) body: CreateConsentDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.consentsService.recordConsent({
      principal,
      tenantId: req.tenantContext?.tenantId ?? principal.activeTenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
