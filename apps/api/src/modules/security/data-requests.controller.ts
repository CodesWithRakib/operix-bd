import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateDataRequestSchema,
  type CreateDataRequestDto,
  DataRequestsQuerySchema,
  type DataRequestsQueryDto,
  DecideDataRequestSchema,
  type DecideDataRequestDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import { CurrentUser, RequirePermissions } from '../access-control/auth.decorators.js';
import { DataRequestsService } from './data-requests.service.js';

@ApiTags('Security & Privacy')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Tenant-Id', required: false })
@Controller('data-requests')
export class DataRequestsController {
  constructor(
    @Inject(DataRequestsService) private readonly dataRequestsService: DataRequestsService,
  ) {}

  @Get()
  @RequirePermissions('security.data_requests.request')
  @ApiOperation({ summary: 'List privacy data export and deletion requests (API-143)' })
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(DataRequestsQuerySchema)) query: DataRequestsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.dataRequestsService.listRequests(
      principal,
      req.tenantContext?.tenantId ?? principal.activeTenantId,
      query,
    );
  }

  @Post()
  @Idempotent()
  @RequirePermissions('security.data_requests.request')
  @ApiOperation({ summary: 'Create privacy data export or deletion request (API-143)' })
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateDataRequestSchema)) body: CreateDataRequestDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.dataRequestsService.createRequest({
      principal,
      tenantId: req.tenantContext?.tenantId ?? principal.activeTenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Idempotent()
  @RequirePermissions('security.data_requests.approve')
  @ApiOperation({
    summary: 'Approve or reject privacy data request with maker-checker enforcement (API-143)',
  })
  async approve(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(DecideDataRequestSchema)) body: DecideDataRequestDto,
    @Req() req: AuthenticatedRequest & Request,
  ) {
    return this.dataRequestsService.decideRequest({
      principal,
      tenantId: req.tenantContext?.tenantId ?? principal.activeTenantId,
      requestId: id,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':id/download')
  @RequirePermissions('security.data_requests.request')
  @ApiOperation({ summary: 'Get short-lived signed download URL for completed data export (API-143)' })
  async download(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.dataRequestsService.getDownloadUrl(
      principal,
      req.tenantContext?.tenantId ?? principal.activeTenantId,
      id,
    );
  }
}
