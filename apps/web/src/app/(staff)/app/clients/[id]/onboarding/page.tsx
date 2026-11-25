import { OnboardingChecklistView } from '../../../../../../features/clients/components/OnboardingChecklistView';

export default async function ClientOnboardingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <OnboardingChecklistView tenantId={id} />;
}
