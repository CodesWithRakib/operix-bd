import { Module } from '@nestjs/common';
import { BkashAdapter } from '../../integrations/payments/bkash.adapter.js';
import { ManualPaymentAdapter } from '../../integrations/payments/manual.adapter.js';
import { NagadAdapter } from '../../integrations/payments/nagad.adapter.js';
import { SslcommerzAdapter } from '../../integrations/payments/sslcommerz.adapter.js';
import { BillingCycleService } from './billing-cycle.service.js';
import { ExpensesPayrollController } from './expenses-payroll.controller.js';
import { ExpensesService } from './expenses.service.js';
import { FinanceOverviewService } from './finance-overview.service.js';
import { InvoicePdfGenerator } from './invoice-pdf.generator.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { PayrollService } from './payroll.service.js';

@Module({
  controllers: [InvoicesController, PaymentsController, ExpensesPayrollController],
  providers: [
    SslcommerzAdapter,
    BkashAdapter,
    NagadAdapter,
    ManualPaymentAdapter,
    InvoicePdfGenerator,
    InvoicesService,
    PaymentsService,
    ExpensesService,
    PayrollService,
    FinanceOverviewService,
    BillingCycleService,
  ],
  exports: [
    SslcommerzAdapter,
    InvoicePdfGenerator,
    InvoicesService,
    PaymentsService,
    ExpensesService,
    PayrollService,
    FinanceOverviewService,
    BillingCycleService,
  ],
})
export class FinanceModule {}
