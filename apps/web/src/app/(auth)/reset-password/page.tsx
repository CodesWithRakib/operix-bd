'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, ArrowLeft, Check, Loader2, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import { PasswordStrengthSchema } from '@operix/contracts';
import { Button, Skeleton } from '@operix/ui';
import { AuthShell } from '../../../components/auth-shell';
import { PasswordField } from '../../../components/password-field';
import { PasswordStrengthMeter } from '../../../components/password-strength-meter';
import { parseRtkError } from '../../../lib/auth-routing';
import { useResetPasswordMutation } from '../../../store/api-slice';

const ResetFormSchema = z
  .object({
    newPassword: PasswordStrengthSchema,
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

type ResetFormValues = z.infer<typeof ResetFormSchema>;

function ResetPasswordFormContent() {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const [resetPassword, { isLoading }] = useResetPasswordMutation();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<ResetFormValues>({
    resolver: zodResolver(ResetFormSchema),
    defaultValues: { newPassword: '', confirmPassword: '' },
  });

  const watchedPassword = form.watch('newPassword');
  const watchedConfirm = form.watch('confirmPassword');
  const passwordsMatch =
    watchedConfirm.length > 0 && watchedPassword.length > 0 && watchedPassword === watchedConfirm;

  const onSubmit = async (values: ResetFormValues) => {
    setServerError(null);
    if (!token) {
      setServerError(t('resetMissingToken'));
      return;
    }
    try {
      await resetPassword({ token, newPassword: values.newPassword }).unwrap();
      router.replace('/login?reset=1');
    } catch (err) {
      setServerError(parseRtkError(err)?.message ?? t('resetErrorFallback'));
    }
  };

  const newPwdErr = form.formState.errors.newPassword?.message;
  const confirmPwdErr = form.formState.errors.confirmPassword?.message;

  return (
    <AuthShell
      title={t('resetTitle')}
      subtitle={t('resetSubtitle')}
      variant="recovery"
      badgeLabel={t('showcaseRecoveryBadge')}
    >
      {!token ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('resetMissingToken')}</span>
          </div>
          <Button asChild size="lg" className="w-full">
            <Link href="/forgot-password">{t('resetRequestNewLink')}</Link>
          </Button>
          <Link
            href="/login"
            className="flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{tCommon('backToLogin')}</span>
          </Link>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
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
            <label htmlFor="newPassword" className="block text-xs font-medium text-foreground">
              {t('newPasswordLabel')}
            </label>
            <PasswordField
              id="newPassword"
              autoComplete="new-password"
              showCapsWarning
              aria-invalid={Boolean(newPwdErr)}
              {...form.register('newPassword')}
            />
            <PasswordStrengthMeter password={watchedPassword} />
            {newPwdErr ? <p className="text-xs text-rose-600">{newPwdErr}</p> : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirmPassword" className="block text-xs font-medium text-foreground">
              {t('confirmPasswordLabel')}
            </label>
            <PasswordField
              id="confirmPassword"
              autoComplete="new-password"
              aria-invalid={Boolean(confirmPwdErr)}
              {...form.register('confirmPassword')}
            />
            {watchedConfirm.length > 0 && !confirmPwdErr ? (
              <p
                className={`flex items-center gap-1 text-[11px] font-medium ${
                  passwordsMatch ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {passwordsMatch ? (
                  <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>{passwordsMatch ? t('passwordsMatch') : t('passwordsMismatch')}</span>
              </p>
            ) : null}
            {confirmPwdErr ? <p className="text-xs text-rose-600">{confirmPwdErr}</p> : null}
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
                <span>{t('resetSubmit')}</span>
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

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-4 py-8 sm:px-6">
          <div className="grid w-full gap-6 lg:grid-cols-12">
            <Skeleton className="hidden h-[460px] rounded-2xl lg:col-span-7 lg:block" />
            <Skeleton className="mx-auto h-[420px] w-full max-w-md rounded-2xl lg:col-span-5" />
          </div>
        </div>
      }
    >
      <ResetPasswordFormContent />
    </Suspense>
  );
}
