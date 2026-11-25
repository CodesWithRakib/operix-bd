'use client';

import Link from 'next/link';
import { Shield, Users, FileSearch, KeyRound } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@operix/ui';
import { useGetMeQuery } from '../../../../store/api-slice';

export default function StaffDashboardPage() {
  const { data } = useGetMeQuery();
  const me = data?.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Operations Workspace</h1>
        <p className="text-xs text-muted-foreground">
          Authenticated session context, active tenant bindings, and security posture.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
                Account Security
              </span>
              <StatusBadge status={me?.user.mfaEnabled ? 'ACTIVE' : 'PENDING'} />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>MFA Enrolled: {me?.user.mfaEnabled ? 'Yes (TOTP Active)' : 'Not configured'}</p>
            <Link href="/app/settings/security" className="inline-block font-medium text-primary hover:underline">
              Manage MFA & Active Sessions →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
              Assigned Roles ({me?.roles.length ?? 0})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs">
            {me?.roles.map((r) => (
              <div key={`${r.roleId}-${r.tenantId ?? 'global'}`} className="flex items-center justify-between rounded border border-border/50 px-2 py-1">
                <span className="font-medium text-foreground">{r.roleCode}</span>
                <span className="text-muted-foreground">{r.tenantId ? 'Tenant Scoped' : 'Global'}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileSearch className="h-4 w-4 text-primary" aria-hidden="true" />
              Governance & Directory
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <Link href="/app/settings/audit-logs" className="block text-primary hover:underline">
              Inspect Immutable Audit Logs →
            </Link>
            <Link href="/app/settings/roles" className="block text-primary hover:underline">
              View 13-Role RBAC Scope Matrix →
            </Link>
            <Link href="/platform/users" className="flex items-center gap-1 text-primary hover:underline">
              <Users className="h-3 w-3" aria-hidden="true" />
              <span>Global User Directory →</span>
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
