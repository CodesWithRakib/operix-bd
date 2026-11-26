'use client';

import { use } from 'react';
import { PortalInboxView } from '../../../../../features/clients/components/PortalInboxView';

export default function PortalInboxDetailPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = use(params);
  return <PortalInboxView initialConversationId={conversationId} />;
}
