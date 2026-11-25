'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle } from 'lucide-react';
import { z } from 'zod';
import { PasswordStrengthSchema } from '@operix/contracts';
import { Button, Input, Skeleton } from '@operix/ui';
import { AuthShell } from '../../../components/auth-shell';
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

function computeStrengthScore(pwd: string): { label: string; widthClass: string; colorClass: string } {
  let score = 0;
  if (pwd.length >= 12) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
  if (score <= 1) return { label: 'Weak', widthClass: 'w-1/4', colorClass: 'bg-rose-500' };
  if (score === 2) return { label: 'Fair', widthClass: 'w-2/4', colorClass: 'bg-amber-500' };
  if (score === 3) return { label: 'Good', widthClass: 'w-3/4', colorClass: 'bg-sky-500' };
  return { label: 'Strong', widthClass: 'w-full', colorClass: 'bg-emerald-500' };
}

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
  const strength = computeStrengthScore(watchedPassword);

  const onSubmit = async (values: ResetFormValues) => {
    setServerError(null);
    if (!token) {
      setServerError('Reset token is missing from URL.');
      return;
    }
    try {
      await resetPassword({ token, newPassword: values.newPassword }).unwrap();
      router.replace('/login?reset=1');
    } catch (err) {
      setServerError(parseRtkError(err)?.message ?? 'Unable to reset password.');
    }
  };

  return (
    <AuthShell title={t('resetTitle')} subtitle={t('resetSubtitle')}>
      {!token ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Reset token missing or malformed. Please request a fresh password reset link.</span>
          </div>
          <Link href="/forgot-password" className="block text-center text-xs font-medium text-primary hover:underline">
            Request new reset link
          </Link>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {serverError ? (
            <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{serverError}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="newPassword" className="text-xs font-medium text-foreground">
              {t('newPasswordLabel')}
            </label>
            <Input
              id="newPassword"
              type="password"
              autoComplete="new-password"
              {...form.register('newPassword')}
            />
            <div className="space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div className={`h-full transition-all ${strength.widthClass} ${strength.colorClass}`} />
              </div>
              <p className="text-[11px] text-muted-foreground">Strength: {strength.label}</p>
            </div>
            {form.formState.errors.newPassword ? (
              <p className="text-xs text-rose-600">{form.formState.errors.newPassword.message}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirmPassword" className="text-xs font-medium text-foreground">
              {t('confirmPasswordLabel')}
            </label>
            <Input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              {...form.register('confirmPassword')}
            />
            {form.formState.errors.confirmPassword ? (
              <p className="text-xs text-rose-600">{form.formState.errors.confirmPassword.message}</p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={isLoading}>
            {t('resetSubmit')}
          </Button>
          <Link href="/login" className="block text-center text-xs text-muted-foreground hover:underline">
            {tCommon('backToLogin')}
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
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-72 w-full max-w-md" />
        </div>
      }
    >
      <ResetPasswordFormContent />
    </Suspense>
  );
}
