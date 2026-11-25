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
  CreateCustomerSchema,
  type CreateCustomerDto,
  CustomerDetailQuerySchema,
  type CustomerDetailQueryDto,
  CustomerQuerySchema,
  type CustomerQueryDto,
  LinkCustomerIdentitySchema,
  type LinkCustomerIdentityDto,
  MergeCustomerSchema,
  type MergeCustomerDto,
  UpdateCustomerSchema,
  type UpdateCustomerDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  TenantContextData,
} from '../access-control/access-control.types.js';
import {
  CurrentUser,
  RequirePermissions,
  RequireTenantScope,
  TenantContext,
} from '../access-control/auth.decorators.js';
import { CustomersService } from './customers.service.js';

@ApiTags('Customers & Identities')
@ApiBearerAuth()
@ApiHeader({ name: HEADER_TENANT_ID, required: true })
@RequireTenantScope()
@Controller('customers')
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly customersService: CustomersService) {}

  @Get()
  @RequirePermissions('customers.read')
  @ApiOperation({ summary: 'Search tenant customer profiles via blind index or name (API-051)' })
  async listCustomers(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Query(new ZodValidationPipe(CustomerQuerySchema)) query: CustomerQueryDto,
  ) {
    return this.customersService.listCustomers(principal, tenant.tenantId, query);
  }

  @Post()
  @RequirePermissions('customers.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create encrypted tenant customer profile (API-052)' })
  async createCustomer(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Body(new ZodValidationPipe(CreateCustomerSchema)) body: CreateCustomerDto,
    @Req() req: Request,
  ) {
    return this.customersService.createCustomer({
      principal,
      tenantId: tenant.tenantId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':customerId')
  @RequirePermissions('customers.read')
  @ApiOperation({
    summary:
      'Get customer detail & identities with masked PII or audited unmasked reveal (API-053)',
  })
  async getCustomerDetail(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('customerId') customerId: string,
    @Query(new ZodValidationPipe(CustomerDetailQuerySchema)) query: CustomerDetailQueryDto,
    @Req() req: Request,
  ) {
    return this.customersService.getCustomerDetail({
      principal,
      tenantId: tenant.tenantId,
      customerId,
      revealPii: query.revealPii,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':customerId')
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'Update customer profile & re-encrypt updated PII (API-054)' })
  async updateCustomer(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('customerId') customerId: string,
    @Body(new ZodValidationPipe(UpdateCustomerSchema)) body: UpdateCustomerDto,
    @Req() req: Request,
  ) {
    return this.customersService.updateCustomer({
      principal,
      tenantId: tenant.tenantId,
      customerId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post(':customerId/merge')
  @RequirePermissions('customers.update')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Atomically merge duplicate customer into target customer (API-055)' })
  async mergeCustomers(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('customerId') customerId: string,
    @Body(new ZodValidationPipe(MergeCustomerSchema)) body: MergeCustomerDto,
    @Req() req: Request,
  ) {
    return this.customersService.mergeCustomers({
      principal,
      tenantId: tenant.tenantId,
      targetCustomerId: customerId,
      sourceCustomerId: body.sourceCustomerId,
      ipAddress: req.ip || null,
    });
  }

  @Post(':customerId/identities')
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'Link external Messenger/IG/WhatsApp/Widget identity to customer' })
  async linkIdentity(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @TenantContext() tenant: TenantContextData,
    @Param('customerId') customerId: string,
    @Body(new ZodValidationPipe(LinkCustomerIdentitySchema)) body: LinkCustomerIdentityDto,
    @Req() req: Request,
  ) {
    return this.customersService.linkIdentity({
      principal,
      tenantId: tenant.tenantId,
      customerId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
