import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CreateEmployeeSchema,
  type CreateEmployeeDto,
  EmployeesQuerySchema,
  type EmployeesQueryDto,
  PutEmployeeClientAssignmentsSchema,
  type PutEmployeeClientAssignmentsDto,
  UpdateEmployeeSchema,
  type UpdateEmployeeDto,
} from '@operix/contracts';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { EmployeesService } from './employees.service.js';

@ApiTags('Workforce Employees')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller('employees')
export class EmployeesController {
  constructor(@Inject(EmployeesService) private readonly employeesService: EmployeesService) {}

  @Get()
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'List Operix internal employees within scope (API-109)' })
  async listEmployees(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(EmployeesQuerySchema)) query: EmployeesQueryDto,
  ) {
    return this.employeesService.listEmployees(principal, query);
  }

  @Get('tenant-options')
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'List client organizations selectable for staff/team assignment' })
  async listTenantOptions() {
    return this.employeesService.listTenantOptions();
  }

  @Get(':employeeId')
  @RequirePermissions('workforce.employees.read')
  @ApiOperation({ summary: 'Get single employee profile (API-109)' })
  async getEmployee(@Param('employeeId') employeeId: string) {
    return this.employeesService.getEmployeeById(employeeId);
  }

  @Post()
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({ summary: 'Invite staff user & create employee record (API-109)' })
  async createEmployee(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateEmployeeSchema)) body: CreateEmployeeDto,
    @Req() req: Request,
  ) {
    return this.employeesService.createEmployee({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Patch(':employeeId')
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({
    summary: 'Update employee status; SUSPENDED/TERMINATED immediately revokes sessions & surfaces open work (API-110)',
  })
  async updateEmployee(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('employeeId') employeeId: string,
    @Body(new ZodValidationPipe(UpdateEmployeeSchema)) body: UpdateEmployeeDto,
    @Req() req: Request,
  ) {
    return this.employeesService.updateEmployee({
      principal,
      employeeId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get(':employeeId/client-assignments')
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({ summary: 'List active client assignments for an employee (API-111)' })
  async listClientAssignments(@Param('employeeId') employeeId: string) {
    return this.employeesService.listEmployeeClientAssignments(employeeId);
  }

  @Put(':employeeId/client-assignments')
  @RequirePermissions('workforce.employees.manage')
  @ApiOperation({ summary: 'Replace effective-dated staff-to-tenant whitelist (API-111)' })
  async putClientAssignments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('employeeId') employeeId: string,
    @Body(new ZodValidationPipe(PutEmployeeClientAssignmentsSchema))
    body: PutEmployeeClientAssignmentsDto,
    @Req() req: Request,
  ) {
    return this.employeesService.putEmployeeClientAssignments({
      principal,
      employeeId,
      dto: body,
      ipAddress: req.ip || null,
    });
  }
}
