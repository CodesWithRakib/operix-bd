import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HEADER_IDEMPOTENCY_KEY } from '@operix/config';
import {
  CreateExpenseSchema,
  type CreateExpenseDto,
  CreateVendorSchema,
  type CreateVendorDto,
  ExpenseActionSchema,
  type ExpenseActionDto,
  ExpensesQuerySchema,
  type ExpensesQueryDto,
  PayrollActionSchema,
  type PayrollActionDto,
  PayrollQuerySchema,
  type PayrollQueryDto,
  ProfitabilityQuerySchema,
  type ProfitabilityQueryDto,
  UpsertSalaryRecordSchema,
  type UpsertSalaryRecordDto,
} from '@operix/contracts';
import { ParseUuidPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../core/idempotency/idempotency.module.js';
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest,
} from '../access-control/access-control.types.js';
import {
  AllowPlatformOnly,
  CurrentUser,
  RequirePermissions,
} from '../access-control/auth.decorators.js';
import { BillingCycleService } from './billing-cycle.service.js';
import { ExpensesService } from './expenses.service.js';
import { FinanceOverviewService } from './finance-overview.service.js';
import { PayrollService } from './payroll.service.js';

@ApiTags('Finance & Billing')
@ApiBearerAuth()
@AllowPlatformOnly()
@Controller()
export class ExpensesPayrollController {
  constructor(
    @Inject(ExpensesService) private readonly expensesService: ExpensesService,
    @Inject(PayrollService) private readonly payrollService: PayrollService,
    @Inject(FinanceOverviewService) private readonly overviewService: FinanceOverviewService,
    @Inject(BillingCycleService) private readonly billingCycleService: BillingCycleService,
  ) {}

  @Get('finance/overview')
  @RequirePermissions('reports.finance.read')
  @ApiOperation({
    summary: 'Operix MRR, collections, receivables aging, and expense/payroll overview (UI-049)',
  })
  async getOverview() {
    return this.overviewService.getOverview();
  }

  @Get('finance/profitability')
  @RequirePermissions('reports.finance.read')
  @ApiOperation({
    summary: 'Client service contribution profitability strictly excluding seller COD (UI-052)',
  })
  async getProfitability(
    @Query(new ZodValidationPipe(ProfitabilityQuerySchema)) query: ProfitabilityQueryDto,
  ) {
    return this.overviewService.getClientProfitability(query);
  }

  @Post('finance/billing/run-cycle')
  @RequirePermissions('billing.invoices.issue')
  @ApiOperation({
    summary: 'Trigger subscription renewal invoicing and overdue/grace check synchronously',
  })
  async runBillingCycle(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.billingCycleService.runBillingCycle({ actorUserId: principal.userId });
  }

  @Get('expenses/categories')
  @RequirePermissions('finance.expenses.read')
  @ApiOperation({ summary: 'List active Operix expense categories (DB-043)' })
  async listCategories() {
    return this.expensesService.listCategories();
  }

  @Get('expenses/vendors')
  @RequirePermissions('finance.expenses.read')
  @ApiOperation({ summary: 'List Operix corporate vendors (DB-044)' })
  async listVendors() {
    return this.expensesService.listVendors();
  }

  @Post('expenses/vendors')
  @RequirePermissions('finance.expenses.create')
  @ApiOperation({ summary: 'Create a corporate vendor record (DB-044)' })
  async createVendor(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateVendorSchema)) body: CreateVendorDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expensesService.createVendor({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Get('expenses')
  @RequirePermissions('finance.expenses.read')
  @ApiOperation({ summary: 'List Operix operating expenses (API-131, PLATFORM_INTERNAL)' })
  async listExpenses(
    @Query(new ZodValidationPipe(ExpensesQuerySchema)) query: ExpensesQueryDto,
  ) {
    return this.expensesService.listExpenses(query);
  }

  @Post('expenses')
  @RequirePermissions('finance.expenses.create')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Submit a new Operix operating expense (API-131)' })
  async createExpense(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(CreateExpenseSchema)) body: CreateExpenseDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.expensesService.createExpense({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('expenses/:id/approve')
  @RequirePermissions('finance.expenses.approve')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Approve, reject, or mark paid an expense with maker-checker enforcement (API-131)' })
  async approveExpense(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUuidPipe) expenseId: string,
    @Body() rawBody: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = ExpenseActionSchema.parse(
      rawBody && typeof rawBody === 'object' && Object.keys(rawBody).length > 0
        ? rawBody
        : ({ action: 'APPROVE' } satisfies ExpenseActionDto),
    );
    return this.expensesService.actOnExpense({
      principal,
      expenseId,
      dto: parsed,
      ipAddress: req.ip || null,
    });
  }

  @Get('payroll')
  @RequirePermissions('finance.payroll.manage')
  @ApiOperation({ summary: 'List monthly employee salary records (API-132, PLATFORM_INTERNAL)' })
  async listPayroll(
    @Query(new ZodValidationPipe(PayrollQuerySchema)) query: PayrollQueryDto,
  ) {
    return this.payrollService.listPayroll(query);
  }

  @Post('payroll')
  @RequirePermissions('finance.payroll.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Create or update draft monthly salary record with server-computed net pay (API-132)' })
  async upsertPayroll(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(UpsertSalaryRecordSchema)) body: UpsertSalaryRecordDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.payrollService.upsertSalaryRecord({
      principal,
      dto: body,
      ipAddress: req.ip || null,
    });
  }

  @Post('payroll/:id/approve')
  @RequirePermissions('finance.payroll.manage')
  @Idempotent()
  @ApiHeader({ name: HEADER_IDEMPOTENCY_KEY, required: true })
  @ApiOperation({ summary: 'Approve or mark paid a salary record with maker-checker check (API-132)' })
  async approvePayroll(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', ParseUuidPipe) salaryRecordId: string,
    @Body() rawBody: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = PayrollActionSchema.parse(
      rawBody && typeof rawBody === 'object' && Object.keys(rawBody).length > 0
        ? rawBody
        : ({ action: 'APPROVE' } satisfies PayrollActionDto),
    );
    return this.payrollService.actOnSalaryRecord({
      principal,
      salaryRecordId,
      dto: parsed,
      ipAddress: req.ip || null,
    });
  }
}
