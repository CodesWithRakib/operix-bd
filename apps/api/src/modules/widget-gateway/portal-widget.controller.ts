import { Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_TENANT_ID } from '@operix/config';
import {
  UpdateWidgetConfigSchema,
  type UpdateWidgetConfigDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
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
import { WidgetGatewayService } from './widget-gateway.service.js';

@ApiTags('Website Live Chat Customizer')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('portal/widget-config')
export class PortalWidgetController {
  constructor(
    @Inject(WidgetGatewayService) private readonly widgetService: WidgetGatewayService,
  ) {}

  @Get()
  @RequirePermissions('channels.read')
  @ApiOperation({ summary: 'Get tenant Website Live Chat configuration & embed snippet (UI-074)' })
  async getConfig(@TenantContext() tenant: TenantContextData) {
    return this.widgetService.getTenantWidgetConfig(tenant.tenantId);
  }

  @Put()
  @RequirePermissions('channels.manage')
  @ApiOperation({ summary: 'Update Website Live Chat HTTPS origins, theme & greeting (API-050)' })
  async updateConfig(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(UpdateWidgetConfigSchema)) body: UpdateWidgetConfigDto,
    @Req() req: Request,
  ) {
    return this.widgetService.updateTenantWidgetConfig({
      tenantId: tenant.tenantId,
      actorUserId: principal.userId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
