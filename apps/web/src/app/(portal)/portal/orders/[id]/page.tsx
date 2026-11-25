import { OrderDetailView } from '../../../../../features/orders/components/OrderDetailView';

export default async function PortalOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <OrderDetailView orderId={id} mode="portal" />;
}
