import { Body, Controller, Get, Inject, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  OverrideSlaSchema,
  type OverrideSlaDto,
  SlaEventsQuerySchema,
  type SlaEventsQueryDto,
  UpsertSlaPolicySchema,
  type UpsertSlaPolicyDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { SlaClockService } from './sla-clock.service.js';

function requireTenantId(req: AuthenticatedRequest): string {
  const tenantId = req.tenantContext?.tenantId;
  if (!tenantId) {
    throw new DomainException(
      'TENANT_SCOPE_VIOLATION',
      'Active client workspace header (X-Tenant-Id) is required.',
    );
  }
  return tenantId;
}

@ApiTags('SLA Policies & Monitoring')
@ApiBearerAuth()
@AllowPlatformOnly()
@ApiHeader({ name: 'X-Tenant-Id', required: true })
@Controller('sla')
export class SlaController {
  constructor(@Inject(SlaClockService) private readonly slaClockService: SlaClockService) {}

  @Get('policies')
  @RequirePermissions('sla.policies.manage')
  @ApiOperation({ summary: 'List tenant SLA target policies (API-121)' })
  async listPolicies(@Req() req: AuthenticatedRequest) {
    return this.slaClockService.listPolicies(requireTenantId(req));
  }

  @Put('policies')
  @RequirePermissions('sla.policies.manage')
  @ApiOperation({ summary: 'Create or update tenant SLA target policy (API-121)' })
  async upsertPolicy(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(UpsertSlaPolicySchema)) body: UpsertSlaPolicyDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.slaClockService.upsertPolicy({
      principal,
      tenantId: requireTenantId(req),
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }

  @Get('monitor')
  @RequirePermissions('sla.policies.manage')
  @ApiOperation({ summary: 'Recompute live business-hours SLA clocks & breach statuses (UI-042)' })
  async listMonitorStatus(@Req() req: AuthenticatedRequest) {
    return this.slaClockService.listMonitorStatus(requireTenantId(req));
  }

  @Get('events')
  @RequirePermissions('sla.policies.manage')
  @ApiOperation({ summary: 'List immutable append-only SLA events (API-154)' })
  async listEvents(
    @Req() req: AuthenticatedRequest,
    @Query(new ZodValidationPipe(SlaEventsQuerySchema)) query: SlaEventsQueryDto,
  ) {
    return this.slaClockService.listEvents(requireTenantId(req), query);
  }

  @Post('events/override')
  @RequirePermissions('sla.policies.manage')
  @ApiOperation({ summary: 'Pause, resume, or override SLA clock with >=10 char reason (API-154)' })
  async overrideEvent(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(OverrideSlaSchema)) body: OverrideSlaDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.slaClockService.overrideSlaEvent({
      principal,
      tenantId: requireTenantId(req),
      dto: body,
      ipAddress: req.ip ?? null,
    });
  }
}
