import { describe, expect, it, vi } from 'vitest';
import { AttendanceService } from './attendance.service.js';
import { LeavesService } from './leaves.service.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';

function makePrincipal(userId: string): AuthenticatedPrincipal {
  return {
    userId,
    email: 'ops@local.operixbd.com',
    fullName: 'Ops Manager',
    phone: null,
    isPlatformStaff: true,
    sessionId: '00000000-0000-0000-0000-000000000010',
    tokenVersion: 1,
    mfaEnabled: true,
    mfaVerified: true,
    mfaEnrollmentRequired: false,
    activeTenantId: null,
    authTransport: 'cookie',
    roles: [],
    globalPermissions: new Map([['workforce.shifts.manage', 'GLOBAL']]),
    tenantPermissions: new Map(),
    effectivePermissions: new Map([['workforce.shifts.manage', 'GLOBAL']]),
  };
}

describe('Phase 13 Workforce Services Unit Specs (TEST-049)', () => {
  it('blocks attendance corrections without reason >= 5 characters', async () => {
    const attendanceService = new AttendanceService(
      {} as never,
      { record: vi.fn() } as never,
    );

    await expect(
      attendanceService.correctAttendance({
        principal: makePrincipal('00000000-0000-0000-0000-000000000001'),
        attendanceId: '00000000-0000-0000-0000-000000000099',
        dto: { correctionReason: 'fix' },
        ipAddress: null,
      }),
    ).rejects.toThrow(/at least 5 characters/i);
  });

  it('blocks self-approval of own leave request cleanly', async () => {
    const selfUserId = '00000000-0000-0000-0000-000000000001';
    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([
                  {
                    leave: {
                      id: 'lv-1',
                      employeeId: 'emp-1',
                      leaveType: 'CASUAL',
                      startDate: '2026-12-01',
                      endDate: '2026-12-02',
                      reason: 'Family function',
                      status: 'PENDING',
                    },
                    employeeUserId: selfUserId,
                    employeeCode: 'OPX-EMP-002',
                    employeeName: 'Ops Manager',
                  },
                ]),
              }),
            }),
          }),
        }),
      }),
    };

    const leavesService = new LeavesService(
      { withPlatformScope: async (fn: (tx: unknown) => Promise<unknown>) => fn(mockTx) } as never,
      { record: vi.fn() } as never,
      { writeInTx: vi.fn(), notifyRelayBestEffort: vi.fn() } as never,
    );

    await expect(
      leavesService.decideLeave({
        principal: makePrincipal(selfUserId),
        leaveId: 'lv-1',
        dto: { decision: 'APPROVED' },
        ipAddress: null,
      }),
    ).rejects.toThrow(/cannot approve or reject their own leave/i);
  });
});
