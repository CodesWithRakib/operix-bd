'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  Building2,
  CreditCard,
  FileSearch,
  Inbox,
  Kanban,
  KeyRound,
  Megaphone,
  Shield,
  Truck,
  UserRound,
  Users,
} from 'lucide-react';
import type { PermissionKey } from '@operix/contracts';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  PermissionGate,
  StatusBadge,
} from '@operix/ui';
import { useGetReportQuery, useReportsTenantContext } from '../api/reports.api';
import { DataCompletenessBanner } from './DataCompletenessBanner';
import { KpiCardsGrid } from './ReportCharts';

export function StaffDashboardView() {
  const { me, isGlobalAdmin, tenantId, awaitingTenant } = useReportsTenantContext();
  const permissions = new Set<PermissionKey>((me?.permissions ?? []).map((p) => p.key));
  const canReadOpsReports = permissions.has('reports.operations.read');
  const canReadFinanceReports = permissions.has('reports.finance.read');

  const opsReportQuery = useGetReportQuery(
    { reportKey: 'operations', tenantId: tenantId || undefined, groupBy: 'day' },
    { skip: awaitingTenant || !canReadOpsReports },
  );
  const financeQuery = useGetReportQuery(
    { reportKey: 'finance', tenantId: tenantId || undefined, groupBy: 'month' },
    { skip: awaitingTenant || !canReadFinanceReports || (!isGlobalAdmin && !tenantId) },
  );

  const opsReport = opsReportQuery.data?.data ?? null;
  const financeReport = financeQuery.data?.data ?? null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Operations Workspace"
        description="Real-time KPI summary, operational alerts, and role-scoped queue navigation."
        actions={
          canReadOpsReports ? (
            <Link
              href="/app/reports/operations"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <BarChart3 className="h-3.5 w-3.5 text-primary" />
              Open Full Analytics
            </Link>
          ) : null
        }
      />

      {opsReport ? (
        <div className="space-y-3">
          {!opsReport.dataCompleteness.isComplete ? (
            <DataCompletenessBanner
              dataCompleteness={opsReport.dataCompleteness}
              courierHref="/app/operations/courier"
            />
          ) : null}

          <KpiCardsGrid cards={opsReport.kpis} />

          {opsReport.alerts.length > 0 ? (
            <Card className="border-border/60 shadow-none">
              <CardHeader className="border-b border-border/50 pb-2.5">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  Operational Attention Rail ({opsReport.alerts.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="grid gap-2 p-3 sm:grid-cols-2">
                {opsReport.alerts.map((al) => (
                  <Link
                    key={al.title}
                    href={al.href}
                    className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 p-2.5 text-xs hover:bg-muted/40"
                  >
                    <div>
                      <div className="font-semibold text-foreground">{al.title}</div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{al.detail}</p>
                    </div>
                    <Badge tone={al.severity === 'danger' ? 'danger' : al.severity === 'warning' ? 'warning' : 'info'}>
                      View →
                    </Badge>
                  </Link>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {financeReport ? (
        <Card className="border-border/60 shadow-none">
          <CardHeader className="border-b border-border/50 pb-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
                Platform SaaS & Client Contribution
              </CardTitle>
              <Badge tone="neutral">{financeReport.scopeLabel}</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              {financeReport.kpis.map((k) => (
                <div
                  key={k.key}
                  className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs"
                >
                  <span className="text-muted-foreground">{k.label}</span>
                  <div className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {k.formattedValue}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <PermissionGate allowed={permissions.has('inbox.conversations.read')}>
          <Card className="border-border/60 shadow-none">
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

        <PermissionGate allowed={permissions.has('reports.operations.read')}>
          <Card className="border-border/60 shadow-none">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Truck className="h-4 w-4 text-primary" aria-hidden="true" />
                Analytics & BI Suite
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs">
              <Link href="/app/reports/orders" className="font-medium text-primary hover:underline">
                Orders & GMV Analytics →
              </Link>
              <Link href="/app/reports/courier" className="font-medium text-primary hover:underline">
                Courier Success & RTO →
              </Link>
              <Link href="/app/reports/staff" className="font-medium text-primary hover:underline">
                Staff Utilization & QA →
              </Link>
            </CardContent>
          </Card>
        </PermissionGate>

        <PermissionGate allowed={permissions.has('customers.read')}>
          <Card className="border-border/60 shadow-none">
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
          <Card className="border-border/60 shadow-none">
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
          <Card className="border-border/60 shadow-none">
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
          <Card className="border-border/60 shadow-none">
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

        <Card className="border-border/60 shadow-none">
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

        <Card className="border-border/60 shadow-none">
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

        <Card className="border-border/60 shadow-none">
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
