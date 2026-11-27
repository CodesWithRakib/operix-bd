import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiKeysQuerySchema,
  type ApiKeysQueryDto,
  CreateApiKeySchema,
  type CreateApiKeyDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';
import { ApiKeysService } from './api-keys.service.js';

@ApiTags('Security & Privacy')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: false })
@Controller('security/api-keys')
export class ApiKeysController {
  constructor(@Inject(ApiKeysService) private readonly apiKeysService: ApiKeysService) {}

  @Get()
  @RequirePermissions('security.api_keys.manage')
  @ApiOperation({ summary: 'List scoped API keys with prefix only (API-151)' })
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ApiKeysQuerySchema)) query: ApiKeysQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.apiKeysService.listKeys(
      principal,
      req.tenantContext?.tenantId ?? principal.activeTenantId,
      query,
    );
  }

  @Post()
  @Idempotent()
  @RequirePermissions('security.api_keys.manage')
  @ApiOperation({ summary: 'Issue a scoped API key and return plaintext secret once (API-151)' })
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateApiKeySchema)) body: CreateApiKeyDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.apiKeysService.createKey({
      principal,
      tenantId: req.tenantContext?.tenantId ?? principal.activeTenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Delete(':id')
  @RequirePermissions('security.api_keys.manage')
  @ApiOperation({ summary: 'Revoke an active API key immediately (API-151)' })
  async revoke(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.apiKeysService.revokeKey({
      principal,
      tenantId: req.tenantContext?.tenantId ?? principal.activeTenantId,
      keyId: id,
      ipAddress: req.ip || null,
    });
  }
}
