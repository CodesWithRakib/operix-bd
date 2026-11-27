import { Body, Controller, Get, Inject, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermissionsCatalogQuerySchema,
  type PermissionsCatalogQueryDto,
  type RoleMatrixDto,
  UpdateRolePermissionsSchema,
  type UpdateRolePermissionsDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AccessControlService } from './access-control.service.js';
import type { AuthenticatedPrincipal } from './access-control.types.js';
import { AllowPlatformOnly, CurrentUser, RequirePermissions } from './auth.decorators.js';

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

  @Patch('roles/:roleId/permissions')
  @AllowPlatformOnly()
  @RequirePermissions('platform.users.manage')
  @ApiOperation({ summary: 'Update role permission grants, invalidate cache, and push realtime updates' })
  async updateRolePermissions(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('roleId') roleId: string,
    @Body(new ZodValidationPipe(UpdateRolePermissionsSchema)) body: UpdateRolePermissionsDto,
    @Req() req: Request,
  ): Promise<RoleMatrixDto> {
    return this.accessControl.updateRolePermissions({
      principal,
      roleId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
