import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermissionsCatalogQuerySchema,
  type PermissionsCatalogQueryDto,
  type RoleMatrixDto,
} from '@operix/contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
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
  async listPermissions(
    @Query(new ZodValidationPipe(PermissionsCatalogQuerySchema)) query: PermissionsCatalogQueryDto,
  ) {
    return this.accessControl.listPermissionsCatalog(query);
  }

  @Get('roles')
  @AllowPlatformOnly()
  @RequirePermissions('security.audit.read')
  @ApiOperation({ summary: 'List system roles and their default scope matrix' })
  async listRoleMatrix(): Promise<RoleMatrixDto[]> {
    return this.accessControl.listRoleMatrix();
  }
}
