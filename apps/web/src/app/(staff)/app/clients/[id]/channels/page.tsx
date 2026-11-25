import { ChannelConnectionsView } from '../../../../../../features/channels/components/ChannelConnectionsView';

export default async function ClientChannelsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ChannelConnectionsView tenantId={id} backHref={`/app/clients/${id}`} />;
}
