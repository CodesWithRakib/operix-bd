import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import {
  formatBdtMinor,
  type ConversationDetailDto,
  type MessageDto,
  type ProductListDto,
} from '@operix/contracts';
import { DataTable } from '@operix/ui';
import { makeStore } from '../../../store';
import { CsvImportFeedbackPanel } from '../../catalog/components/CsvImportModal';
import { buildProductColumns } from '../../catalog/components/ProductsView';
import { CustomerContextRail } from '../../inbox/components/CustomerContextRail';
import { MessageTimelinePane } from '../../inbox/components/MessageTimelinePane';

const BASE_CONVERSATION: ConversationDetailDto = {
  id: 'conv-1',
  tenantId: 'tenant-1',
  channelConnectionId: 'conn-1',
  channel: 'MESSENGER',
  channelDisplayName: 'Jamdani Ghar Page',
  connectionStatus: 'ACTIVE',
  customerId: 'cust-1',
  customerDisplayName: 'Nusrat Jahan',
  customerPhoneMasked: '017****5678',
  externalThreadId: 'fb-thread-1',
  status: 'OPEN',
  priority: 'NORMAL',
  assignedUserId: null,
  assignedUserName: null,
  assignedTeamId: null,
  unreadCount: 1,
  lastMessagePreview: 'Confirm order',
  lastCustomerMessageAt: '2026-11-25T10:00:00.000Z',
  lastMessageAt: '2026-11-25T10:00:00.000Z',
  firstResponseAt: null,
  resolvedAt: null,
  windowExpiresAt: null,
  humanAgentEligibleUntil: null,
  tags: ['vip'],
  createdAt: '2026-11-25T10:00:00.000Z',
  updatedAt: '2026-11-25T10:00:00.000Z',
  customer: {
    id: 'cust-1',
    tenantId: 'tenant-1',
    displayName: 'Nusrat Jahan',
    phoneMasked: '017****5678',
    emailMasked: null,
    defaultDistrict: 'Dhaka',
    defaultArea: 'Banani',
    addressMasked: 'Banani, Dhaka',
    totalOrdersCount: 1,
    rtoCount: 0,
    mergedIntoCustomerId: null,
    channels: ['MESSENGER'],
    canRevealPii: false,
    piiUnmasked: false,
    phone: null,
    email: null,
    addressLine: null,
    createdAt: '2026-11-25T09:00:00.000Z',
    updatedAt: '2026-11-25T09:00:00.000Z',
  },
  linkedOrders: [
    {
      id: 'ord-1',
      orderNumber: 'OPX-2026-000001',
      status: 'PENDING_VERIFICATION',
      totalMinor: 247000,
      createdAt: '2026-11-25T10:05:00.000Z',
    },
  ],
};

const SAMPLE_PRODUCT: ProductListDto = {
  id: 'prod-1',
  tenantId: 'tenant-1',
  categoryId: 'cat-1',
  categoryName: 'Jamdani & Sarees',
  name: 'Dhakai Jamdani Festive Saree',
  description: null,
  isActive: true,
  totalStock: 3,
  hasLowStock: true,
  createdAt: '2026-11-25T09:00:00.000Z',
  updatedAt: '2026-11-25T09:00:00.000Z',
  variants: [
    {
      id: 'var-1',
      tenantId: 'tenant-1',
      productId: 'prod-1',
      sku: 'JMD-EMR-STD',
      variantName: 'Emerald Green',
      sellingPriceMinor: 240000,
      costPriceMinor: 145000,
      currency: 'BDT',
      stockQuantity: 3,
      lowStockThreshold: 5,
      isLowStock: true,
      isActive: true,
      createdAt: '2026-11-25T09:00:00.000Z',
      updatedAt: '2026-11-25T09:00:00.000Z',
    },
  ],
};

describe('Phase 09 Inbox Order Drawer & Catalog UI (TEST-023, TEST-047)', () => {
  it('renders Inbox Linked Orders rail, permission-gated Create Order CTA, and ORDER_SUMMARY card (TEST-023)', () => {
    const store = makeStore();
    const withPermissionHtml = renderToStaticMarkup(
      <Provider store={store}>
        <CustomerContextRail
          conversation={BASE_CONVERSATION}
          agents={[]}
          canAssign
          canResolve
          canCreateOrder
          tenantId="tenant-1"
        />
      </Provider>,
    );

    expect(withPermissionHtml).toContain('Create Order');
    expect(withPermissionHtml).toContain('OPX-2026-000001');
    expect(withPermissionHtml).toContain('/app/operations/orders/ord-1');
    expect(withPermissionHtml).toContain(formatBdtMinor(247000, 'en'));
    expect(withPermissionHtml).toContain('PENDING VERIFICATION');

    const withoutPermissionHtml = renderToStaticMarkup(
      <Provider store={store}>
        <CustomerContextRail
          conversation={BASE_CONVERSATION}
          agents={[]}
          canAssign={false}
          canResolve={false}
          canCreateOrder={false}
          tenantId="tenant-1"
        />
      </Provider>,
    );

    expect(withoutPermissionHtml).not.toContain('Create Order');

    const orderSummaryMessage: MessageDto = {
      id: 'msg-ord-1',
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      externalMessageId: null,
      direction: 'OUTBOUND',
      senderType: 'SYSTEM',
      messageType: 'ORDER_SUMMARY',
      body: 'Order OPX-2026-000001 (PENDING_VERIFICATION) created · 1 item(s) · Total ৳2,470',
      replyToMessageId: null,
      deliveryStatus: 'SENT',
      sentByUserId: 'user-1',
      sentByUserName: 'Operix Ops',
      providerErrorCode: null,
      providerErrorMessage: null,
      attachments: [],
      sentAt: '2026-11-25T10:05:00.000Z',
      deliveredAt: null,
      readAt: null,
      createdAt: '2026-11-25T10:05:00.000Z',
    };

    const timelineHtml = renderToStaticMarkup(
      <MessageTimelinePane
        messages={[orderSummaryMessage]}
        notes={[]}
        canViewNotes={false}
        isLoading={false}
        hasMoreOlder={false}
        isLoadingOlder={false}
        onLoadOlder={() => undefined}
        onRetryMessage={() => undefined}
        isRetryingMessage={false}
      />,
    );

    expect(timelineHtml).toContain('Order Summary Card');
    expect(timelineHtml).toContain('OPX-2026-000001');
  });

  it('masks Cost Price column without permission, highlights LOW_STOCK, and renders downloadable error CSV (TEST-047)', () => {
    const maskedHtml = renderToStaticMarkup(
      <DataTable<ProductListDto>
        data={[SAMPLE_PRODUCT]}
        columns={buildProductColumns({
          canReadCost: false,
          canAdjustStock: false,
          canManage: false,
          onAdjustStock: () => undefined,
          onEditProduct: () => undefined,
        })}
        getRowKey={(p) => p.id}
        emptyTitle="Empty"
      />,
    );

    expect(maskedHtml).not.toContain('Cost Price');
    expect(maskedHtml).not.toContain(formatBdtMinor(145000, 'en'));
    expect(maskedHtml).toContain(formatBdtMinor(240000, 'en'));
    expect(maskedHtml).toContain('LOW STOCK');

    const unmaskedHtml = renderToStaticMarkup(
      <DataTable<ProductListDto>
        data={[SAMPLE_PRODUCT]}
        columns={buildProductColumns({
          canReadCost: true,
          canAdjustStock: true,
          canManage: true,
          onAdjustStock: () => undefined,
          onEditProduct: () => undefined,
        })}
        getRowKey={(p) => p.id}
        emptyTitle="Empty"
      />,
    );

    expect(unmaskedHtml).toContain('Cost Price');
    expect(unmaskedHtml).toContain(formatBdtMinor(145000, 'en'));
    expect(unmaskedHtml).toContain('Adjust');
    expect(unmaskedHtml).toContain('Edit');

    const csvFeedbackHtml = renderToStaticMarkup(
      <CsvImportFeedbackPanel
        result={{
          importedCount: 2,
          failedCount: 1,
          errorReportUrl: '/api/v1/inbox/attachments/local-download?key=import-err.csv',
          errors: [
            {
              rowNumber: 3,
              identifier: 'BAD-SKU',
              field: 'selling_price_bdt',
              message: 'Selling price must be greater than zero',
            },
          ],
        }}
      />,
    );

    expect(csvFeedbackHtml).toContain('Imported: 2');
    expect(csvFeedbackHtml).toContain('Failed: 1');
    expect(csvFeedbackHtml).toContain('Download Error CSV');
    expect(csvFeedbackHtml).toContain(
      '/api/v1/inbox/attachments/local-download?key=import-err.csv',
    );
    expect(csvFeedbackHtml).toContain('BAD-SKU');
  });
});
