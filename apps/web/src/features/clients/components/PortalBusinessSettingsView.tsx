'use client';

import { useState } from 'react';
import { Building2, Shield } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PageHeader,
  StateBoundary,
  Switch,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { PortalDataExportCard } from '../../security/components/PortalDataExportCard';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppSelector } from '../../../store/hooks';
import {
  useGetClientDetailQuery,
  useUpdateClientProfileMutation,
  useUpdateTenantSettingsMutation,
} from '../api/clients.api';

export function PortalBusinessSettingsView() {
  const meQuery = useGetMeQuery();
  const me = meQuery.data?.data;
  const tenantId = useAppSelector((s) => s.ui.activeTenantId) ?? me?.tenants[0]?.id ?? '';
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canUpdate = permSet.has('clients.update');

  const detailQuery = useGetClientDetailQuery(tenantId, { skip: !tenantId });
  const [updateProfile, { isLoading: isSavingProfile }] = useUpdateClientProfileMutation();
  const [updateSettings, { isLoading: isSavingSettings }] = useUpdateTenantSettingsMutation();

  const detail = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);

  const [brandName, setBrandName] = useState<string | null>(null);
  const [escalationName, setEscalationName] = useState<string | null>(null);
  const [escalationPhone, setEscalationPhone] = useState<string | null>(null);
  const [returnAddress, setReturnAddress] = useState<string | null>(null);
  const [refundPolicy, setRefundPolicy] = useState<string | null>(null);
  const [deliveryPolicy, setDeliveryPolicy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail?.profile || !canUpdate) return;
    setNotice(null);
    setSaveErr(null);
    try {
      await updateProfile({
        tenantId,
        body: {
          brandName: brandName ?? detail.profile.brandName,
          escalationContactName: escalationName ?? detail.profile.escalationContactName,
          escalationPhone: escalationPhone ?? detail.profile.escalationPhone,
          returnAddress: returnAddress ?? detail.profile.returnAddress,
          refundPolicyText: refundPolicy ?? detail.profile.refundPolicyText,
          deliveryPolicyText: deliveryPolicy ?? detail.profile.deliveryPolicyText,
        },
      }).unwrap();
      setNotice('Business profile and escalation contacts saved.');
    } catch (err) {
      const parsed = parseRtkError(err);
      setSaveErr(parsed?.message ?? 'Failed saving profile changes.');
    }
  };

  const toggleSetting = async (
    key: 'codVerificationRequired' | 'portalShowConversations' | 'requireMfaForMembers',
    value: boolean,
  ) => {
    if (!canUpdate) return;
    setNotice(null);
    setSaveErr(null);
    try {
      await updateSettings({ tenantId, body: { [key]: value } }).unwrap();
      setNotice('Portal governance setting updated.');
    } catch (err) {
      const parsed = parseRtkError(err);
      setSaveErr(parsed?.message ?? 'Failed updating governance setting.');
    }
  };

  return (
    <StateBoundary
      isLoading={detailQuery.isLoading}
      isForbidden={parsedErr?.status === 403}
      errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
      requestId={parsedErr?.requestId}
      onRetry={() => void detailQuery.refetch()}
      isEmpty={!detail}
    >
      {detail ? (
        <div className="space-y-4">
          <PageHeader
            title="Business Profile & Portal Rules"
            description="Maintain seller brand identity, return center address, escalation phone, and portal visibility controls."
          />

          {notice ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              {notice}
            </div>
          ) : null}
          {saveErr ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {saveErr}
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Seller Business Profile</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3 text-xs">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="pb-brand">Brand Name</Label>
                    <Input
                      id="pb-brand"
                      disabled={!canUpdate}
                      value={brandName ?? detail.profile?.brandName ?? ''}
                      onChange={(e) => setBrandName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="pb-esc-name">Escalation Contact</Label>
                    <Input
                      id="pb-esc-name"
                      disabled={!canUpdate}
                      value={escalationName ?? detail.profile?.escalationContactName ?? ''}
                      onChange={(e) => setEscalationName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="pb-esc-phone">Escalation Phone (+8801...)</Label>
                    <Input
                      id="pb-esc-phone"
                      disabled={!canUpdate}
                      value={escalationPhone ?? detail.profile?.escalationPhone ?? ''}
                      onChange={(e) => setEscalationPhone(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="pb-return-addr">Warehouse / Return Address</Label>
                  <Input
                    id="pb-return-addr"
                    disabled={!canUpdate}
                    value={returnAddress ?? detail.profile?.returnAddress ?? ''}
                    onChange={(e) => setReturnAddress(e.target.value)}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="pb-refund-policy">Refund Policy</Label>
                    <Textarea
                      id="pb-refund-policy"
                      rows={3}
                      disabled={!canUpdate}
                      value={refundPolicy ?? detail.profile?.refundPolicyText ?? ''}
                      onChange={(e) => setRefundPolicy(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="pb-delivery-policy">Delivery Policy</Label>
                    <Textarea
                      id="pb-delivery-policy"
                      rows={3}
                      disabled={!canUpdate}
                      value={deliveryPolicy ?? detail.profile?.deliveryPolicyText ?? ''}
                      onChange={(e) => setDeliveryPolicy(e.target.value)}
                    />
                  </div>
                </div>

                {canUpdate ? (
                  <Button type="submit" size="sm" disabled={isSavingProfile}>
                    {isSavingProfile ? 'Saving...' : 'Save Business Profile'}
                  </Button>
                ) : null}
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>COD & Portal Visibility Controls</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border/50 text-xs">
              {detail.settings ? (
                <>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="font-medium text-foreground">COD Verification Required</p>
                      <p className="text-muted-foreground">
                        Route Cash-on-Delivery orders through Operix phone confirmation before courier dispatch.
                      </p>
                    </div>
                    <Switch
                      aria-label="COD Verification Required"
                      checked={detail.settings.codVerificationRequired}
                      disabled={!canUpdate || isSavingSettings}
                      onCheckedChange={(v) => void toggleSetting('codVerificationRequired', v)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="font-medium text-foreground">
                        Show Customer Conversations in Seller Portal
                      </p>
                      <p className="text-muted-foreground">
                        When disabled, portal members cannot view customer inbox threads. Internal notes are always hidden.
                      </p>
                    </div>
                    <Switch
                      aria-label="Show Customer Conversations in Seller Portal"
                      checked={detail.settings.portalShowConversations}
                      disabled={!canUpdate || isSavingSettings}
                      onCheckedChange={(v) => void toggleSetting('portalShowConversations', v)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="font-medium text-foreground">
                        Require TOTP MFA for Organization Members
                      </p>
                      <p className="text-muted-foreground">
                        Require two-factor authentication for all team logins in this tenant.
                      </p>
                    </div>
                    <Switch
                      aria-label="Require TOTP MFA for Organization Members"
                      checked={detail.settings.requireMfaForMembers}
                      disabled={!canUpdate || isSavingSettings}
                      onCheckedChange={(v) => void toggleSetting('requireMfaForMembers', v)}
                    />
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>

          <PortalDataExportCard tenantId={tenantId || undefined} />
        </div>
      ) : null}
    </StateBoundary>
  );
}
