'use client';

import { use } from 'react';
import { ShipmentDetailView } from '../../../../../../features/courier/components/ShipmentDetailView';

export default function StaffShipmentDetailPage({
  params,
}: {
  params: Promise<{ shipmentId: string }>;
}) {
  const { shipmentId } = use(params);
  return <ShipmentDetailView shipmentId={shipmentId} mode="staff" />;
}
