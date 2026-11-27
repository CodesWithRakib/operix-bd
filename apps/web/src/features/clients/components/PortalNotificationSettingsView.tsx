'use client';

import { NotificationPreferencesView } from '../../notifications/components/NotificationPreferencesView';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, Mail } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  PageHeader,
  Switch,
} from '@operix/ui';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import { useGetClientDetailQuery } from '../api/clients.api';

interface PortalNotificationPrefs {
  approvalAlerts: boolean;
  ticketReplies: boolean;
  codEscalations: boolean;
  billingDigest: boolean;
}

const DEFAULT_PREFS: PortalNotificationPrefs = {
  approvalAlerts: true,
  ticketReplies: true,
  codEscalations: true,
  billingDigest: true,
};

export function PortalNotificationSettingsView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canReadClient = permSet.has('clients.read');
  const detailQuery = useGetClientDetailQuery(tenantId, { skip: !tenantId || !canReadClient });
  const detail = detailQuery.data?.data;

  const storageKey = tenantId ? `operix_portal_notif_prefs_${tenantId}` : '';
  const [prefs, setPrefs] = useState<PortalNotificationPrefs>(DEFAULT_PREFS);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        setPrefs({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<PortalNotificationPrefs>) });
      }
    } catch {
      setPrefs(DEFAULT_PREFS);
    }
  }, [storageKey]);

  const toggle = (key: keyof PortalNotificationPrefs, next: boolean) => {
    const updated = { ...prefs, [key]: next };
    setPrefs(updated);
    if (storageKey && typeof window !== 'undefined') {
      window.localStorage.setItem(storageKey, JSON.stringify(updated));
      setSavedNotice(true);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notification Preferences"
        description="Manage which seller portal alerts and escalation summaries you want prioritized."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/portal/notifications">
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>View Active Notifications</span>
            </Link>
          </Button>
        }
      />

      {savedNotice ? (
        <div className="rounded-xl border-0 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
          Notification preferences saved on this device for {detail?.tenant.name ?? 'your organization'}.
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Portal Alert Subscriptions</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border/30 text-xs">
          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="font-medium text-foreground">High-Value Cancellation & Refund Approvals</p>
              <p className="text-muted-foreground">
                Highlight new client approval requests immediately on Portal Dashboard and Alerts.
              </p>
            </div>
            <Switch
              checked={prefs.approvalAlerts}
              onCheckedChange={(v) => toggle('approvalAlerts', v)}
            />
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="font-medium text-foreground">Support Ticket Replies & CSAT Prompts</p>
              <p className="text-muted-foreground">
                Surface tickets in WAITING_ON_CLIENT or newly RESOLVED states.
              </p>
            </div>
            <Switch
              checked={prefs.ticketReplies}
              onCheckedChange={(v) => toggle('ticketReplies', v)}
            />
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="font-medium text-foreground">COD & Courier Exception Escalations</p>
              <p className="text-muted-foreground">
                Alert escalation contacts when courier RTO or COD discrepancies require review.
              </p>
            </div>
            <Switch
              checked={prefs.codEscalations}
              onCheckedChange={(v) => toggle('codEscalations', v)}
            />
          </div>
          <div className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="font-medium text-foreground">Billing & Quota Threshold Warnings (80% / 100%)</p>
              <p className="text-muted-foreground">
                Receive reminders for upcoming invoices and monthly plan quota thresholds.
              </p>
            </div>
            <Switch
              checked={prefs.billingDigest}
              onCheckedChange={(v) => toggle('billingDigest', v)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Designated Escalation Contact</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-medium text-foreground">
              {detail?.profile?.escalationContactName ?? me?.user.fullName ?? 'Primary Owner'}
            </p>
            <p className="text-muted-foreground">
              {detail?.profile?.escalationPhone ?? 'No escalation phone configured'} · Signed in as{' '}
              {me?.user.email}
            </p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href="/portal/settings/business">Update Escalation Contact</Link>
          </Button>
        </CardContent>
      </Card>

      <NotificationPreferencesView isPortal />
    </div>
  );
}
