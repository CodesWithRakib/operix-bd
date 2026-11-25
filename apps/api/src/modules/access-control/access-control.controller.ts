import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PermissionCatalogDto, RoleMatrixDto } from '@operix/contracts';
import { AccessControlService } from './access-control.service.js';
import { AllowPlatformOnly, RequirePermissions } from './auth.decorators.js';

@ApiTags('Access Control')
@ApiBearerAuth()
@Controller('access-control')
export class AccessControlController {
  constructor(@Inject(AccessControlService) private readonly accessControl: AccessControlService) {}

  @Get('permissions')
  @AllowPlatformOnly()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'List canonical PERM-001..105 permission catalogue' })
  async listPermissions(): Promise<PermissionCatalogDto[]> {
    return this.accessControl.listPermissionsCatalog();
  }

  @Get('roles')
  @AllowPlatformOnly()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'List system roles and their default scope matrix' })
  async listRoleMatrix(): Promise<RoleMatrixDto[]> {
    return this.accessControl.listRoleMatrix();
  }
}
