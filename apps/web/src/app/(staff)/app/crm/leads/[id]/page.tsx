import { LeadDetailView } from '../../../../../../features/crm/components/LeadDetailView';

export default async function CrmLeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <LeadDetailView leadId={id} />;
}
