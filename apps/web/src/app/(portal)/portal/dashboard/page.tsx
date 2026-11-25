'use client';

import Link from 'next/link';
import { Shield, UserCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@operix/ui';
import { useGetMeQuery } from '../../../../store/api-slice';

export default function ClientPortalDashboardPage() {
  const { data } = useGetMeQuery();
  const me = data?.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Seller Portal</h1>
        <p className="text-xs text-muted-foreground">
          Strictly scoped to your authorized seller organization.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              Organization Access
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs text-muted-foreground">
            {me?.tenants.map((tenant) => (
              <p key={tenant.id} className="font-medium text-foreground">
                {tenant.name} ({tenant.slug})
              </p>
            ))}
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
              Account Security
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs">
            <Link href="/app/settings/security" className="font-medium text-primary hover:underline">
              Configure MFA & Active Sessions →
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
