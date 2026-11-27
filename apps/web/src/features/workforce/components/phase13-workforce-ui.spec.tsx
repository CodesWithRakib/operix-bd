import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShiftHandoverForm } from './ShiftsScheduleView';

describe('Phase 13 Workforce & Tasks UI Components (TEST-053)', () => {
  it('renders Shift Handover form cleanly with colleague reassignment selector and open tasks checklist', () => {
    const html = renderToStaticMarkup(
      createElement(ShiftHandoverForm, {
        shift: {
          id: 'shift-1',
          employeeId: 'emp-1',
          userId: 'user-1',
          employeeName: 'Nusrat Jahan',
          employeeCode: 'OPX-EMP-003',
          shiftDate: '2026-11-26',
          startTime: '2026-11-26T03:00:00.000Z',
          endTime: '2026-11-26T11:00:00.000Z',
          status: 'ACTIVE',
          handoverNotes: null,
          leaveConflictWarning: false,
          createdAt: '2026-11-26T02:00:00.000Z',
          updatedAt: '2026-11-26T02:00:00.000Z',
        },
        colleagues: [
          {
            userId: 'user-2',
            fullName: 'Tariqul Haque (Team Lead)',
            employeeCode: 'OPX-EMP-005',
          },
        ],
        openTasks: [
          {
            id: 'task-1',
            tenantId: 'tenant-1',
            title: 'Follow up Steadfast UNKNOWN parcel',
            description: null,
            taskType: 'COURIER_RECONCILE',
            priority: 'HIGH',
            status: 'OPEN',
            assignedUserId: 'user-1',
            assignedUserName: 'Nusrat Jahan',
            createdBy: 'user-2',
            createdByName: 'Sadia Chowdhury',
            relatedEntityType: null,
            relatedEntityId: null,
            dueAt: null,
            completedAt: null,
            createdAt: '2026-11-26T04:00:00.000Z',
            updatedAt: '2026-11-26T04:00:00.000Z',
            commentsCount: 1,
          },
        ],
        isSubmitting: false,
        onClose: () => undefined,
        onSubmit: async () => undefined,
      }),
    );

    expect(html).toContain('Handover Notes');
    expect(html).toContain('Reassign Pending Tasks To');
    expect(html).toContain('Follow up Steadfast UNKNOWN parcel');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('No task reassignment (notes only)');
    expect(html).toContain('Complete Shift Handover');
  });
});
