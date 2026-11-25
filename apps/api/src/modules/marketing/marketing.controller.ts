import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY } from '@operix/config';
import {
  CampaignsQuerySchema,
  type CampaignsQueryDto,
  CreateCampaignSchema,
  type CreateCampaignDto,
  CreateReferralSchema,
  type CreateReferralDto,
  ReferralsQuerySchema,
  type ReferralsQueryDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { MarketingService } from './marketing.service.js';

@ApiTags('Sales & Marketing Operations')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('marketing')
export class MarketingController {
  constructor(@Inject(MarketingService) private readonly marketingService: MarketingService) {}

  @Get('campaigns')
  @RequirePermissions('marketing.campaigns.manage')
  @ApiOperation({ summary: 'List acquisition campaigns with honest CAC & unattributed lead count (API-024)' })
  async listCampaigns(@Query(new ZodValidationPipe(CampaignsQuerySchema)) query: CampaignsQueryDto) {
    return this.marketingService.listCampaigns(query);
  }

  @Post('campaigns')
  @RequirePermissions('marketing.campaigns.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create acquisition campaign in BDT minor units (API-024)' })
  async createCampaign(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateCampaignSchema)) body: CreateCampaignDto,
    @Req() req: Request,
  ) {
    return this.marketingService.createCampaign({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('campaigns/:campaignId/leads/:leadId')
  @RequirePermissions('marketing.campaigns.manage')
  @ApiOperation({ summary: 'Attribute a prospect lead to an acquisition campaign' })
  async linkLead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('campaignId') campaignId: string,
    @Param('leadId') leadId: string,
    @Req() req: Request,
  ) {
    return this.marketingService.linkLead({
      principal,
      campaignId,
      leadId,
      ipAddress: req.ip || null,
    });
  }

  @Get('referrals')
  @RequirePermissions('marketing.campaigns.manage')
  @ApiOperation({ summary: 'List client & partner referrals (API-025)' })
  async listReferrals(@Query(new ZodValidationPipe(ReferralsQuerySchema)) query: ReferralsQueryDto) {
    return this.marketingService.listReferrals(query);
  }

  @Post('referrals')
  @RequirePermissions('marketing.campaigns.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Record referral attribution for a prospect lead (API-025)' })
  async createReferral(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateReferralSchema)) body: CreateReferralDto,
    @Req() req: Request,
  ) {
    return this.marketingService.createReferral({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
