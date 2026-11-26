'use client';

import { use } from 'react';
import { PortalTicketsView } from '../../../../../features/support/components/PortalTicketsView';

export default function PortalTicketDetailPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  const { ticketId } = use(params);
  return <PortalTicketsView ticketId={ticketId} />;
}
