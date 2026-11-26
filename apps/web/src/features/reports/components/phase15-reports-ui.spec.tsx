import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataCompletenessBanner } from './DataCompletenessBanner';
import { ReportWorkspaceContent } from './ReportWorkspaceView';

describe('Phase 15 Reports & BI Frontend Components (TEST-071)', () => {
  it('renders amber incomplete provider warning banner flagging UNKNOWN & unsynced shipments', () => {
    const html = renderToStaticMarkup(
      createElement(DataCompletenessBanner, {
        courierHref: '/app/operations/courier',
        dataCompleteness: {
          isComplete: false,
          unknownShipments: 2,
          pendingCourierSync: 3,
          warnings: [
            '2 shipments are in UNKNOWN state awaiting manual reconciliation.',
            '3 active shipments are pending courier tracking sync.',
          ],
        },
      }),
    );

    expect(html).toContain('Incomplete Provider Data Indicator');
    expect(html).toContain('2 shipments are in UNKNOWN state awaiting manual reconciliation.');
    expect(html).toContain('3 active shipments are pending courier tracking sync.');
    expect(html).toContain('/app/operations/courier');
  });

  it('renders ReportWorkspaceContent with Asia/Dhaka timezone badge, BDT scope label, KPI cards, and chart', () => {
    const html = renderToStaticMarkup(
      createElement(ReportWorkspaceContent, {
        mode: 'portal',
        canExport: true,
        onOpenExportDrawer: () => undefined,
        report: {
          reportKey: 'courier',
          dateFrom: '2026-11-01',
          dateTo: '2026-11-26',
          groupBy: 'day',
          timezone: 'Asia/Dhaka',
          currency: 'BDT',
          scopeLabel: 'Courier Delivery & Settlement Summary',
          isPlatformInternal: false,
          kpis: [
            {
              key: 'delivery_success_rate',
              label: 'Delivery Success Rate',
              value: 90,
              unit: 'percent',
              formattedValue: '90%',
              subtitle: '9 delivered / 10 completed',
            },
          ],
          series: [
            {
              bucketDate: '2026-11-26',
              label: '2026-11-26',
              ordersCount: 10,
              ordersGmvMinor: 152000,
              deliveredCount: 9,
              returnedCount: 1,
              codCollectedMinor: 140000,
              conversationsCount: 0,
              avgFrtBusinessMinutes: 0,
              slaMetCount: 0,
              slaBreachedCount: 0,
            },
          ],
          breakdown: [
            {
              key: 'STEADFAST',
              label: 'Steadfast',
              count: 9,
              secondaryCount: 1,
              amountMinor: 140000,
              ratePercent: 90,
            },
          ],
          secondaryBreakdown: [],
          alerts: [],
          dataCompleteness: {
            isComplete: false,
            unknownShipments: 1,
            pendingCourierSync: 0,
            warnings: ['1 shipment is in UNKNOWN state awaiting manual reconciliation.'],
          },
        },
      }),
    );

    expect(html).toContain('Timezone: Asia/Dhaka');
    expect(html).toContain('BDT');
    expect(html).toContain('Delivery Success Rate');
    expect(html).toContain('90%');
    expect(html).toContain('1 shipment is in UNKNOWN state awaiting manual reconciliation.');
    expect(html).toContain('Async Export (CSV / XLSX / PDF)');
  });
});
