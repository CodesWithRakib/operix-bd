import { Global, Module } from '@nestjs/common';
import { EntitlementGuard } from '../../common/guards/entitlement.guard.js';
import { TenantMembershipGuard } from '../../common/guards/tenant-membership.guard.js';
import { TokenService } from '../auth/token.service.js';
import { AccessControlController } from './access-control.controller.js';
import { AccessControlService } from './access-control.service.js';
import { CsrfGuard } from './guards/csrf.guard.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { PermissionGuard } from './guards/permission.guard.js';

@Global()
@Module({
  controllers: [AccessControlController],
  providers: [
    AccessControlService,
    TokenService,
    JwtAuthGuard,
    CsrfGuard,
    TenantMembershipGuard,
    PermissionGuard,
    EntitlementGuard,
  ],
  exports: [
    AccessControlService,
    TokenService,
    JwtAuthGuard,
    CsrfGuard,
    TenantMembershipGuard,
    PermissionGuard,
    EntitlementGuard,
  ],
})
export class AccessControlModule {}
