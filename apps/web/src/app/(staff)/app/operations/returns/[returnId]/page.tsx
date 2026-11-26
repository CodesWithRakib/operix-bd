'use client';

import { use } from 'react';
import { ReturnDetailView } from '../../../../../../features/returns/components/ReturnDetailView';

export default function StaffReturnDetailPage({
  params,
}: {
  params: Promise<{ returnId: string }>;
}) {
  const { returnId } = use(params);
  return <ReturnDetailView returnId={returnId} mode="staff" />;
}
