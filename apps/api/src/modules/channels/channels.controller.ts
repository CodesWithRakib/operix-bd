import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  ChannelProviderSchema,
  CompleteMetaOAuthSelectionSchema,
  type CompleteMetaOAuthSelectionDto,
  ConnectChannelSchema,
  type ConnectChannelDto,
  DisconnectChannelSchema,
  type DisconnectChannelDto,
  type ChannelProvider,
} from '@operix/contracts';
import type { Request, Response } from 'express';
import { DomainException } from '../../common/errors/domain.exception.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  CurrentUser,
  Public,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { ChannelsService } from './channels.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECTION_ID_REGEX = /^[A-Za-z0-9_-]{32}$/;

function parseSelectionId(raw: string): string {
  if (!SELECTION_ID_REGEX.test(raw)) {
    throw new DomainException('VALIDATION_ERROR', 'Invalid selectionId parameter.');
  }
  return raw;
}

function parseProviderParam(raw: string): ChannelProvider {
  const upper = raw.trim().toUpperCase();
  const aliasMap: Record<string, ChannelProvider> = {
    META_MESSENGER: 'META_MESSENGER',
    MESSENGER: 'META_MESSENGER',
    META_INSTAGRAM: 'META_INSTAGRAM',
    INSTAGRAM: 'META_INSTAGRAM',
    WHATSAPP_CLOUD: 'WHATSAPP_CLOUD',
    WHATSAPP: 'WHATSAPP_CLOUD',
  };
  const mapped = aliasMap[upper];
  const parsed = ChannelProviderSchema.safeParse(mapped ?? upper);
  if (!parsed.success) {
    throw new DomainException(
      'VALIDATION_ERROR',
      `Unsupported channel provider "${raw}". Expected META_MESSENGER, META_INSTAGRAM, or WHATSAPP_CLOUD.`,
    );
  }
  return parsed.data;
}

@ApiTags('Channels & Integrations')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('channels')
export class ChannelsController {
  constructor(@Inject(ChannelsService) private readonly channelsService: ChannelsService) {}

  @Get()
  @RequirePermissions('channels.read')
  @ApiOperation({ summary: 'List tenant channel connections & Meta setup guidance without exposing secrets (API-041)' })
  async listChannels(@TenantContext() tenant: TenantContextData) {
    return this.channelsService.listChannels(tenant.tenantId);
  }

  @Post(':provider/connect')
  @RequirePermissions('channels.manage')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Start Meta OAuth / Embedded Signup or register Dev Mode sandbox channel (API-042)' })
  async connectChannel(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('provider') providerRaw: string,
    @Body(new ZodValidationPipe(ConnectChannelSchema)) body: ConnectChannelDto,
    @Req() req: Request,
  ) {
    return this.channelsService.connectChannel({
      principal,
      tenantId: tenant.tenantId,
      provider: parseProviderParam(providerRaw),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Public()
  @Get(':provider/callback')
  @ApiOperation({ summary: 'Handle Meta OAuth callback verified strictly by single-use Redis state nonce (API-043)' })
  async oauthCallback(
    @Param('provider') providerRaw: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('externalAccountId') externalAccountId: string | undefined,
    @Query('displayName') displayName: string | undefined,
    @Query('format') format: string | undefined,
    @Query('error') providerError: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.channelsService.handleOAuthCallback({
      provider: parseProviderParam(providerRaw),
      code,
      state,
      externalAccountId,
      displayName,
      providerError,
      ipAddress: req.ip || null,
    });

    const wantsJson =
      format === 'json' || req.header('accept')?.toLowerCase().includes('application/json');

    if (wantsJson) {
      if (result.kind === 'FAILED') {
        throw result.exception;
      }
      res.status(200).json({
        success: true,
        data: result.kind === 'CONNECTED' ? result.connection : result.selection,
      });
      return;
    }

    const target = new URL(result.redirectUri);
    if (result.kind === 'CONNECTED') {
      target.searchParams.set('connected', result.connection.channel);
      target.searchParams.set('status', result.connection.status);
    } else if (result.kind === 'SELECTION') {
      target.searchParams.set('metaSelection', result.selection.selectionId);
      target.searchParams.set('metaTenant', result.tenantId);
    } else {
      target.searchParams.set('connectError', result.errorCode);
    }
    res.redirect(302, target.toString());
  }

  @Get('oauth/selections/:selectionId')
  @RequirePermissions('channels.manage')
  @ApiOperation({ summary: 'List Meta Pages / Instagram accounts awaiting selection (API-043A)' })
  async getOAuthSelection(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('selectionId') selectionId: string,
  ) {
    return this.channelsService.getOAuthSelection({
      principal,
      tenantId: tenant.tenantId,
      selectionId: parseSelectionId(selectionId),
    });
  }

  @Post('oauth/selections/:selectionId/complete')
  @RequirePermissions('channels.manage')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Connect the selected Meta account and subscribe webhooks (API-043B)' })
  async completeOAuthSelection(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('selectionId') selectionId: string,
    @Body(new ZodValidationPipe(CompleteMetaOAuthSelectionSchema))
    body: CompleteMetaOAuthSelectionDto,
    @Req() req: Request,
  ) {
    return this.channelsService.completeOAuthSelection({
      principal,
      tenantId: tenant.tenantId,
      selectionId: parseSelectionId(selectionId),
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':connectionId/disconnect')
  @RequirePermissions('channels.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Disconnect channel and destroy encrypted credential ciphertext (API-044)' })
  async disconnectChannel(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('connectionId') connectionId: string,
    @Body(new ZodValidationPipe(DisconnectChannelSchema)) body: DisconnectChannelDto,
    @Req() req: Request,
  ) {
    if (!UUID_REGEX.test(connectionId)) {
      throw new DomainException('VALIDATION_ERROR', 'Invalid connectionId UUID parameter.');
    }
    return this.channelsService.disconnectChannel({
      principal,
      tenantId: tenant.tenantId,
      connectionId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
