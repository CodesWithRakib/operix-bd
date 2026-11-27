import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY, HEADER_TENANT_ID } from '@operix/config';
import {
  AcceptServiceAgreementSchema,
  type AcceptServiceAgreementDto,
  ClientsQuerySchema,
  type ClientsQueryDto,
  CompleteOnboardingItemSchema,
  type CompleteOnboardingItemDto,
  CompleteOnboardingSchema,
  type CompleteOnboardingDto,
  CreateDirectClientSchema,
  type CreateDirectClientDto,
  InvitePortalMemberSchema,
  type InvitePortalMemberDto,
  PortalMembersQuerySchema,
  type PortalMembersQueryDto,
  PutBusinessHoursSchema,
  type PutBusinessHoursDto,
  PutClientStaffAssignmentsSchema,
  type PutClientStaffAssignmentsDto,
  SuspendClientSchema,
  type SuspendClientDto,
  UpdateClientProfileSchema,
  type UpdateClientProfileDto,
  UpdatePortalMemberSchema,
  type UpdatePortalMemberDto,
  UpdateTenantSettingsSchema,
  type UpdateTenantSettingsDto,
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
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { ClientsService } from './clients.service.js';
import { OnboardingService } from './onboarding.service.js';
import { PortalMembersService } from './portal-members.service.js';

@ApiTags('Clients & Onboarding')
@ApiBearerAuth()
@Controller('clients')
export class ClientsController {
  constructor(
    @Inject(ClientsService) private readonly clientsService: ClientsService,
    @Inject(OnboardingService) private readonly onboardingService: OnboardingService,
  ) {}

  @Get()
  @AllowPlatformOnly()
  @RequirePermissions('clients.read')
  @ApiOperation({ summary: 'List permitted client organizations (API-026)' })
  async listClients(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ClientsQuerySchema)) query: ClientsQueryDto,
  ) {
    return this.clientsService.listClients(principal, query);
  }

  @Get('platform-staff-options')
  @AllowPlatformOnly()
  @RequirePermissions('clients.read')
  @ApiOperation({ summary: 'List active platform staff eligible for assignment dropdowns' })
  async listPlatformStaffOptions() {
    return this.clientsService.listPlatformStaffOptions();
  }

  @Post()
  @AllowPlatformOnly()
  @RequirePermissions('clients.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Directly create a client organization & owner invitation (API-027)' })
  async createDirectClient(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateDirectClientSchema)) body: CreateDirectClientDto,
    @Req() req: Request,
  ) {
    return this.clientsService.createDirectClient({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':tenantId')
  @RequireTenantScope()
  @RequirePermissions('clients.read')
  @ApiOperation({ summary: 'Get client profile, settings, hours, checklist & agreement (API-028)' })
  async getClientDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
  ) {
    return this.clientsService.getClientDetail(principal, tenant.tenantId);
  }

  @Patch(':tenantId/profile')
  @RequireTenantScope()
  @RequirePermissions('clients.update')
  @ApiOperation({ summary: 'Update client business profile & escalation contacts (API-029)' })
  async updateProfile(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(UpdateClientProfileSchema)) body: UpdateClientProfileDto,
    @Req() req: Request,
  ) {
    return this.clientsService.updateProfile({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':tenantId/settings')
  @RequireTenantScope()
  @RequirePermissions('clients.update')
  @ApiOperation({ summary: 'Update tenant COD, AI, approval thresholds & MFA policy (API-030)' })
  async updateSettings(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(UpdateTenantSettingsSchema)) body: UpdateTenantSettingsDto,
    @Req() req: Request,
  ) {
    return this.clientsService.updateSettings({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Put(':tenantId/business-hours')
  @RequireTenantScope()
  @RequirePermissions('clients.update')
  @ApiOperation({ summary: 'Set 7-day operating hours and Bangladesh holiday calendar (API-031)' })
  async putBusinessHours(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(PutBusinessHoursSchema)) body: PutBusinessHoursDto,
    @Req() req: Request,
  ) {
    return this.clientsService.putBusinessHours({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':tenantId/onboarding/items/:itemKey')
  @RequireTenantScope()
  @RequirePermissions('clients.onboarding.manage')
  @ApiOperation({ summary: 'Update onboarding checklist item completion state (API-032)' })
  async updateOnboardingItem(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('itemKey') itemKey: string,
    @Body(new ZodValidationPipe(CompleteOnboardingItemSchema)) body: CompleteOnboardingItemDto,
    @Req() req: Request,
  ) {
    return this.onboardingService.updateItem({
      principal,
      tenantId: tenant.tenantId,
      itemKey,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':tenantId/onboarding/complete')
  @RequireTenantScope()
  @RequirePermissions('clients.onboarding.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Validate mandatory blockers and activate client tenant (API-033)' })
  async completeOnboarding(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CompleteOnboardingSchema)) body: CompleteOnboardingDto,
    @Req() req: Request,
  ) {
    return this.onboardingService.completeOnboarding({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':tenantId/service-agreements/accept')
  @RequireTenantScope()
  @RequirePermissions('portal.approvals.decide')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Accept immutable tenant service agreement version (API-034)' })
  async acceptAgreement(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(AcceptServiceAgreementSchema)) body: AcceptServiceAgreementDto,
    @Req() req: Request,
  ) {
    return this.onboardingService.acceptServiceAgreement({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':tenantId/suspend')
  @AllowPlatformOnly()
  @RequireTenantScope()
  @RequirePermissions('clients.suspend')
  @ApiOperation({ summary: 'Suspend client tenant operations with mandatory reason (API-035)' })
  async suspendClient(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(SuspendClientSchema)) body: SuspendClientDto,
    @Req() req: Request,
  ) {
    return this.clientsService.suspendClient({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':tenantId/staff-assignments')
  @AllowPlatformOnly()
  @RequireTenantScope()
  @RequirePermissions('clients.read')
  @ApiOperation({ summary: 'List active Operix staff assignments for this client tenant' })
  async listStaffAssignments(@TenantContext() tenant: TenantContextData) {
    return this.clientsService.listStaffAssignments(tenant.tenantId);
  }

  @Put(':tenantId/staff-assignments')
  @AllowPlatformOnly()
  @RequireTenantScope()
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({ summary: 'Replace active Operix staff-to-client whitelist for tenant (API-111)' })
  async putStaffAssignments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(PutClientStaffAssignmentsSchema)) body: PutClientStaffAssignmentsDto,
    @Req() req: Request,
  ) {
    return this.clientsService.putStaffAssignments({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}

@ApiTags('Client Portal Team')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('portal/members')
export class PortalMembersController {
  constructor(@Inject(PortalMembersService) private readonly portalMembers: PortalMembersService) {}

  @Get()
  @RequirePermissions('portal.members.manage')
  @ApiOperation({ summary: 'List client tenant portal members (API-040)' })
  async listMembers(
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(PortalMembersQuerySchema)) query: PortalMembersQueryDto,
  ) {
    return this.portalMembers.listMembers(tenant.tenantId, query);
  }

  @Post('invite')
  @RequirePermissions('portal.members.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Invite a CLIENT_* role member into the client portal (API-040)' })
  async inviteMember(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(InvitePortalMemberSchema)) body: InvitePortalMemberDto,
    @Req() req: Request,
  ) {
    return this.portalMembers.inviteMember({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':memberId')
  @RequirePermissions('portal.members.manage')
  @ApiOperation({ summary: 'Update client portal team member role and notify live sessions' })
  async updateMemberRole(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('memberId') memberId: string,
    @Body(new ZodValidationPipe(UpdatePortalMemberSchema)) body: UpdatePortalMemberDto,
    @Req() req: Request,
  ) {
    return this.portalMembers.updateMemberRole({
      principal,
      tenantId: tenant.tenantId,
      memberId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Delete(':memberId')
  @RequirePermissions('portal.members.manage')
  @ApiOperation({ summary: 'Remove a client portal team member and revoke sessions (API-040)' })
  async removeMember(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('memberId') memberId: string,
    @Req() req: Request,
  ) {
    return this.portalMembers.removeMember({
      principal,
      tenantId: tenant.tenantId,
      memberId,
      ipAddress: req.ip || null,
    });
  }
}
