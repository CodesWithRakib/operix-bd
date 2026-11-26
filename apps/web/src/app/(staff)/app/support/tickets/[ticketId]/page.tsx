'use client';

import { use } from 'react';
import { StaffTicketsView } from '../../../../../../features/support/components/StaffTicketsView';

export default function StaffSupportTicketDetailPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  const { ticketId } = use(params);
  return <StaffTicketsView ticketId={ticketId} />;
}
