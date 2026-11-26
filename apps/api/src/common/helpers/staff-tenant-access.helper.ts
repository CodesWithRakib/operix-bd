import { and, eq, gt, inArray, isNull, lte, notInArray, or } from 'drizzle-orm';
import {
  employees,
  roles,
  staffClientAssignments,
  teamClientAssignments,
  teamMembers,
  teams,
  userRoles,
  users,
} from '../../core/database/schema/index.js';
import type { OperixTx } from '../../core/database/tenant-db.service.js';

/**
 * Resolves all tenant IDs accessible to a platform staff user via EITHER:
 * 1) Effective-dated direct `staff_client_assignments` (`isActive`, `startsAt <= now`, `endsAt IS NULL OR endsAt > now`)
 * 2) Active `team_client_assignments` where the user is an active (`ACTIVE` / `ON_LEAVE`) employee in an active team.
 */
export async function resolveStaffAccessibleTenantIds(
  tx: OperixTx,
  userId: string,
  now: Date = new Date(),
): Promise<Set<string>> {
  const [directRows, teamRows] = await Promise.all([
    tx
      .select({ tenantId: staffClientAssignments.tenantId })
      .from(staffClientAssignments)
      .where(
        and(
          eq(staffClientAssignments.userId, userId),
          eq(staffClientAssignments.isActive, true),
          lte(staffClientAssignments.startsAt, now),
          or(isNull(staffClientAssignments.endsAt), gt(staffClientAssignments.endsAt, now)),
        ),
      ),
    tx
      .select({ tenantId: teamClientAssignments.tenantId })
      .from(teamClientAssignments)
      .innerJoin(teams, eq(teams.id, teamClientAssignments.teamId))
      .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
      .innerJoin(employees, eq(employees.id, teamMembers.employeeId))
      .where(
        and(
          eq(employees.userId, userId),
          notInArray(employees.employmentStatus, ['SUSPENDED', 'TERMINATED']),
          eq(teams.isActive, true),
          eq(teamClientAssignments.isActive, true),
        ),
      ),
  ]);

  const tenantIds = new Set<string>();
  for (const row of directRows) tenantIds.add(row.tenantId);
  for (const row of teamRows) tenantIds.add(row.tenantId);
  return tenantIds;
}

/**
 * Checks whether a platform staff user has direct OR team-based access to a specific tenant.
 */
export async function hasStaffTenantAccess(
  tx: OperixTx,
  userId: string,
  tenantId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [direct] = await tx
    .select({ id: staffClientAssignments.id })
    .from(staffClientAssignments)
    .where(
      and(
        eq(staffClientAssignments.userId, userId),
        eq(staffClientAssignments.tenantId, tenantId),
        eq(staffClientAssignments.isActive, true),
        lte(staffClientAssignments.startsAt, now),
        or(isNull(staffClientAssignments.endsAt), gt(staffClientAssignments.endsAt, now)),
      ),
    )
    .limit(1);

  if (direct) {
    return true;
  }

  const [viaTeam] = await tx
    .select({ id: teamClientAssignments.id })
    .from(teamClientAssignments)
    .innerJoin(teams, eq(teams.id, teamClientAssignments.teamId))
    .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
    .innerJoin(employees, eq(employees.id, teamMembers.employeeId))
    .where(
      and(
        eq(teamClientAssignments.tenantId, tenantId),
        eq(teamClientAssignments.isActive, true),
        eq(teams.isActive, true),
        eq(employees.userId, userId),
        notInArray(employees.employmentStatus, ['SUSPENDED', 'TERMINATED']),
      ),
    )
    .limit(1);

  if (viaTeam) {
    return true;
  }

  const [globalAdmin] = await tx
    .select({ code: roles.code })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(
      and(
        eq(userRoles.userId, userId),
        isNull(userRoles.tenantId),
        inArray(roles.code, ['PLATFORM_OWNER', 'PLATFORM_ADMIN']),
      ),
    )
    .limit(1);

  return Boolean(globalAdmin);
}

/**
 * Lists distinct ACTIVE platform staff users assignable to a tenant (direct OR team assignment).
 */
export async function listAssignableStaffForTenant(
  tx: OperixTx,
  tenantId: string,
  now: Date = new Date(),
): Promise<Array<{ userId: string; fullName: string; email: string }>> {
  const [directStaff, teamStaff] = await Promise.all([
    tx
      .select({
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
      })
      .from(staffClientAssignments)
      .innerJoin(users, eq(users.id, staffClientAssignments.userId))
      .where(
        and(
          eq(staffClientAssignments.tenantId, tenantId),
          eq(staffClientAssignments.isActive, true),
          lte(staffClientAssignments.startsAt, now),
          or(isNull(staffClientAssignments.endsAt), gt(staffClientAssignments.endsAt, now)),
          eq(users.status, 'ACTIVE'),
        ),
      ),
    tx
      .select({
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
      })
      .from(teamClientAssignments)
      .innerJoin(teams, eq(teams.id, teamClientAssignments.teamId))
      .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
      .innerJoin(employees, eq(employees.id, teamMembers.employeeId))
      .innerJoin(users, eq(users.id, employees.userId))
      .where(
        and(
          eq(teamClientAssignments.tenantId, tenantId),
          eq(teamClientAssignments.isActive, true),
          eq(teams.isActive, true),
          notInArray(employees.employmentStatus, ['SUSPENDED', 'TERMINATED']),
          eq(users.status, 'ACTIVE'),
        ),
      ),
  ]);

  const byUser = new Map<string, { userId: string; fullName: string; email: string }>();
  for (const row of [...directStaff, ...teamStaff]) {
    byUser.set(row.userId, row);
  }
  return Array.from(byUser.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
}
