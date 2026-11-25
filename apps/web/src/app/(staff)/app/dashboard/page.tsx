'use client';

import Link from 'next/link';
import {
  Briefcase,
  Building2,
  CreditCard,
  FileSearch,
  Inbox,
  Kanban,
  KeyRound,
  Megaphone,
  Shield,
  UserRound,
  Users,
} from 'lucide-react';
import type { PermissionKey } from '@operix/contracts';
import { Card, CardContent, CardHeader, CardTitle, PageHeader, PermissionGate, StatusBadge } from '@operix/ui';
import { useGetMeQuery } from '../../../../store/api-slice';

export default function StaffDashboardPage() {
  const { data } = useGetMeQuery();
  const me = data?.data;
  const permissions = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));

  return (
    <div className="space-y-4">
      <PageHeader title="Operations Workspace" />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <PermissionGate allowed={permissions.has('inbox.conversations.read')}>
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Inbox className="h-4 w-4 text-primary" aria-hidden="true" />
                Unified Inbox
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs">
              <Link href="/app/inbox/all" className="font-medium text-primary hover:underline">
                All Conversations →
              </Link>
              <Link href="/app/inbox/assigned" className="font-medium text-primary hover:underline">
                Assigned to Me →
              </Link>
            </CardContent>
          </Card>
        </PermissionGate>

        <PermissionGate allowed={permissions.has('customers.read')}>
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <UserRound className="h-4 w-4 text-primary" aria-hidden="true" />
                Customer CRM
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs">
              <Link
                href="/app/operations/customers"
                className="font-medium text-primary hover:underline"
              >
                Customer Directory →
              </Link>
            </CardContent>
          </Card>
        </PermissionGate>

        <PermissionGate allowed={permissions.has('crm.leads.read')}>
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Briefcase className="h-4 w-4 text-primary" aria-hidden="true" />
                Sales CRM
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs">
              <Link href="/app/crm/leads" className="font-medium text-primary hover:underline">
                Prospect Leads →
              </Link>
              <Link href="/app/crm/pipeline" className="flex items-center gap-1 font-medium text-primary hover:underline">
                <Kanban className="h-3 w-3" aria-hidden="true" />
                <span>Pipeline Board →</span>
              </Link>
            </CardContent>
          </Card>
        </PermissionGate>

        <PermissionGate allowed={permissions.has('clients.read')}>
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
                Client Organizations
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs">
              <Link href="/app/clients" className="font-medium text-primary hover:underline">
                Client Directory →
              </Link>
              {permissions.has('subscriptions.read') ? (
                <Link href="/app/subscriptions" className="flex items-center gap-1 font-medium text-primary hover:underline">
                  <CreditCard className="h-3 w-3" aria-hidden="true" />
                  <span>Subscriptions & Quotas →</span>
                </Link>
              ) : null}
            </CardContent>
          </Card>
        </PermissionGate>

        <PermissionGate allowed={permissions.has('marketing.campaigns.manage')}>
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Megaphone className="h-4 w-4 text-primary" aria-hidden="true" />
                Acquisition & Referrals
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs">
              <Link href="/app/marketing/campaigns" className="font-medium text-primary hover:underline">
                Campaigns →
              </Link>
              <Link href="/app/marketing/referrals" className="font-medium text-primary hover:underline">
                Referrals →
              </Link>
            </CardContent>
          </Card>
        </PermissionGate>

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
            {permissions.has('platform.users.read') ? (
              <Link href="/platform/users" className="flex items-center gap-1 text-primary hover:underline">
                <Users className="h-3 w-3" aria-hidden="true" />
                <span>Global User Directory →</span>
              </Link>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
