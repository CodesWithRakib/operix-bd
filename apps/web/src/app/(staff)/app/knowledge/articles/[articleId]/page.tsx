import { KnowledgeArticleDetailView } from '../../../../../../features/knowledge/components/KnowledgeArticleDetailView';

export default async function KnowledgeArticleDetailPage({
  params,
}: {
  params: Promise<{ articleId: string }>;
}) {
  const { articleId } = await params;
  return <KnowledgeArticleDetailView articleId={articleId} />;
}
