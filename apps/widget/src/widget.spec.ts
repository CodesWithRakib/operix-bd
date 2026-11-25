import { describe, expect, it } from 'vitest';
import { buildSessionStorageKey, mergeIncomingWidgetMessage } from './transport';
import type { WidgetMessageItem } from './types';

describe('Phase 08 Embeddable Website Chat Widget Helpers', () => {
  it('merges optimistic visitor tempId bubbles seamlessly with persisted server message', () => {
    const pending: WidgetMessageItem = {
      id: 'tmp_101',
      tempId: 'tmp_101',
      conversationId: 'pending',
      direction: 'INBOUND',
      senderType: 'CUSTOMER',
      body: 'আমার অর্ডার স্ট্যাটাস কী?',
      deliveryStatus: 'QUEUED',
      createdAt: '2026-11-25T15:00:00.000Z',
      pendingLocal: true,
    };

    const serverConfirmed: WidgetMessageItem = {
      id: '11111111-1111-1111-1111-111111111111',
      tempId: 'tmp_101',
      conversationId: '22222222-2222-2222-2222-222222222222',
      direction: 'INBOUND',
      senderType: 'CUSTOMER',
      body: 'আমার অর্ডার স্ট্যাটাস কী?',
      deliveryStatus: 'DELIVERED',
      createdAt: '2026-11-25T15:00:01.000Z',
    };

    const list1 = mergeIncomingWidgetMessage([], pending);
    expect(list1).toHaveLength(1);
    expect(list1[0]?.pendingLocal).toBe(true);

    const list2 = mergeIncomingWidgetMessage(list1, serverConfirmed);
    expect(list2).toHaveLength(1);
    expect(list2[0]?.id).toBe(serverConfirmed.id);
    expect(list2[0]?.pendingLocal).toBe(false);
    expect(buildSessionStorageKey('opx_wk_123')).toBe('operix_widget_session:opx_wk_123');
  });
});
