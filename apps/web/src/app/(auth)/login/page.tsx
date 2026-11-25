'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, Clock, CheckCircle2 } from 'lucide-react';
import { LoginSchema, type LoginDto } from '@operix/contracts';
import { Button, Input, Skeleton } from '@operix/ui';
import { AuthShell } from '../../../components/auth-shell';
import { parseRtkError, resolvePostLoginRoute } from '../../../lib/auth-routing';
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
      setServerError(parsed?.message ?? 'Invalid email or password.');
    }
  };

  return (
    <AuthShell title={t('loginTitle')} subtitle={t('loginSubtitle')}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {resetSuccess ? (
          <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Password updated. Sign in with your new credentials.</span>
          </div>
        ) : null}

        {invitedSuccess ? (
          <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Account activated. Sign in to access your workspace.</span>
          </div>
        ) : null}

        {cooldownSeconds > 0 ? (
          <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('rateLimited', { seconds: cooldownSeconds })}</span>
          </div>
        ) : null}

        {serverError && cooldownSeconds === 0 ? (
          <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor="email" className="text-xs font-medium text-foreground">
            {t('emailLabel')}
          </label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            {...form.register('email')}
          />
          {form.formState.errors.email ? (
            <p className="text-xs text-rose-600">{form.formState.errors.email.message}</p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="text-xs font-medium text-foreground">
              {t('passwordLabel')}
            </label>
            <Link href="/forgot-password" className="text-xs text-primary hover:underline">
              {t('forgotLink')}
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            {...form.register('password')}
          />
          {form.formState.errors.password ? (
            <p className="text-xs text-rose-600">{form.formState.errors.password.message}</p>
          ) : null}
        </div>

        <Button type="submit" className="w-full" disabled={isLoading || cooldownSeconds > 0}>
          {isLoading ? t('submitting') : t('loginTitle')}
        </Button>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-72 w-full max-w-md" />
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
