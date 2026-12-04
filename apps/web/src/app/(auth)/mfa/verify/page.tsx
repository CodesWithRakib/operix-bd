'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, ArrowLeft, KeyRound, Loader2, ShieldCheck, Smartphone } from 'lucide-react';
import { z } from 'zod';
import { DEV_MFA_BYPASS_OTP } from '@operix/config';
import { Badge, Button, cn, Input, Label } from '@operix/ui';
import { AuthTopBar } from '../../../../components/auth-shell';
import { parseRtkError, resolvePostLoginRoute } from '../../../../lib/auth-routing';
import { apiSlice, useVerifyMfaMutation } from '../../../../store/api-slice';
import { clearMfaChallenge } from '../../../../store/auth-slice';
import { useAppDispatch, useAppSelector } from '../../../../store/hooks';
import { resetUiContext } from '../../../../store/ui-slice';

const IS_DEV = process.env.NODE_ENV === 'development';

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
  const [isRedirecting, setIsRedirecting] = useState(false);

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

      setIsRedirecting(true);
      dispatch(resetUiContext());
      dispatch(clearMfaChallenge());
      dispatch(apiSlice.util.resetApiState());
      try {
        const meRes = await dispatch(
          apiSlice.endpoints.getMe.initiate(undefined, { forceRefetch: true }),
        ).unwrap();
        router.replace(resolvePostLoginRoute({ me: meRes.data }));
      } catch {
        router.replace(res.data.user.isPlatformStaff ? '/app/dashboard' : '/portal/dashboard');
      }
    } catch (err) {
      setIsRedirecting(false);
      setServerError(parseRtkError(err)?.message ?? t('mfaErrorFallback'));
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AuthTopBar />

      <main className="mx-auto flex w-full max-w-sm flex-1 items-center justify-center px-4 pb-12 pt-4">
        <div className="w-full rounded-2xl bg-card p-6 sm:p-7">
          <div className="mb-5 flex flex-col items-center text-center">
            <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-teal-50 text-primary">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-semibold tracking-tight text-foreground">{t('mfaTitle')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('mfaSubtitle')}</p>
            {pendingMfaEmail ? (
              <Badge tone="neutral" className="mt-2.5 px-3 py-1 text-[11px]">
                {pendingMfaEmail}
              </Badge>
            ) : null}
          </div>

          {!pendingMfaToken && !isRedirecting ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg bg-amber-50 p-3 text-xs text-amber-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('mfaExpiredChallenge')}</span>
              </div>
              <Button asChild size="lg" className="w-full">
                <Link href="/login">{tCommon('backToLogin')}</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
              {serverError ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{serverError}</span>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="mfa-code">
                    {useBackupMode ? t('mfaBackupLabel') : t('mfaCodeLabel')}
                  </Label>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => {
                      setUseBackupMode((prev) => !prev);
                      setServerError(null);
                      form.reset({ code: '' });
                    }}
                    className="h-auto gap-1 p-0 text-xs"
                  >
                    {useBackupMode ? (
                      <Smartphone className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <KeyRound className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{useBackupMode ? t('mfaUseTotp') : t('mfaUseBackup')}</span>
                  </Button>
                </div>

                <Input
                  id="mfa-code"
                  autoFocus
                  autoComplete={useBackupMode ? 'off' : 'one-time-code'}
                  inputMode={useBackupMode ? 'text' : 'numeric'}
                  maxLength={useBackupMode ? 24 : 6}
                  placeholder={useBackupMode ? 'ABCD-EF12' : '••••••'}
                  className={cn(
                    'h-11 font-mono text-center tracking-[0.4em]',
                    useBackupMode ? 'text-sm uppercase tracking-widest' : 'text-lg',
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

                {codeErr ? <p className="text-xs text-rose-600">{codeErr}</p> : null}
              </div>

              <Button type="submit" size="lg" className="w-full" disabled={isLoading || isRedirecting}>
                {isLoading || isRedirecting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>{tCommon('loading')}</span>
                  </>
                ) : (
                  <span>{t('mfaSubmit')}</span>
                )}
              </Button>

              {IS_DEV ? (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/45 px-3 py-2 text-xs">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Dev OTP bypass
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 font-mono text-[11px]"
                    onClick={() => {
                      setServerError(null);
                      setUseBackupMode(false);
                      form.setValue('code', DEV_MFA_BYPASS_OTP, { shouldValidate: true });
                    }}
                  >
                    Fill {DEV_MFA_BYPASS_OTP}
                  </Button>
                </div>
              ) : null}

              <Link
                href="/login"
                className="flex items-center justify-center gap-1.5 pt-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tCommon('backToLogin')}</span>
              </Link>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
