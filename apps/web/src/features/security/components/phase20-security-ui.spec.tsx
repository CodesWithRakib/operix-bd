import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  usePathname: () => '/app/settings/security',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('../../../store/api-slice', () => ({
  apiSlice: { injectEndpoints: vi.fn(() => ({ endpoints: {} })) },
  useGetMeQuery: () => ({
    isLoading: false,
    data: {
      data: {
        user: {
          id: 'u-reviewer',
          fullName: 'Security Reviewer',
          email: 'security@local.operixbd.com',
          mfaEnabled: true,
        },
        roles: [{ roleCode: 'PLATFORM_OWNER', tenantId: null }],
        tenants: [{ id: 't-1', name: 'Dhaka Style Hub', status: 'ACTIVE' }],
        permissions: [
          { key: 'security.data_requests.request' },
          { key: 'security.data_requests.approve' },
          { key: 'security.api_keys.manage' },
          { key: 'security.audit.read' },
        ],
      },
    },
  }),
  useGetSessionsQuery: () => ({ isLoading: false, error: undefined, refetch: vi.fn(), data: { data: [] } }),
  useSetupMfaMutation: () => [vi.fn(), { isLoading: false }],
  useEnableMfaMutation: () => [vi.fn(), { isLoading: false }],
  useRevokeSessionMutation: () => [vi.fn(), { isLoading: false }],
}));

vi.mock('../../../store/hooks', () => ({
  useAppSelector: () => 't-1',
}));

vi.mock('../api/security.api', () => ({
  useGetDataRequestsQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: [
        {
          id: 'req-1',
          tenantId: 't-1',
          requestType: 'EXPORT',
          subjectCustomerId: 'cust-1',
          subjectCustomerName: 'Karim Buyer',
          status: 'REQUESTED',
          requestedBy: 'u-requester',
          requestedByName: 'Ops Manager',
          approvedBy: null,
          approvedByName: null,
          exportObjectKey: null,
          downloadUrl: null,
          reason: 'Customer data portability request',
          completedAt: null,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
        {
          id: 'req-2',
          tenantId: 't-1',
          requestType: 'EXPORT',
          subjectCustomerId: null,
          subjectCustomerName: null,
          status: 'COMPLETED',
          requestedBy: 'u-requester',
          requestedByName: 'Ops Manager',
          approvedBy: 'u-reviewer',
          approvedByName: 'Security Reviewer',
          exportObjectKey: 'tenants/t-1/privacy-exports/req-2.zip',
          downloadUrl: null,
          reason: 'Monthly archive export',
          completedAt: '2026-11-27T01:00:00.000Z',
          createdAt: '2026-11-27T00:10:00.000Z',
          updatedAt: '2026-11-27T01:00:00.000Z',
        },
      ],
    },
  }),
  useCreateDataRequestMutation: () => [vi.fn(), { isLoading: false }],
  useDecideDataRequestMutation: () => [vi.fn(), { isLoading: false }],
  useLazyGetDataRequestDownloadQuery: () => [vi.fn(), { isFetching: false }],
  useGetApiKeysQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: [
        {
          id: 'key-1',
          tenantId: 't-1',
          name: 'ERP Sync Key',
          keyPrefix: 'opx_live_ab12cd34',
          permissions: ['orders.read', 'customers.read'],
          lastUsedAt: null,
          revokedAt: null,
          expiresAt: '2027-02-01T00:00:00.000Z',
          createdBy: 'u-reviewer',
          createdAt: '2026-11-27T00:00:00.000Z',
        },
      ],
    },
  }),
  useCreateApiKeyMutation: () => [vi.fn(), { isLoading: false }],
  useRevokeApiKeyMutation: () => [vi.fn(), { isLoading: false }],
  useGetConsentsQuery: () => ({
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
    data: {
      data: [
        {
          id: 'con-1',
          tenantId: 't-1',
          subjectType: 'CUSTOMER',
          subjectId: '00000000-0000-4000-8000-000000000123',
          consentType: 'WHATSAPP_OPT_IN',
          granted: true,
          evidenceRef: 'wa_msg_1001',
          recordedAt: '2026-11-27T00:00:00.000Z',
          revokedAt: null,
        },
      ],
    },
  }),
  useCreateConsentMutation: () => [vi.fn(), { isLoading: false }],
}));

import { DataRequestsPanel } from './DataRequestsPanel';
import { ApiKeysPanel } from './ApiKeysPanel';
import { ConsentLedgerPanel } from './ConsentLedgerPanel';
import { PortalDataExportCard } from './PortalDataExportCard';
import SecuritySettingsPage from '../../../app/(staff)/app/settings/security/page';

describe('Phase 20 Security & Privacy UI', () => {
  it('renders security settings tabs, maker-checker buttons, scoped API key prefix, and consent ledger', () => {
    const pageHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <SecuritySettingsPage />
      </NextIntlClientProvider>,
    );
    expect(pageHtml).toContain('TOTP MFA &amp; Sessions');
    expect(pageHtml).toContain('Data Export &amp; Deletion');
    expect(pageHtml).toContain('Scoped API Keys');
    expect(pageHtml).toContain('Consent Ledger');

    const privacyHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <DataRequestsPanel tenantId="t-1" />
      </NextIntlClientProvider>,
    );
    expect(privacyHtml).toContain('Karim Buyer');
    expect(privacyHtml).toContain('Approve');
    expect(privacyHtml).toContain('Download ZIP');

    const keysHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <ApiKeysPanel tenantId="t-1" />
      </NextIntlClientProvider>,
    );
    expect(keysHtml).toContain('ERP Sync Key');
    expect(keysHtml).toContain('opx_live_ab12cd34');
    expect(keysHtml).toContain('Revoke');

    const consentHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <ConsentLedgerPanel tenantId="t-1" />
      </NextIntlClientProvider>,
    );
    expect(consentHtml).toContain('WHATSAPP_OPT_IN');
    expect(consentHtml).toContain('GRANTED');
    expect(consentHtml).toContain('wa_msg_1001');

    const portalHtml = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" timeZone="Asia/Dhaka" messages={enMessages}>
        <PortalDataExportCard tenantId="t-1" />
      </NextIntlClientProvider>,
    );
    expect(portalHtml).toContain('Data Portability &amp; Tenant Export');
    expect(portalHtml).toContain('Request Export');
  });
});
