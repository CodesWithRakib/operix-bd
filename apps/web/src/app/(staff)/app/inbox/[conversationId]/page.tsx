import { InboxShell } from '../../../../../features/inbox/components/InboxShell';

export default async function InboxConversationDetailPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;
  return <InboxShell initialQueue="all" initialConversationId={conversationId} />;
}
