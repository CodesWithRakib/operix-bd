'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, ArrowRight, CheckCircle2, Clock, Info, Loader2, Mail } from 'lucide-react';
import { LoginSchema, type LoginDto } from '@operix/contracts';
import { Button, Input, Skeleton } from '@operix/ui';
import { AuthShell } from '../../../components/auth-shell';
import { PasswordField } from '../../../components/password-field';
import {
  parseRtkError,
  resolvePostLoginRoute,
  sanitizeRedirectPath,
} from '../../../lib/auth-routing';
import { apiSlice, useLoginMutation } from '../../../store/api-slice';
import { setMfaChallenge } from '../../../store/auth-slice';
import { useAppDispatch } from '../../../store/hooks';

function LoginFormContent() {
  const t = useTranslations('auth');
  const router = useRouter();
  const searchParams = useSearchParams();
  const dispatch = useAppDispatch();
  const [login, { isLoading }] = useLoginMutation();
  const [serverError, setServerError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const resetSuccess = searchParams.get('reset') === '1';
  const invitedSuccess = searchParams.get('invited') === '1';
  const redirectParam = searchParams.get('redirect');
  const safeRedirect = sanitizeRedirectPath(redirectParam);
  const showRedirectNotice = Boolean(safeRedirect && !safeRedirect.startsWith('/login'));

  const form = useForm<LoginDto>({
    resolver: zodResolver(LoginSchema),
    defaultValues: { email: '', password: '' },
  });

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  const onSubmit = async (values: LoginDto) => {
    setServerError(null);
    try {
      const res = await login(values).unwrap();
      if (res.data.mfaRequired && res.data.mfaToken) {
        dispatch(setMfaChallenge({ mfaToken: res.data.mfaToken, email: res.data.user.email }));
        router.replace('/mfa/verify');
        return;
      }

      if (res.data.mfaEnrollmentRequired) {
        router.replace('/app/settings/security?enrollMfa=1');
        return;
      }

      try {
        const meRes = await dispatch(
          apiSlice.endpoints.getMe.initiate(undefined, { forceRefetch: true }),
        ).unwrap();
        router.replace(
          resolvePostLoginRoute({ login: res.data, me: meRes.data, redirectParam }),
        );
      } catch {
        router.replace(resolvePostLoginRoute({ login: res.data, redirectParam }));
      }
    } catch (err) {
      const parsed = parseRtkError(err);
      if (parsed?.retryAfterSeconds) {
        setCooldownSeconds(parsed.retryAfterSeconds);
      }
      setServerError(parsed?.message ?? t('loginInvalidFallback'));
    }
  };

  const emailError = form.formState.errors.email?.message;
  const passwordError = form.formState.errors.password?.message;

  return (
    <AuthShell title={t('loginTitle')} subtitle={t('loginSubtitle')} variant="login">
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {resetSuccess ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('loginResetBanner')}</span>
          </div>
        ) : null}

        {invitedSuccess ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('loginInvitedBanner')}</span>
          </div>
        ) : null}

        {showRedirectNotice && safeRedirect ? (
          <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{t('loginRedirectNotice', { destination: safeRedirect })}</span>
          </div>
        ) : null}

        {cooldownSeconds > 0 ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800"
          >
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('rateLimited', { seconds: cooldownSeconds })}</span>
          </div>
        ) : null}

        {serverError && cooldownSeconds === 0 ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor="email" className="block text-xs font-medium text-foreground">
            {t('emailLabel')}
          </label>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              className="pl-8"
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'login-email-error' : undefined}
              {...form.register('email')}
            />
          </div>
          {emailError ? (
            <p id="login-email-error" className="text-xs text-rose-600">
              {emailError}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="password" className="text-xs font-medium text-foreground">
              {t('passwordLabel')}
            </label>
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 rounded"
            >
              {t('forgotLink')}
            </Link>
          </div>
          <PasswordField
            id="password"
            autoComplete="current-password"
            showCapsWarning
            aria-invalid={Boolean(passwordError)}
            aria-describedby={passwordError ? 'login-password-error' : undefined}
            {...form.register('password')}
          />
          {passwordError ? (
            <p id="login-password-error" className="text-xs text-rose-600">
              {passwordError}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={isLoading || cooldownSeconds > 0}
        >
          {isLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>{t('submitting')}</span>
            </>
          ) : (
            <>
              <span>{t('loginTitle')}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </Button>

        <p className="border-t border-border/50 pt-3 text-center text-[11px] text-muted-foreground">
          {t('loginWorkspacesHint')}
        </p>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-4 py-8 sm:px-6">
          <div className="grid w-full gap-6 lg:grid-cols-12">
            <Skeleton className="hidden h-[460px] rounded-2xl lg:col-span-7 lg:block" />
            <Skeleton className="mx-auto h-[380px] w-full max-w-md rounded-2xl lg:col-span-5" />
          </div>
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
