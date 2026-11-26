import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  formatTimestampInTz,
  renderCsvBuffer,
  renderPdfBuffer,
  renderXlsxBuffer,
} from './report-export.processor.js';

describe('ReportExportProcessor Formatting & Bilingual UTF-8 BOM Tests (TEST-070)', () => {
  const sampleColumns = [
    { header: 'Created (Local)', key: 'createdAt' },
    { header: 'Order Number', key: 'orderNumber' },
    { header: 'Customer Name', key: 'customerName' },
    { header: 'Total Merchandise (BDT)', key: 'totalBdt' },
  ];
  const sampleRows = [
    {
      createdAt: formatTimestampInTz(new Date('2026-11-26T17:55:00.000Z'), 'Asia/Dhaka'),
      orderNumber: 'OPX-2026-000001',
      customerName: 'ফারহানা আক্তার — মিরপুর ১০',
      totalBdt: '1520.00',
    },
  ];

  it('renders UTF-8 BOM CSV with Bangla script preserved intact and Asia/Dhaka timestamp', async () => {
    const buf = await renderCsvBuffer({
      title: 'Seller Merchandise Orders Export',
      timezone: 'Asia/Dhaka',
      scopeNote: 'Seller Merchandise & Operational Metrics (Separate from Operix SaaS Revenue)',
      completenessWarnings: ['1 shipment is in UNKNOWN state awaiting manual reconciliation.'],
      columns: sampleColumns,
      rows: sampleRows,
    });

    expect(buf.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const text = buf.toString('utf8');
    expect(text).toContain('# Timezone: Asia/Dhaka | Currency: BDT');
    expect(text).toContain('# Data Completeness: 1 shipment is in UNKNOWN state');
    expect(text).toContain('2026-11-26 23:55:00');
    expect(text).toContain('ফারহানা আক্তার — মিরপুর ১০');
  });

  it('renders readable XLSX workbook containing Summary and Data worksheets with Bangla text', async () => {
    const buf = await renderXlsxBuffer({
      title: 'Seller Merchandise Orders Export',
      timezone: 'Asia/Dhaka',
      scopeNote: 'Seller COD Separate',
      completenessWarnings: [],
      columns: sampleColumns,
      rows: sampleRows,
    });

    const parsed = new ExcelJS.Workbook();
    await parsed.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const summary = parsed.getWorksheet('Summary');
    const data = parsed.getWorksheet('Data');
    expect(summary).toBeDefined();
    expect(data).toBeDefined();
    expect(data!.rowCount).toBe(2);
    expect(data!.getRow(2).getCell(3).value).toBe('ফারহানা আক্তার — মিরপুর ১০');
  });

  it('renders valid PDF binary header (%PDF-) with summary metadata', async () => {
    const buf = await renderPdfBuffer({
      title: 'Courier Delivery & Settlement Report',
      timezone: 'Asia/Dhaka',
      scopeNote: 'Courier Summary',
      completenessWarnings: ['2 active shipments are pending courier tracking sync.'],
      columns: sampleColumns,
      rows: sampleRows,
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.byteLength).toBeGreaterThan(500);
  });
});
