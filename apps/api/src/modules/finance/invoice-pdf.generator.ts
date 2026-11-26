import { Injectable } from '@nestjs/common';
import type { AdjustmentDto, InvoiceItemDto } from '@operix/contracts';
import PDFDocument from 'pdfkit';

export interface RenderInvoicePdfInput {
  invoiceNumber: string;
  tenantName: string;
  status: string;
  currency: string;
  issuedAt: Date;
  dueAt: Date;
  billingPeriodStart: Date | null;
  billingPeriodEnd: Date | null;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  items: ReadonlyArray<Pick<InvoiceItemDto, 'description' | 'quantity' | 'unitPriceMinor' | 'lineTotalMinor'>>;
  adjustments?: ReadonlyArray<Pick<AdjustmentDto, 'adjustmentType' | 'amountMinor' | 'reason'>>;
}

function formatMoney(minor: number, currency: string): string {
  const major = (Number(minor) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${major}`;
}

@Injectable()
export class InvoicePdfGenerator {
  async generate(input: RenderInvoicePdfInput): Promise<Buffer> {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));

    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    doc.fontSize(18).font('Helvetica-Bold').text('OPERIX BD — TAX / SAAS INVOICE', { align: 'left' });
    doc.moveDown(0.3);
    doc
      .fontSize(9)
      .font('Helvetica')
      .fillColor('#475569')
      .text('Operix BD Managed E-Commerce Operations Platform | Dhaka, Bangladesh');
    doc.text('Operix SaaS Subscription Billing (Strictly Separate from Seller COD Settlements)');

    doc.moveDown(1);
    doc.fillColor('#0f172a').fontSize(11).font('Helvetica-Bold');
    doc.text(`Invoice Number: ${input.invoiceNumber}`);
    doc.font('Helvetica').fontSize(10);
    doc.text(`Billed Tenant: ${input.tenantName}`);
    doc.text(`Status: ${input.status}`);
    doc.text(`Issued At: ${input.issuedAt.toISOString().slice(0, 10)}`);
    doc.text(`Due Date: ${input.dueAt.toISOString().slice(0, 10)}`);
    if (input.billingPeriodStart && input.billingPeriodEnd) {
      doc.text(
        `Billing Period: ${input.billingPeriodStart.toISOString().slice(0, 10)} to ${input.billingPeriodEnd.toISOString().slice(0, 10)}`,
      );
    }

    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(11).text('Line Items');
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10);

    for (const item of input.items) {
      doc.text(
        `• ${item.description} — Qty ${item.quantity} x ${formatMoney(item.unitPriceMinor, input.currency)} = ${formatMoney(item.lineTotalMinor, input.currency)}`,
      );
    }

    if (input.adjustments && input.adjustments.length > 0) {
      doc.moveDown(0.8);
      doc.font('Helvetica-Bold').fontSize(11).text('Formal Financial Adjustments');
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(10);
      for (const adj of input.adjustments) {
        const sign = adj.adjustmentType === 'DEBIT_NOTE' ? '+' : '-';
        doc.text(
          `• ${adj.adjustmentType}: ${sign}${formatMoney(adj.amountMinor, input.currency)} (${adj.reason})`,
        );
      }
    }

    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(11).text('Financial Summary');
    doc.font('Helvetica').fontSize(10);
    doc.text(`Subtotal: ${formatMoney(input.subtotalMinor, input.currency)}`);
    doc.text(`Discount: -${formatMoney(input.discountMinor, input.currency)}`);
    doc.text(`VAT / Tax: ${formatMoney(input.taxMinor, input.currency)}`);
    doc.font('Helvetica-Bold').text(`Invoice Total: ${formatMoney(input.totalMinor, input.currency)}`);
    doc.font('Helvetica').text(`Amount Paid: ${formatMoney(input.amountPaidMinor, input.currency)}`);
    const balanceMinor = Math.max(0, input.totalMinor - input.amountPaidMinor);
    doc.font('Helvetica-Bold').text(`Balance Due: ${formatMoney(balanceMinor, input.currency)}`);

    doc.end();
    return done;
  }
}
