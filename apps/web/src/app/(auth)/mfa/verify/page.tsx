'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  AlertCircle,
  ArrowLeft,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { z } from 'zod';
import { Button, cn, Input } from '@operix/ui';
import { AuthShell } from '../../../../components/auth-shell';
import { parseRtkError, resolvePostLoginRoute } from '../../../../lib/auth-routing';
import { apiSlice, useVerifyMfaMutation } from '../../../../store/api-slice';
import { clearMfaChallenge } from '../../../../store/auth-slice';
import { useAppDispatch, useAppSelector } from '../../../../store/hooks';

const CodeFormSchema = z.object({
  code: z.string().trim().min(6, 'Enter 6-digit authenticator code or recovery code').max(24),
});
type CodeFormValues = z.infer<typeof CodeFormSchema>;

export default function MfaVerifyPage() {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const dispatch = useAppDispatch();

  const { pendingMfaToken, pendingMfaEmail } = useAppSelector((s) => s.auth);
  const [verifyMfa, { isLoading }] = useVerifyMfaMutation();
  const [useBackupMode, setUseBackupMode] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<CodeFormValues>({
    resolver: zodResolver(CodeFormSchema),
    defaultValues: { code: '' },
  });

  const watchedCode = form.watch('code');
  const codeErr = form.formState.errors.code?.message;

  const onSubmit = async (values: CodeFormValues) => {
    setServerError(null);
    if (!pendingMfaToken) {
      setServerError(t('mfaSessionExpiredSubmit'));
      return;
    }
    try {
      const res = await verifyMfa({
        mfaToken: pendingMfaToken,
        code: values.code,
      }).unwrap();

      dispatch(clearMfaChallenge());
      try {
        const meRes = await dispatch(
          apiSlice.endpoints.getMe.initiate(undefined, { forceRefetch: true }),
        ).unwrap();
        router.replace(resolvePostLoginRoute({ me: meRes.data }));
      } catch {
        router.replace(res.data.user.isPlatformStaff ? '/app/dashboard' : '/portal/dashboard');
      }
    } catch (err) {
      setServerError(parseRtkError(err)?.message ?? t('mfaErrorFallback'));
    }
  };

  return (
    <AuthShell
      title={t('mfaTitle')}
      subtitle={t('mfaSubtitle')}
      variant="mfa"
      badgeLabel={t('showcaseMfaBadge')}
    >
      {!pendingMfaToken ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('mfaExpiredChallenge')}</span>
          </div>
          <Button asChild size="lg" className="w-full">
            <Link href="/login">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{tCommon('backToLogin')}</span>
            </Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {pendingMfaEmail ? (
            <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs">
              <Mail className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate font-medium text-foreground">{pendingMfaEmail}</span>
            </div>
          ) : null}

          <div
            role="tablist"
            aria-label={t('mfaTitle')}
            className="grid grid-cols-2 gap-1 rounded-lg border border-border/60 bg-muted/50 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!useBackupMode}
              onClick={() => {
                setUseBackupMode(false);
                setServerError(null);
                form.reset({ code: '' });
              }}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                !useBackupMode
                  ? 'bg-card text-foreground border border-border/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('mfaUseTotp')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={useBackupMode}
              onClick={() => {
                setUseBackupMode(true);
                setServerError(null);
                form.reset({ code: '' });
              }}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                useBackupMode
                  ? 'bg-card text-foreground border border-border/60'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('mfaUseBackup')}</span>
            </button>
          </div>

          {serverError ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{serverError}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="mfa-code" className="block text-xs font-medium text-foreground">
              {useBackupMode ? t('mfaBackupLabel') : t('mfaCodeLabel')}
            </label>
            <Input
              id="mfa-code"
              autoFocus
              autoComplete={useBackupMode ? 'off' : 'one-time-code'}
              inputMode={useBackupMode ? 'text' : 'numeric'}
              maxLength={useBackupMode ? 24 : 6}
              placeholder={useBackupMode ? 'ABCD-EF12' : '••••••'}
              className={cn(
                'h-10 font-mono text-center tracking-[0.35em]',
                useBackupMode ? 'text-sm uppercase tracking-widest' : 'text-base',
              )}
              aria-invalid={Boolean(codeErr)}
              {...form.register('code')}
            />
            {!useBackupMode ? (
              <div className="grid grid-cols-6 gap-1.5 pt-0.5" aria-hidden="true">
                {[0, 1, 2, 3, 4, 5].map((slot) => (
                  <div
                    key={slot}
                    className={cn(
                      'h-1 rounded-full transition-colors',
                      watchedCode.trim().length > slot ? 'bg-primary' : 'bg-muted',
                    )}
                  />
                ))}
              </div>
            ) : null}
            <p className="text-[11px] text-muted-foreground">
              {useBackupMode ? t('mfaBackupHint') : t('mfaCodeHint')}
            </p>
            {codeErr ? <p className="text-xs text-rose-600">{codeErr}</p> : null}
          </div>

          <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{tCommon('loading')}</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{t('mfaSubmit')}</span>
              </>
            )}
          </Button>

          <Link
            href="/login"
            className="flex items-center justify-center gap-1.5 pt-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{tCommon('backToLogin')}</span>
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
