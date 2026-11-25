'use client';

import Link from 'next/link';
import { FileSearch, KeyRound, Shield, Users } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@operix/ui';
import { useGetMeQuery } from '../../../../store/api-slice';

export default function PlatformOverviewPage() {
  const { data } = useGetMeQuery();
  const me = data?.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Platform Admin Console</h1>
        <p className="text-xs text-muted-foreground">
          Global multi-tenant governance, RBAC administration, and security telemetry.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Users className="h-4 w-4 text-primary" aria-hidden="true" />
              Users & Offboarding
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <Link href="/platform/users" className="font-medium text-primary hover:underline">
              Open Global User Directory →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
              RBAC Matrix
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <Link href="/app/settings/roles" className="font-medium text-primary hover:underline">
              Inspect 13 Roles & 105 Keys →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileSearch className="h-4 w-4 text-primary" aria-hidden="true" />
              Audit Trail
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <Link href="/app/settings/audit-logs" className="font-medium text-primary hover:underline">
              Explore Append-Only Audit Logs →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
              Managed Tenants
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            <p>{me?.tenants.length ?? 0} tenant workspaces visible</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
