'use client';

import { useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, Copy, ShieldCheck, Trash2 } from 'lucide-react';
import { DEV_MFA_BYPASS_OTP } from '@operix/config';
import type { MfaSetupResponseDto } from '@operix/contracts';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  Label,
  StateBoundary,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@operix/ui';
import { ApiKeysPanel } from '../../../../../features/security/components/ApiKeysPanel';
import { ConsentLedgerPanel } from '../../../../../features/security/components/ConsentLedgerPanel';
import { DataRequestsPanel } from '../../../../../features/security/components/DataRequestsPanel';
import { formatDhakaDateTime } from '../../../../../lib/datetime';
import { parseRtkError } from '../../../../../lib/auth-routing';
import {
  useEnableMfaMutation,
  useGetMeQuery,
  useGetSessionsQuery,
  useRevokeSessionMutation,
  useSetupMfaMutation,
} from '../../../../../store/api-slice';
import { useAppSelector } from '../../../../../store/hooks';

export default function SecuritySettingsPage() {
  const tWs = useTranslations('workspace');
  const activeTenantId = useAppSelector((s) => s.ui.activeTenantId) ?? undefined;
  const meQuery = useGetMeQuery();
  const sessionsQuery = useGetSessionsQuery();
  const [setupMfa, { isLoading: isSettingUp }] = useSetupMfaMutation();
  const [enableMfa, { isLoading: isEnabling }] = useEnableMfaMutation();
  const [revokeSession, { isLoading: isRevoking }] = useRevokeSessionMutation();

  const [enrollment, setEnrollment] = useState<MfaSetupResponseDto | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; isCurrent: boolean } | null>(null);

  const me = meQuery.data?.data;
  const permSet = new Set((me?.permissions ?? []).map((p) => p.key));
  const canPrivacy =
    permSet.has('security.data_requests.request') || permSet.has('security.data_requests.approve');
  const canApiKeys = permSet.has('security.api_keys.manage');
  const canAudit = permSet.has('security.audit.read');

  const handleStartMfaSetup = async () => {
    setFeedback(null);
    try {
      const res = await setupMfa().unwrap();
      setEnrollment(res.data);
    } catch (err) {
      setFeedback({ type: 'err', text: parseRtkError(err)?.message ?? 'Unable to start MFA setup.' });
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await enableMfa({ code: totpCode.trim() }).unwrap();
      setEnrollment(null);
      setTotpCode('');
      setFeedback({ type: 'ok', text: 'Two-factor authentication is now enabled for your account.' });
    } catch (err) {
      setFeedback({ type: 'err', text: parseRtkError(err)?.message ?? 'Invalid 6-digit TOTP code.' });
    }
  };

  const handleCopyBackupCodes = async () => {
    if (!enrollment) return;
    await navigator.clipboard.writeText(enrollment.backupCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(() => setCopiedCodes(false), 2500);
  };

  const handleRevokeSession = async (sessionId: string) => {
    setFeedback(null);
    try {
      await revokeSession(sessionId).unwrap();
      setFeedback({ type: 'ok', text: 'Session revoked immediately.' });
    } catch (err) {
      setFeedback({ type: 'err', text: parseRtkError(err)?.message ?? 'Failed to revoke session.' });
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{tWs('navSecurity')}</h1>
        <p className="text-xs text-muted-foreground">
          Manage TOTP two-factor authentication, active sessions, privacy data requests, scoped API
          keys, and consent audit records.
        </p>
      </div>

      <Tabs defaultValue="mfa">
        <TabsList>
          <TabsTrigger value="mfa">{tWs('tabMfaSessions')}</TabsTrigger>
          {canPrivacy ? <TabsTrigger value="privacy">{tWs('tabDataPrivacy')}</TabsTrigger> : null}
          {canApiKeys ? <TabsTrigger value="api-keys">{tWs('tabApiKeys')}</TabsTrigger> : null}
          {canAudit ? <TabsTrigger value="consents">{tWs('tabConsentLedger')}</TabsTrigger> : null}
        </TabsList>

        <TabsContent value="mfa" className="space-y-4">
          {feedback ? (
        <div
          className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800'
              : 'bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              Two-Factor Authentication (TOTP)
            </span>
            <StatusBadge
              status={me?.user.mfaEnabled ? 'ACTIVE' : 'PENDING'}
              label={me?.user.mfaEnabled ? 'ENABLED' : 'NOT ENABLED'}
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {me?.user.mfaEnabled ? (
            <p className="text-xs text-muted-foreground">
              TOTP authentication is active on this account. To reset MFA after losing a device, contact a Platform Admin.
            </p>
          ) : enrollment ? (
            <div className="grid gap-5 md:grid-cols-[200px_1fr]">
              <div className="space-y-2">
                <Image
                  src={enrollment.qrDataUrl}
                  alt="Authenticator QR code"
                  width={176}
                  height={176}
                  unoptimized
                  className="rounded-xl bg-white p-1.5"
                />
                <p className="break-all font-mono text-[11px] text-muted-foreground">
                  Key: {enrollment.manualKey}
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="text-xs font-semibold text-foreground">{tWs('backupCodesTitle')}</p>
                    <Button type="button" variant="outline" size="sm" onClick={handleCopyBackupCodes}>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>{copiedCodes ? 'Copied' : 'Copy all'}</span>
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/50 p-3 font-mono text-xs sm:grid-cols-4">
                    {enrollment.backupCodes.map((code) => (
                      <span key={code}>{code}</span>
                    ))}
                  </div>
                </div>

                <form onSubmit={handleEnableMfa} className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[180px] flex-1 space-y-1.5">
                    <Label htmlFor="totp-enable-code">Confirm 6-digit code</Label>
                    <Input
                      id="totp-enable-code"
                      inputMode="numeric"
                      placeholder="123456"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                    />
                  </div>
                  {process.env.NODE_ENV === 'development' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setTotpCode(DEV_MFA_BYPASS_OTP)}
                    >
                      Fill {DEV_MFA_BYPASS_OTP}
                    </Button>
                  ) : null}
                  <Button type="submit" disabled={isEnabling || totpCode.trim().length !== 6}>
                    {tWs('verifyEnableMfa')}
                  </Button>
                </form>
              </div>
            </div>
          ) : (
            <Button onClick={handleStartMfaSetup} disabled={isSettingUp}>
              {tWs('setupMfaButton')}
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{tWs('activeSessionsTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <StateBoundary
            isLoading={sessionsQuery.isLoading}
            errorMessage={parseRtkError(sessionsQuery.error)?.message}
            onRetry={() => void sessionsQuery.refetch()}
            isEmpty={(sessionsQuery.data?.data.length ?? 0) === 0}
            emptyTitle="No active sessions"
          >
            <div className="divide-y divide-border/30 rounded-xl bg-muted/30">
              {sessionsQuery.data?.data.map((session) => (
                <div key={session.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">
                        {session.userAgent ? session.userAgent.slice(0, 72) : 'Browser / API Session'}
                      </span>
                      {session.isCurrent ? (
                        <StatusBadge status="ACTIVE" label={tWs('currentSession')} />
                      ) : null}
                      {session.mfaVerified ? (
                        <StatusBadge status="VERIFIED" label="MFA Verified" />
                      ) : null}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      IP: {session.ipAddress ?? 'local'} • Created: {formatDhakaDateTime(session.createdAt)} • Expires:{' '}
                      {formatDhakaDateTime(session.expiresAt)}
                    </p>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRevokeTarget({ id: session.id, isCurrent: Boolean(session.isCurrent) })}
                    disabled={isRevoking}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tWs('revokeSession')}</span>
                  </Button>
                </div>
              ))}
            </div>
          </StateBoundary>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title={revokeTarget?.isCurrent ? 'Revoke current session?' : 'Revoke active session?'}
        description={
          revokeTarget?.isCurrent
            ? 'Revoking your current session will immediately sign you out of this device.'
            : 'That device will be signed out immediately and lose workspace access.'
        }
        confirmLabel={tWs('revokeSession')}
        variant="destructive"
        isSubmitting={isRevoking}
        onConfirm={async () => {
          if (!revokeTarget) return;
          await handleRevokeSession(revokeTarget.id);
          setRevokeTarget(null);
        }}
      />
        </TabsContent>

        {canPrivacy ? (
          <TabsContent value="privacy">
            <DataRequestsPanel tenantId={activeTenantId} />
          </TabsContent>
        ) : null}

        {canApiKeys ? (
          <TabsContent value="api-keys">
            <ApiKeysPanel tenantId={activeTenantId} />
          </TabsContent>
        ) : null}

        {canAudit ? (
          <TabsContent value="consents">
            <ConsentLedgerPanel tenantId={activeTenantId} />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}
