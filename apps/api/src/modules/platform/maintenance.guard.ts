import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import { integrationConfigs } from '../../core/database/schema/index.js';
import { TenantDbService } from '../../core/database/tenant-db.service.js';
import type { AuthenticatedRequest } from '../access-control/access-control.types.js';
import { IS_PUBLIC_KEY } from '../access-control/auth.decorators.js';
import { FeatureFlagsService } from './feature-flags.service.js';

const SAFE_READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT_PATH_RE = /^(?:\/api\/v\d+)?\/(?:health|auth|admin|platform)(?:\/|$)/i;

@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(FeatureFlagsService) private readonly featureFlagsService: FeatureFlagsService,
    @Inject(TenantDbService) private readonly tenantDb: TenantDbService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest & { url?: string; originalUrl?: string }>();

    if (SAFE_READ_METHODS.has((req.method ?? 'GET').toUpperCase())) {
      return true;
    }

    const rawUrl = req.originalUrl ?? req.url ?? '';
    const pathOnly = rawUrl.split('?')[0] ?? '';
    if (EXEMPT_PATH_RE.test(pathOnly)) {
      return true;
    }

    const principal = req.user;
    if (
      principal?.roles?.some(
        (r) => r.roleCode === 'PLATFORM_OWNER' || r.roleCode === 'PLATFORM_ADMIN',
      )
    ) {
      return true;
    }

    const activeTenantId = req.tenantContext?.tenantId ?? principal?.activeTenantId ?? null;
    const maintenanceEnabled = await this.featureFlagsService.isEnabled(
      'maintenance_mode',
      activeTenantId,
    );
    if (!maintenanceEnabled) {
      return true;
    }

    let maintenanceMessage =
      'Operix BD is currently undergoing scheduled maintenance. Please try again shortly.';
    try {
      const [row] = await this.tenantDb.withSystemBypass((tx) =>
        tx
          .select({ configJson: integrationConfigs.configJson })
          .from(integrationConfigs)
          .where(eq(integrationConfigs.provider, 'PLATFORM_SETTINGS'))
          .limit(1),
      );
      const customMsg = (row?.configJson as Record<string, unknown> | undefined)
        ?.maintenanceMessage;
      if (typeof customMsg === 'string' && customMsg.trim().length > 0) {
        maintenanceMessage = customMsg.trim();
      }
    } catch {
      // Keep default maintenance message if DB settings read fails
    }

    throw new DomainException('MAINTENANCE_MODE', maintenanceMessage);
  }
}
