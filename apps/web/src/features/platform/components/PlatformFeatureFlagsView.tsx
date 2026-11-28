'use client';

import { useState } from 'react';
import { PLATFORM_ACTION_REASON_MIN_LENGTH } from '@operix/config';
import type { FeatureFlagDto } from '@operix/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  FormField,
  Input,
  Label,
  PageHeader,
  SelectField,
  StateBoundary,
  Switch,
} from '@operix/ui';
import { Flag, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { parseRtkError } from '../../../lib/auth-routing';
import { formatDhakaDateTime } from '../../../lib/datetime';
import { useGetClientsQuery } from '../../clients/api/clients.api';
import {
  useGetFeatureFlagsQuery,
  useGetPlatformSettingsQuery,
  useUpdateFeatureFlagMutation,
  useUpdatePlatformSettingsMutation,
} from '../api/platform.api';

export function PlatformFeatureFlagsView() {
  const flagsQuery = useGetFeatureFlagsQuery();
  const settingsQuery = useGetPlatformSettingsQuery();
  const clientsQuery = useGetClientsQuery({ limit: 50 });

  const [updateFlag, { isLoading: isSavingFlag }] = useUpdateFeatureFlagMutation();
  const [updateSettings, { isLoading: isSavingSettings }] = useUpdatePlatformSettingsMutation();

  const [maintDraft, setMaintDraft] = useState<{
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
    defaultRetentionDays?: string;
    reason?: string;
  }>({});
  const [overrideDrafts, setOverrideDrafts] = useState<
    Record<string, { tenantId: string; enabled: 'true' | 'false' }>
  >({});
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [toggleConfirm, setToggleConfirm] = useState<{
    flag: FeatureFlagDto;
    nextEnabled: boolean;
  } | null>(null);
  const [removeOverrideConfirm, setRemoveOverrideConfirm] = useState<{
    flag: FeatureFlagDto;
    tenantId: string;
  } | null>(null);

  const flags = flagsQuery.data?.data ?? [];
  const settings = settingsQuery.data?.data;
  const tenants = clientsQuery.data?.data ?? [];
  const parsedErr = parseRtkError(flagsQuery.error);

  const effectiveMaintenanceMode =
    maintDraft.maintenanceMode ?? settings?.maintenanceMode ?? false;
  const effectiveMessage =
    maintDraft.maintenanceMessage ?? settings?.maintenanceMessage ?? '';
  const effectiveRetention =
    maintDraft.defaultRetentionDays ?? String(settings?.defaultRetentionDays ?? 730);
  const maintReason = maintDraft.reason ?? '';
  const maintReasonValid = maintReason.trim().length >= PLATFORM_ACTION_REASON_MIN_LENGTH;

  const tenantNameMap = new Map(tenants.map((t) => [t.id, t.name]));

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintReasonValid) return;
    setBanner(null);
    try {
      await updateSettings({
        maintenanceMode: effectiveMaintenanceMode,
        maintenanceMessage: effectiveMessage.trim() || null,
        defaultRetentionDays: Number(effectiveRetention) || 730,
        reason: maintReason.trim(),
      }).unwrap();
      setMaintDraft((prev) => ({ ...prev, reason: '' }));
      setBanner({
        tone: 'ok',
        text: `Global settings saved (Maintenance Mode: ${effectiveMaintenanceMode ? 'ON' : 'OFF'}).`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to update global platform settings.',
      });
    }
  };

  const handleToggleDefault = async (flag: FeatureFlagDto, nextEnabled: boolean) => {
    setBanner(null);
    try {
      await updateFlag({
        flagKey: flag.flagKey,
        body: {
          defaultEnabled: nextEnabled,
          reason: `Toggle global default for ${flag.flagKey} to ${String(nextEnabled)}`,
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Feature flag ${flag.flagKey} global default set to ${nextEnabled ? 'ENABLED' : 'DISABLED'}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? `Failed updating ${flag.flagKey}.`,
      });
    }
  };

  const handleAddOverride = async (flag: FeatureFlagDto) => {
    const draft = overrideDrafts[flag.flagKey];
    if (!draft?.tenantId) return;
    setBanner(null);
    try {
      const nextOverrides = {
        ...flag.tenantOverrides,
        [draft.tenantId]: draft.enabled === 'true',
      };
      await updateFlag({
        flagKey: flag.flagKey,
        body: {
          tenantOverrides: nextOverrides,
          reason: `Set ${flag.flagKey} override=${draft.enabled} for tenant ${draft.tenantId}`,
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Tenant override saved for ${flag.flagKey}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to update tenant override.',
      });
    }
  };

  const handleRemoveOverride = async (flag: FeatureFlagDto, tenantId: string) => {
    setBanner(null);
    const nextOverrides = { ...flag.tenantOverrides };
    delete nextOverrides[tenantId];
    try {
      await updateFlag({
        flagKey: flag.flagKey,
        body: {
          tenantOverrides: nextOverrides,
          reason: `Remove ${flag.flagKey} tenant override for ${tenantId}`,
        },
      }).unwrap();
      setBanner({
        tone: 'ok',
        text: `Removed tenant override on ${flag.flagKey}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: parseRtkError(err)?.message ?? 'Unable to remove tenant override.',
      });
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Feature Flags & Maintenance Window"
        description="Manage runtime capability rollouts globally or per client tenant (30s Redis TTL cache with instant invalidation) alongside global maintenance mode."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void flagsQuery.refetch();
              void settingsQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        }
      />

      {banner ? (
        <div
          role="status"
          className={
            banner.tone === 'ok'
              ? 'rounded-xl bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'rounded-xl bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-900 dark:bg-rose-950/30 dark:text-rose-200'
          }
        >
          {banner.text}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldAlert className="h-4 w-4 text-primary" aria-hidden="true" />
            Global Governance & Maintenance Policy (API-150)
          </CardTitle>
          <CardDescription className="text-xs">
            Enabling Maintenance Mode rejects non-admin mutating requests with HTTP 503
            MAINTENANCE_MODE while keeping /health, /auth, /platform, and read-only views online.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSaveSettings(e)} className="grid gap-3 md:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl bg-muted/45 px-3.5 py-2.5">
              <div>
                <Label htmlFor="maint-mode" className="cursor-pointer text-xs font-medium text-foreground">
                  Maintenance Mode
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Global mutation freeze for maintenance windows
                </p>
              </div>
              <Switch
                id="maint-mode"
                aria-label="Toggle global maintenance mode"
                checked={effectiveMaintenanceMode}
                onCheckedChange={(checked) =>
                  setMaintDraft((prev) => ({ ...prev, maintenanceMode: checked }))
                }
              />
            </div>

            <FormField label="Default Data Retention (days)" htmlFor="maint-retention">
              <Input
                id="maint-retention"
                type="number"
                min={30}
                max={3650}
                value={effectiveRetention}
                onChange={(e) =>
                  setMaintDraft((prev) => ({ ...prev, defaultRetentionDays: e.target.value }))
                }
              />
            </FormField>

            <FormField label="Maintenance Banner Message (optional)" htmlFor="maint-message">
              <Input
                id="maint-message"
                placeholder="e.g. Scheduled database index maintenance (15 mins)"
                value={effectiveMessage}
                onChange={(e) =>
                  setMaintDraft((prev) => ({ ...prev, maintenanceMessage: e.target.value }))
                }
              />
            </FormField>

            <FormField
              label={`Audited Change Reason (min ${PLATFORM_ACTION_REASON_MIN_LENGTH} chars)`}
              htmlFor="maint-reason"
            >
              <div className="flex items-center gap-2">
                <Input
                  id="maint-reason"
                  placeholder="Enter change ticket or operational reason..."
                  value={maintReason}
                  onChange={(e) =>
                    setMaintDraft((prev) => ({ ...prev, reason: e.target.value }))
                  }
                />
                <Button type="submit" size="sm" disabled={!maintReasonValid || isSavingSettings}>
                  Save Policy
                </Button>
              </div>
            </FormField>
          </form>
        </CardContent>
      </Card>

      <StateBoundary
        isLoading={flagsQuery.isLoading}
        isForbidden={parsedErr?.status === 403}
        errorMessage={parsedErr && parsedErr.status !== 403 ? parsedErr.message : null}
        requestId={parsedErr?.requestId}
        onRetry={() => void flagsQuery.refetch()}
        isEmpty={!flagsQuery.isLoading && !parsedErr && flags.length === 0}
        emptyTitle="No feature flags defined"
      >
        <div className="grid gap-3 md:grid-cols-2">
          {flags.map((flag) => {
            const overrideEntries = Object.entries(flag.tenantOverrides);
            const draft = overrideDrafts[flag.flagKey] ?? {
              tenantId: tenants[0]?.id ?? '',
              enabled: 'true' as const,
            };

            return (
              <Card key={flag.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 font-mono text-sm">
                        <Flag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        {flag.flagKey}
                      </CardTitle>
                      <CardDescription className="mt-1 text-xs">{flag.description}</CardDescription>
                    </div>
                    <Switch
                      aria-label={`Toggle ${flag.flagKey}`}
                      checked={flag.defaultEnabled}
                      disabled={isSavingFlag}
                      onCheckedChange={(checked) => setToggleConfirm({ flag, nextEnabled: checked })}
                    />
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>
                      Global default:{' '}
                      <Badge tone={flag.defaultEnabled ? 'success' : 'neutral'}>
                        {flag.defaultEnabled ? 'ENABLED' : 'DISABLED'}
                      </Badge>
                    </span>
                    <span>Updated {formatDhakaDateTime(flag.updatedAt)}</span>
                  </div>

                  <div className="space-y-1.5 rounded-xl bg-muted/45 p-3">
                    <p className="text-[11px] font-medium text-foreground">
                      Per-Tenant Overrides ({overrideEntries.length})
                    </p>

                    {overrideEntries.length > 0 ? (
                      <div className="space-y-1">
                        {overrideEntries.map(([tid, enabled]) => (
                          <div
                            key={tid}
                            className="flex items-center justify-between rounded-lg bg-card px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="truncate font-medium">
                              {tenantNameMap.get(tid) ?? tid.slice(0, 8)}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Badge tone={enabled ? 'success' : 'danger'}>
                                {enabled ? 'FORCED ON' : 'FORCED OFF'}
                              </Badge>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Remove override for ${tid}`}
                                className="h-6 w-6 text-muted-foreground hover:text-destructive"
                                onClick={() => setRemoveOverrideConfirm({ flag, tenantId: tid })}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">
                        All tenants inherit global default.
                      </p>
                    )}

                    {tenants.length > 0 ? (
                      <div className="flex items-center gap-1.5 pt-1">
                        <SelectField
                          size="sm"
                          aria-label={`Select tenant override for ${flag.flagKey}`}
                          value={draft.tenantId}
                          onValueChange={(v) =>
                            setOverrideDrafts((prev) => ({
                              ...prev,
                              [flag.flagKey]: { ...draft, tenantId: v },
                            }))
                          }
                          className="min-w-0 flex-1 text-[11px]"
                          options={tenants.map((t) => ({ value: t.id, label: t.name }))}
                        />
                        <SelectField
                          size="sm"
                          aria-label={`Override state for ${flag.flagKey}`}
                          value={draft.enabled}
                          onValueChange={(v) =>
                            setOverrideDrafts((prev) => ({
                              ...prev,
                              [flag.flagKey]: {
                                ...draft,
                                enabled: v === 'false' ? 'false' : 'true',
                              },
                            }))
                          }
                          className="w-28 shrink-0 text-[11px]"
                          options={[
                            { value: 'true', label: 'FORCE ON' },
                            { value: 'false', label: 'FORCE OFF' },
                          ]}
                        />
                        <Button
                          variant="outline"
                          size="icon-sm"
                          aria-label={`Add override for ${flag.flagKey}`}
                          disabled={isSavingFlag || !draft.tenantId}
                          onClick={() => void handleAddOverride(flag)}
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </StateBoundary>

      <ConfirmDialog
        open={Boolean(toggleConfirm)}
        onOpenChange={(open) => !open && setToggleConfirm(null)}
        title={`${toggleConfirm?.nextEnabled ? 'Enable' : 'Disable'} global flag "${toggleConfirm?.flag.flagKey ?? ''}"?`}
        description="Affects all client workspaces that do not have an explicit per-tenant override."
        confirmLabel={toggleConfirm?.nextEnabled ? 'Enable Globally' : 'Disable Globally'}
        variant={toggleConfirm?.nextEnabled ? 'default' : 'destructive'}
        isSubmitting={isSavingFlag}
        onConfirm={async () => {
          if (!toggleConfirm) return;
          await handleToggleDefault(toggleConfirm.flag, toggleConfirm.nextEnabled);
          setToggleConfirm(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(removeOverrideConfirm)}
        onOpenChange={(open) => !open && setRemoveOverrideConfirm(null)}
        title={`Remove override on "${removeOverrideConfirm?.flag.flagKey ?? ''}"?`}
        description={`${
          removeOverrideConfirm
            ? (tenantNameMap.get(removeOverrideConfirm.tenantId) ??
              removeOverrideConfirm.tenantId.slice(0, 8))
            : 'This tenant'
        } will revert to inheriting the global default state.`}
        confirmLabel="Remove Override"
        variant="destructive"
        isSubmitting={isSavingFlag}
        onConfirm={async () => {
          if (!removeOverrideConfirm) return;
          await handleRemoveOverride(removeOverrideConfirm.flag, removeOverrideConfirm.tenantId);
          setRemoveOverrideConfirm(null);
        }}
      />
    </div>
  );
}
