import { QaSplitReviewView } from '../../../../../../features/quality/components/QaSplitReviewView';

export default async function QualityReviewDetailPage({
  params,
}: {
  params: Promise<{ reviewId: string }>;
}) {
  const { reviewId } = await params;
  return <QaSplitReviewView reviewId={reviewId} />;
}
