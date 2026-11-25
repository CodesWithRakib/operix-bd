import { ClientDetailView } from '../../../../../features/clients/components/ClientDetailView';

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ClientDetailView tenantId={id} />;
}
