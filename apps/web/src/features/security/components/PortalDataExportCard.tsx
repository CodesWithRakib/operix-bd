'use client';

import { DataRequestsPanel } from './DataRequestsPanel';

export function PortalDataExportCard({ tenantId }: { tenantId?: string }) {
  return <DataRequestsPanel tenantId={tenantId} compactPortal />;
}
