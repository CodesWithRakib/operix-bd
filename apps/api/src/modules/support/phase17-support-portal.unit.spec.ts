import { describe, expect, it } from 'vitest';
import {
  CLIENT_ROLE_CODES,
  InvitePortalMemberSchema,
  type TicketMessageDto,
} from '@operix/contracts';
import {
  isValidTicketTransition,
  sanitizeTicketMessagesForViewer,
} from './tickets.service.js';

describe('Phase 17 Unit Tests — Portal Invites, Internal Note Isolation & Ticket State Machine (TEST-061, TEST-062, TEST-109, TEST-110)', () => {
  it('[TEST-061] InvitePortalMemberSchema strictly permits only CLIENT_* role codes and rejects PLATFORM_* roles', () => {
    expect(CLIENT_ROLE_CODES).toEqual([
      'CLIENT_OWNER',
      'CLIENT_MANAGER',
      'CLIENT_STAFF',
      'CLIENT_FINANCE_VIEWER',
    ]);

    expect(
      InvitePortalMemberSchema.safeParse({
        email: 'staff.new@example.com',
        roleCode: 'CLIENT_STAFF',
      }).success,
    ).toBe(true);

    expect(
      InvitePortalMemberSchema.safeParse({
        email: 'bad.actor@example.com',
        roleCode: 'PLATFORM_ADMIN',
      }).success,
    ).toBe(false);

    expect(
      InvitePortalMemberSchema.safeParse({
        email: 'bad.actor2@example.com',
        roleCode: 'OPERATIONS_MANAGER',
      }).success,
    ).toBe(false);
  });

  it('[TEST-062, TEST-110] ticket message serializer strips isInternalNote=true rows for client roles while keeping them for staff', () => {
    const raw: TicketMessageDto[] = [
      {
        id: 'm1',
        tenantId: 't1',
        ticketId: 'k1',
        senderUserId: 'u1',
        senderName: 'Client Owner',
        senderIsStaff: false,
        isInternalNote: false,
        body: 'Order delayed?',
        attachments: [],
        createdAt: new Date().toISOString(),
      },
      {
        id: 'm2',
        tenantId: 't1',
        ticketId: 'k1',
        senderUserId: 'u2',
        senderName: 'Support Agent',
        senderIsStaff: true,
        isInternalNote: true,
        body: 'INTERNAL: courier hub backlog',
        attachments: [],
        createdAt: new Date().toISOString(),
      },
      {
        id: 'm3',
        tenantId: 't1',
        ticketId: 'k1',
        senderUserId: 'u2',
        senderName: 'Support Agent',
        senderIsStaff: true,
        isInternalNote: false,
        body: 'We escalated with Steadfast and it will deliver today.',
        attachments: [],
        createdAt: new Date().toISOString(),
      },
    ];

    const clientView = sanitizeTicketMessagesForViewer(raw, false);
    expect(clientView.map((m) => m.id)).toEqual(['m1', 'm3']);
    expect(clientView.some((m) => m.body.includes('INTERNAL'))).toBe(false);

    const staffView = sanitizeTicketMessagesForViewer(raw, true);
    expect(staffView.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('[TEST-109] enforces valid support ticket state transitions including WAITING_ON_CLIENT pause/resume and terminal CLOSED state', () => {
    expect(isValidTicketTransition('OPEN', 'IN_PROGRESS')).toBe(true);
    expect(isValidTicketTransition('IN_PROGRESS', 'WAITING_ON_CLIENT')).toBe(true);
    expect(isValidTicketTransition('WAITING_ON_CLIENT', 'IN_PROGRESS')).toBe(true);
    expect(isValidTicketTransition('IN_PROGRESS', 'RESOLVED')).toBe(true);
    expect(isValidTicketTransition('RESOLVED', 'CLOSED')).toBe(true);
    expect(isValidTicketTransition('RESOLVED', 'IN_PROGRESS')).toBe(true);
    expect(isValidTicketTransition('CLOSED', 'IN_PROGRESS')).toBe(false);
    expect(isValidTicketTransition('CLOSED', 'OPEN')).toBe(false);
  });
});
