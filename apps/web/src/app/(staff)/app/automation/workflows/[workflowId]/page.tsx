import { WorkflowDetailView } from '../../../../../../features/automation/components/WorkflowDetailView';

export default async function AutomationWorkflowDetailPage({
  params,
}: {
  params: Promise<{ workflowId: string }>;
}) {
  const { workflowId } = await params;
  return <WorkflowDetailView workflowId={workflowId} />;
}
