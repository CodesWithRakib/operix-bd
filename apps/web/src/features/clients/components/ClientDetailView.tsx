'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, ClipboardList, Focus, Plug, ShieldOff, UserPlus } from 'lucide-react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  ConfirmDialog,
  Input,
  Label,
  PageHeader,
  SelectField,
  StateBoundary,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useGetMeQuery } from '../../../store/api-slice';
import { useAppDispatch } from '../../../store/hooks';
import { setActiveTenantId } from '../../../store/ui-slice';
import {
  useGetClientDetailQuery,
  useGetPlatformStaffOptionsQuery,
  usePutBusinessHoursMutation,
  usePutStaffAssignmentsMutation,
  useSuspendClientMutation,
  useUpdateClientProfileMutation,
  useUpdateTenantSettingsMutation,
} from '../api/clients.api';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function ClientDetailView({ tenantId }: { tenantId: string }) {
  const dispatch = useAppDispatch();
  const meQuery = useGetMeQuery();
  const detailQuery = useGetClientDetailQuery(tenantId);
  const staffQuery = useGetPlatformStaffOptionsQuery();

  const [updateProfile, { isLoading: isSavingProfile }] = useUpdateClientProfileMutation();
  const [updateSettings, { isLoading: isSavingSettings }] = useUpdateTenantSettingsMutation();
  const [putHours, { isLoading: isSavingHours }] = usePutBusinessHoursMutation();
  const [putStaff, { isLoading: isSavingStaff }] = usePutStaffAssignmentsMutation();
  const [suspendClient, { isLoading: isSuspending }] = useSuspendClientMutation();

  const detail = detailQuery.data?.data;
  const parsedErr = parseRtkError(detailQuery.error);
  const permSet = new Set(meQuery.data?.data.permissions.map((p) => p.key) ?? []);

  const [brandName, setBrandName] = useState<string | null>(null);
  const [escalationName, setEscalationName] = useState<string | null>(null);
  const [escalationPhone, setEscalationPhone] = useState<string | null>(null);
  const [returnAddress, setReturnAddress] = useState<string | null>(null);
  const [refundPolicy, setRefundPolicy] = useState<string | null>(null);
  const [deliveryPolicy, setDeliveryPolicy] = useState<string | null>(null);

  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [selectedStaffRole, setSelectedStaffRole] = useState('OPERATIONS_EXECUTIVE');
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail?.profile) return;
    setFeedback(null);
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
    setFeedback('Client profile saved cleanly.');
  };

  const toggleSetting = async (field: 'codVerificationRequired' | 'portalShowConversations' | 'aiEnabled' | 'requireMfaForMembers', value: boolean) => {
    setFeedback(null);
    await updateSettings({ tenantId, body: { [field]: value } }).unwrap();
    setFeedback('Operational settings updated.');
  };

  const toggleDayOpen = async (dayOfWeek: number, isOpen: boolean) => {
    if (!detail) return;
    const nextHours = detail.businessHours.map((h) =>
      h.dayOfWeek === dayOfWeek ? { ...h, isOpen } : h,
    );
    await putHours({
      tenantId,
      body: {
        hours: nextHours,
        holidays: detail.holidays.map((h) => ({ holidayDate: h.holidayDate, name: h.name })),
      },
    }).unwrap();
    setFeedback('Business hours updated.');
  };

  const addStaffAssignment = async () => {
    if (!detail || !selectedStaffId) return;
    const existing = detail.staffAssignments.filter((a) => a.userId !== selectedStaffId);
    await putStaff({
      tenantId,
      body: {
        assignments: [
          ...existing.map((a) => ({ userId: a.userId, assignmentRole: a.assignmentRole })),
          { userId: selectedStaffId, assignmentRole: selectedStaffRole },
        ],
      },
    }).unwrap();
    setSelectedStaffId('');
    setFeedback('Staff whitelist assignment updated.');
  };

  const removeStaffAssignment = async (userId: string) => {
    if (!detail) return;
    await putStaff({
      tenantId,
      body: {
        assignments: detail.staffAssignments
          .filter((a) => a.userId !== userId)
          .map((a) => ({ userId: a.userId, assignmentRole: a.assignmentRole })),
      },
    }).unwrap();
    setFeedback('Staff assignment removed.');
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
          <div className="flex items-center gap-2 text-xs">
            <Link href="/app/clients" className="inline-flex items-center gap-1 text-primary hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Clients</span>
            </Link>
          </div>

          <PageHeader
            title={detail.tenant.name}
            description={`Slug: ${detail.tenant.slug} • Timezone: ${detail.tenant.timezone} • Currency: ${detail.tenant.currency}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={detail.tenant.status} />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => dispatch(setActiveTenantId(detail.tenant.id))}
                >
                  <Focus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Focus Workspace</span>
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/app/clients/${detail.tenant.id}/onboarding`}>
                    <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Onboarding Checklist</span>
                  </Link>
                </Button>
                {permSet.has('channels.read') ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/app/clients/${detail.tenant.id}/channels`}>
                      <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Channels &amp; Social</span>
                    </Link>
                  </Button>
                ) : null}
                {permSet.has('clients.suspend') && detail.tenant.status !== 'SUSPENDED' ? (
                  <Button variant="destructive" size="sm" onClick={() => setSuspendOpen(true)}>
                    <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Suspend Client</span>
                  </Button>
                ) : null}
              </div>
            }
          />

          {feedback ? (
            <div className="flex items-center gap-2 rounded-xl border-0 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{feedback}</span>
            </div>
          ) : null}

          <Tabs defaultValue="profile">
            <TabsList>
              <TabsTrigger value="profile">Brand & Policies</TabsTrigger>
              <TabsTrigger value="settings">Operational Settings</TabsTrigger>
              <TabsTrigger value="hours">Business Hours (BST)</TabsTrigger>
              <TabsTrigger value="staff">Assigned Operix Staff</TabsTrigger>
            </TabsList>

            <TabsContent value="profile">
              <Card>
                <CardHeader>
                  <CardTitle>Client Profile & Escalation Contact</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={saveProfile} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="cp-brand">Brand Name</Label>
                        <Input
                          id="cp-brand"
                          value={brandName ?? detail.profile?.brandName ?? ''}
                          onChange={(e) => setBrandName(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="cp-esc-name">Escalation Contact</Label>
                        <Input
                          id="cp-esc-name"
                          value={escalationName ?? detail.profile?.escalationContactName ?? ''}
                          onChange={(e) => setEscalationName(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="cp-esc-phone">Escalation Phone</Label>
                        <Input
                          id="cp-esc-phone"
                          value={escalationPhone ?? detail.profile?.escalationPhone ?? ''}
                          onChange={(e) => setEscalationPhone(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cp-ret-addr">Return Hub Address</Label>
                      <Input
                        id="cp-ret-addr"
                        value={returnAddress ?? detail.profile?.returnAddress ?? ''}
                        onChange={(e) => setReturnAddress(e.target.value)}
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="cp-refund">Refund Policy</Label>
                        <Textarea
                          id="cp-refund"
                          rows={3}
                          value={refundPolicy ?? detail.profile?.refundPolicyText ?? ''}
                          onChange={(e) => setRefundPolicy(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="cp-delivery">Delivery Policy</Label>
                        <Textarea
                          id="cp-delivery"
                          rows={3}
                          value={deliveryPolicy ?? detail.profile?.deliveryPolicyText ?? ''}
                          onChange={(e) => setDeliveryPolicy(e.target.value)}
                        />
                      </div>
                    </div>
                    <Button type="submit" size="sm" disabled={isSavingProfile}>
                      {isSavingProfile ? 'Saving...' : 'Save Profile'}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="settings">
              <Card>
                <CardHeader>
                  <CardTitle>COD, Portal Visibility & AI Governance</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {detail.settings ? (
                    <div className="divide-y divide-border/30">
                      <div className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-medium">COD Verification Required</p>
                          <p className="text-muted-foreground">Route new COD orders through verification queue</p>
                        </div>
                        <Switch
                          checked={detail.settings.codVerificationRequired}
                          disabled={isSavingSettings}
                          onCheckedChange={(v) => void toggleSetting('codVerificationRequired', v)}
                        />
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-medium">Show Customer Conversations in Client Portal</p>
                          <p className="text-muted-foreground">Internal staff notes remain strictly excluded</p>
                        </div>
                        <Switch
                          checked={detail.settings.portalShowConversations}
                          disabled={isSavingSettings}
                          onCheckedChange={(v) => void toggleSetting('portalShowConversations', v)}
                        />
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-medium">AI Reply Draft Opt-In (Creates Approval Audit)</p>
                          <p className="text-muted-foreground">PII-redacted suggestion assistance only</p>
                        </div>
                        <Switch
                          checked={detail.settings.aiEnabled}
                          disabled={isSavingSettings}
                          onCheckedChange={(v) => void toggleSetting('aiEnabled', v)}
                        />
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <div>
                          <p className="font-medium">Require MFA for Organization Members</p>
                          <p className="text-muted-foreground">Enforce TOTP for all client portal logins</p>
                        </div>
                        <Switch
                          checked={detail.settings.requireMfaForMembers}
                          disabled={isSavingSettings}
                          onCheckedChange={(v) => void toggleSetting('requireMfaForMembers', v)}
                        />
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="hours">
              <Card>
                <CardHeader>
                  <CardTitle>7-Day Bangladesh Service Hours (Asia/Dhaka)</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {detail.businessHours.map((h) => (
                    <div
                      key={h.dayOfWeek}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/35 px-3 py-2"
                    >
                      <div className="flex items-center gap-2.5">
                        <Checkbox
                          id={`client-day-${h.dayOfWeek}`}
                          checked={h.isOpen}
                          disabled={isSavingHours}
                          onCheckedChange={(checked) => void toggleDayOpen(h.dayOfWeek, Boolean(checked))}
                        />
                        <Label htmlFor={`client-day-${h.dayOfWeek}`} className="w-24 cursor-pointer font-medium">
                          {DAY_NAMES[h.dayOfWeek]}
                        </Label>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {h.isOpen ? `${h.openTime} – ${h.closeTime} BST` : 'Closed'}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="staff">
              <Card>
                <CardHeader>
                  <CardTitle>Explicit Staff-to-Client Whitelist</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  {permSet.has('workforce.employees.manage') ? (
                    <div className="flex flex-wrap items-end gap-2 rounded-xl border-0 bg-muted/45 p-3">
                      <div className="min-w-[220px] flex-1 space-y-1">
                        <Label htmlFor="assign-staff-user">Operix Staff</Label>
                        <SelectField
                          id="assign-staff-user"
                          value={selectedStaffId}
                          onValueChange={setSelectedStaffId}
                          placeholder="Select staff user..."
                          options={(staffQuery.data?.data ?? []).map((s) => ({
                            value: s.userId,
                            label: `${s.fullName} (${s.email})`,
                          }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="assign-staff-role">Assignment Role</Label>
                        <SelectField
                          id="assign-staff-role"
                          value={selectedStaffRole}
                          onValueChange={setSelectedStaffRole}
                          className="w-52"
                          options={[
                            { value: 'OPERATIONS_EXECUTIVE', label: 'OPERATIONS_EXECUTIVE' },
                            { value: 'TEAM_LEAD', label: 'TEAM_LEAD' },
                            { value: 'OPERATIONS_MANAGER', label: 'OPERATIONS_MANAGER' },
                            { value: 'SUPPORT_AGENT', label: 'SUPPORT_AGENT' },
                          ]}
                        />
                      </div>
                      <Button
                        size="sm"
                        disabled={!selectedStaffId || isSavingStaff}
                        onClick={() => void addStaffAssignment()}
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Assign</span>
                      </Button>
                    </div>
                  ) : null}

                  <div className="divide-y divide-border/30 rounded-xl border border-border/35">
                    {detail.staffAssignments.length === 0 ? (
                      <p className="p-4 text-center text-muted-foreground">
                        No dedicated staff assigned yet.
                      </p>
                    ) : (
                      detail.staffAssignments.map((a) => (
                        <div key={a.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <div>
                            <p className="font-medium">{a.userFullName}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {a.userEmail} • Role: {a.assignmentRole}
                            </p>
                          </div>
                          {permSet.has('workforce.employees.manage') ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={isSavingStaff}
                              onClick={() => void removeStaffAssignment(a.userId)}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>

          <ConfirmDialog
            open={suspendOpen}
            onOpenChange={setSuspendOpen}
            title={`Suspend ${detail.tenant.name}`}
            description="Suspending blocks operational actions for this tenant immediately."
            confirmLabel="Suspend Organization"
            variant="destructive"
            requireReason
            reasonMinLength={10}
            isSubmitting={isSuspending}
            onConfirm={async (reason) => {
              await suspendClient({ tenantId, body: { reason } }).unwrap();
              setSuspendOpen(false);
            }}
          />
        </div>
      ) : null}
    </StateBoundary>
  );
}
