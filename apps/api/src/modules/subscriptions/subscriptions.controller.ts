import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  CreatePlanSchema,
  type CreatePlanDto,
  CreateSubscriptionSchema,
  type CreateSubscriptionDto,
  PlansQuerySchema,
  type PlansQueryDto,
  SubscriptionActionSchema,
  type SubscriptionActionDto,
  SubscriptionsQuerySchema,
  type SubscriptionsQueryDto,
  UpdatePlanSchema,
  type UpdatePlanDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequireEntitlement,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { PlansService } from './plans.service.js';
import { SubscriptionsService } from './subscriptions.service.js';

@ApiTags('Plans & Subscriptions')
@ApiBearerAuth()
@Controller()
export class SubscriptionsController {
  constructor(
    @Inject(PlansService) private readonly plansService: PlansService,
    @Inject(SubscriptionsService) private readonly subscriptionsService: SubscriptionsService,
  ) {}

  @Get('plans')
  @RequirePermissions('subscriptions.read')
  @ApiOperation({ summary: 'List subscription plans and included features (API-036)' })
  async listPlans(@Query(new ZodValidationPipe(PlansQuerySchema)) query: PlansQueryDto) {
    return this.plansService.listPlans(query);
  }

  @Post('plans')
  @AllowPlatformOnly()
  @RequirePermissions('subscriptions.plans.manage')
  @ApiOperation({ summary: 'Create a subscription plan (API-036)' })
  async createPlan(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreatePlanSchema)) body: CreatePlanDto,
    @Req() req: Request,
  ) {
    return this.plansService.createPlan({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch('plans/:planId')
  @AllowPlatformOnly()
  @RequirePermissions('subscriptions.plans.manage')
  @ApiOperation({ summary: 'Update a subscription plan and quotas (API-036)' })
  async updatePlan(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('planId') planId: string,
    @Body(new ZodValidationPipe(UpdatePlanSchema)) body: UpdatePlanDto,
    @Req() req: Request,
  ) {
    return this.plansService.updatePlan({
      principal,
      planId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('subscriptions')
  @AllowPlatformOnly()
  @RequirePermissions('subscriptions.read')
  @ApiOperation({ summary: 'List tenant subscriptions across permitted workspaces (UI-017)' })
  async listAllSubscriptions(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(SubscriptionsQuerySchema)) query: SubscriptionsQueryDto,
  ) {
    return this.subscriptionsService.listAllSubscriptions(principal, query);
  }

  @Get('subscriptions/current')
  @RequireTenantScope()
  @RequirePermissions('subscriptions.read')
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiOperation({ summary: 'Get active tenant subscription and live quota utilization (API-037)' })
  async getCurrentSubscription(@TenantContext() tenant: TenantContextData) {
    return this.subscriptionsService.getCurrentSubscriptionUsage(tenant.tenantId);
  }

  @Post('subscriptions')
  @RequireTenantScope()
  @RequirePermissions('subscriptions.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Assign or switch plan subscription for active tenant (API-038)' })
  async createSubscription(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateSubscriptionSchema)) body: CreateSubscriptionDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.createOrSwitchSubscription({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('subscriptions/:subscriptionId/renew')
  @RequireTenantScope()
  @RequirePermissions('subscriptions.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Renew tenant subscription billing period (API-038)' })
  async renewSubscription(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('subscriptionId') subscriptionId: string,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.renewSubscription({
      principal,
      tenantId: tenant.tenantId,
      subscriptionId,
      ipAddress: req.ip || null,
    });
  }

  @Post('subscriptions/:subscriptionId/suspend')
  @RequireTenantScope()
  @RequirePermissions('subscriptions.suspend')
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiOperation({ summary: 'Suspend tenant subscription with reason (API-039)' })
  async suspendSubscription(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('subscriptionId') subscriptionId: string,
    @Body(new ZodValidationPipe(SubscriptionActionSchema)) body: SubscriptionActionDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.changeSubscriptionState({
      principal,
      tenantId: tenant.tenantId,
      subscriptionId,
      targetStatus: 'SUSPENDED',
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('subscriptions/:subscriptionId/cancel')
  @RequireTenantScope()
  @RequirePermissions('subscriptions.suspend')
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiOperation({ summary: 'Cancel tenant subscription cleanly (API-039)' })
  async cancelSubscription(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('subscriptionId') subscriptionId: string,
    @Body(new ZodValidationPipe(SubscriptionActionSchema)) body: SubscriptionActionDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.changeSubscriptionState({
      principal,
      tenantId: tenant.tenantId,
      subscriptionId,
      targetStatus: 'CANCELLED',
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('subscriptions/:subscriptionId/activate')
  @RequireTenantScope()
  @RequirePermissions('subscriptions.manage')
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiOperation({ summary: 'Restore or activate tenant subscription (API-039)' })
  async activateSubscription(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('subscriptionId') subscriptionId: string,
    @Body(new ZodValidationPipe(SubscriptionActionSchema)) body: SubscriptionActionDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.changeSubscriptionState({
      principal,
      tenantId: tenant.tenantId,
      subscriptionId,
      targetStatus: 'ACTIVE',
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('subscriptions/entitlements/order-preflight')
  @RequireTenantScope()
  @RequirePermissions('orders.create')
  @RequireEntitlement({ featureKey: 'courier.booking', quotaMetric: 'ORDERS' })
  @ApiHeader({ name: HEADER_TENANT_ID, required: true })
  @ApiOperation({ summary: 'Verify subscription entitlement & order quota gate' })
  verifyOrderEntitlement(@TenantContext() tenant: TenantContextData) {
    return {
      allowed: true,
      tenantId: tenant.tenantId,
      tenantStatus: tenant.tenantStatus,
    };
  }
}
