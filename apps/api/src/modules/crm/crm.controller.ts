import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY } from '@operix/config';
import {
  ArchiveLeadSchema,
  type ArchiveLeadDto,
  AssignLeadSchema,
  type AssignLeadDto,
  ContractsQuerySchema,
  type ContractsQueryDto,
  ConvertLeadSchema,
  type ConvertLeadDto,
  CreateContractSchema,
  type CreateContractDto,
  CreateLeadActivitySchema,
  type CreateLeadActivityDto,
  CreateLeadSchema,
  type CreateLeadDto,
  CreateProposalSchema,
  type CreateProposalDto,
  LeadQuerySchema,
  type LeadQueryDto,
  ProposalsQuerySchema,
  type ProposalsQueryDto,
  UpdateLeadSchema,
  type UpdateLeadDto,
  UpdateProposalSchema,
  type UpdateProposalDto,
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
import { LeadConversionService } from './lead-conversion.service.js';
import { LeadsService } from './leads.service.js';
import { ProposalsService } from './proposals.service.js';

@ApiTags('CRM & Sales Pipeline')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('crm')
export class CrmController {
  constructor(
    @Inject(LeadsService) private readonly leadsService: LeadsService,
    @Inject(LeadConversionService) private readonly leadConversion: LeadConversionService,
    @Inject(ProposalsService) private readonly proposalsService: ProposalsService,
  ) {}

  @Get('lead-sources')
  @RequirePermissions('crm.leads.read')
  @ApiOperation({ summary: 'List active lead acquisition sources' })
  async listLeadSources() {
    return this.leadsService.listLeadSources();
  }

  @Get('leads')
  @RequirePermissions('crm.leads.read')
  @ApiOperation({ summary: 'List prospect leads within caller scope (API-014)' })
  async listLeads(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(LeadQuerySchema)) query: LeadQueryDto,
  ) {
    return this.leadsService.listLeads(principal, query);
  }

  @Post('leads')
  @RequirePermissions('crm.leads.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create prospect lead with BD phone & handle duplicate check (API-015)' })
  async createLead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateLeadSchema)) body: CreateLeadDto,
    @Req() req: Request,
  ) {
    return this.leadsService.createLead({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('leads/:leadId')
  @RequirePermissions('crm.leads.read')
  @ApiOperation({ summary: 'Get prospect lead detail, activities, proposals & contracts (API-016)' })
  async getLeadDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leadId') leadId: string,
  ) {
    return this.leadsService.getLeadDetail(principal, leadId);
  }

  @Patch('leads/:leadId')
  @RequirePermissions('crm.leads.update')
  @ApiOperation({ summary: 'Update prospect lead details or stage transition (API-017)' })
  async updateLead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leadId') leadId: string,
    @Body(new ZodValidationPipe(UpdateLeadSchema)) body: UpdateLeadDto,
    @Req() req: Request,
  ) {
    return this.leadsService.updateLead({
      principal,
      leadId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('leads/:leadId/assign')
  @RequirePermissions('crm.leads.assign')
  @ApiOperation({ summary: 'Assign lead to an active sales agent or manager (API-018)' })
  async assignLead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leadId') leadId: string,
    @Body(new ZodValidationPipe(AssignLeadSchema)) body: AssignLeadDto,
    @Req() req: Request,
  ) {
    return this.leadsService.assignLead({
      principal,
      leadId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('leads/:leadId/activities')
  @RequirePermissions('crm.leads.update')
  @ApiOperation({ summary: 'Log call, meeting, demo, or follow-up activity on lead (API-019)' })
  async logActivity(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leadId') leadId: string,
    @Body(new ZodValidationPipe(CreateLeadActivitySchema)) body: CreateLeadActivityDto,
    @Req() req: Request,
  ) {
    return this.leadsService.logActivity({
      principal,
      leadId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('leads/:leadId/convert')
  @RequirePermissions('crm.leads.convert')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Atomically convert WON lead into isolated tenant + subscription + invite (API-020)' })
  async convertLead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leadId') leadId: string,
    @Body(new ZodValidationPipe(ConvertLeadSchema)) body: ConvertLeadDto,
    @Req() req: Request,
  ) {
    return this.leadConversion.convert({
      principal,
      leadId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Delete('leads/:leadId')
  @RequirePermissions('crm.leads.archive')
  @ApiOperation({ summary: 'Soft-delete/archive non-converted lead with reason (API-021)' })
  async archiveLead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('leadId') leadId: string,
    @Body(new ZodValidationPipe(ArchiveLeadSchema)) body: ArchiveLeadDto,
    @Req() req: Request,
  ) {
    return this.leadsService.archiveLead({
      principal,
      leadId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('proposals')
  @RequirePermissions('crm.leads.read')
  @ApiOperation({ summary: 'List CRM proposals (API-022)' })
  async listProposals(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ProposalsQuerySchema)) query: ProposalsQueryDto,
  ) {
    return this.proposalsService.listProposals(principal, query);
  }

  @Post('proposals')
  @RequirePermissions('crm.proposals.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create a versioned commercial proposal for a lead (API-022)' })
  async createProposal(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateProposalSchema)) body: CreateProposalDto,
    @Req() req: Request,
  ) {
    return this.proposalsService.createProposal({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch('proposals/:proposalId')
  @RequirePermissions('crm.proposals.manage')
  @ApiOperation({ summary: 'Update proposal status (SENT/ACCEPTED/REJECTED) (API-022)' })
  async updateProposalStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('proposalId') proposalId: string,
    @Body(new ZodValidationPipe(UpdateProposalSchema)) body: UpdateProposalDto,
    @Req() req: Request,
  ) {
    return this.proposalsService.updateProposalStatus({
      principal,
      proposalId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('contracts')
  @RequirePermissions('crm.leads.read')
  @ApiOperation({ summary: 'List CRM commercial contracts (API-023)' })
  async listContracts(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(ContractsQuerySchema)) query: ContractsQueryDto,
  ) {
    return this.proposalsService.listContracts(principal, query);
  }

  @Post('contracts')
  @RequirePermissions('crm.proposals.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Record a signed commercial contract (API-023)' })
  async createContract(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateContractSchema)) body: CreateContractDto,
    @Req() req: Request,
  ) {
    return this.proposalsService.createContract({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
