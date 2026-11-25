'use client';

import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@operix/ui';
import { useGetMeQuery } from '../../../../../store/api-slice';

export default function ProfileSettingsPage() {
  const { data } = useGetMeQuery();
  const me = data?.data;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Profile & Access Summary</h1>
        <p className="text-xs text-muted-foreground">
          Identity attributes, assigned roles, and effective permission keys evaluated server-side.
        </p>
      </div>

      <Card className="border-border/70">
        <CardHeader>
          <CardTitle className="text-sm">Identity Details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-xs sm:grid-cols-2">
          <div>
            <p className="text-muted-foreground">Full Name</p>
            <p className="font-medium text-foreground">{me?.user.fullName}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Email Address</p>
            <p className="font-medium text-foreground">{me?.user.email}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Account Type</p>
            <p className="font-medium text-foreground">
              {me?.user.isPlatformStaff ? 'Operix Internal Staff' : 'Client Seller Member'}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Password & MFA</p>
            <div className="mt-0.5 flex items-center gap-2">
              <StatusBadge status={me?.user.mfaEnabled ? 'ACTIVE' : 'PENDING'} />
              <Link href="/forgot-password" className="text-primary hover:underline">
                Reset Password
              </Link>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/70">
        <CardHeader>
          <CardTitle className="text-sm">
            Effective Permissions ({me?.permissions.length ?? 0})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {me?.permissions.map((perm) => (
              <div
                key={perm.key}
                className="flex items-center justify-between rounded border border-border/50 bg-muted/30 px-2.5 py-1.5 text-xs"
              >
                <span className="truncate font-mono text-[11px]">{perm.key}</span>
                <span className="ml-2 shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  {perm.scope}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
