'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, ArrowLeft, Building2, Loader2, Shield, User, UserPlus } from 'lucide-react';
import { z } from 'zod';
import { PasswordStrengthSchema } from '@operix/contracts';
import { Button, Input, Skeleton } from '@operix/ui';
import { AuthTopBar } from '../../../../components/auth-shell';
import { PasswordField } from '../../../../components/password-field';
import { PasswordStrengthMeter } from '../../../../components/password-strength-meter';
import { parseRtkError } from '../../../../lib/auth-routing';
import { useAcceptInvitationMutation, useValidateInvitationQuery } from '../../../../store/api-slice';

const AcceptFormSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(180),
  password: PasswordStrengthSchema,
});
type AcceptFormValues = z.infer<typeof AcceptFormSchema>;

function AcceptInviteContent() {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';

  const previewQuery = useValidateInvitationQuery(token, { skip: !token });
  const [acceptInvitation, { isLoading: isSubmitting }] = useAcceptInvitationMutation();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<AcceptFormValues>({
    resolver: zodResolver(AcceptFormSchema),
    defaultValues: { fullName: '', password: '' },
  });

  const watchedPassword = form.watch('password');

  const onSubmit = async (values: AcceptFormValues) => {
    setServerError(null);
    if (!token) {
      setServerError(t('inviteMissingToken'));
      return;
    }
    try {
      await acceptInvitation({
        token,
        fullName: values.fullName,
        password: values.password,
      }).unwrap();
      router.replace('/login?invited=1');
    } catch (err) {
      setServerError(parseRtkError(err)?.message ?? t('inviteErrorFallback'));
    }
  };

  const preview = previewQuery.data?.data;
  const fullNameErr = form.formState.errors.fullName?.message;
  const passwordErr = form.formState.errors.password?.message;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AuthTopBar />

      <main className="mx-auto flex w-full max-w-md flex-1 items-center justify-center px-4 pb-12 pt-4">
        <div className="w-full overflow-hidden rounded-2xl bg-card">
          <div className="bg-teal-50/70 px-6 py-5 sm:px-8">
            <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-semibold tracking-tight text-foreground">
              {t('inviteTitle')}
            </h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {t('inviteSubtitle')}
            </p>
          </div>

          <div className="p-6 sm:px-8 sm:py-6">
            {!token ? (
              <div className="space-y-4">
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg bg-rose-50 p-3 text-xs text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t('inviteMissingToken')}</span>
                </div>
                <Button asChild variant="secondary" size="lg" className="w-full">
                  <Link href="/login">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>{tCommon('backToLogin')}</span>
                  </Link>
                </Button>
              </div>
            ) : previewQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-9 w-full rounded-lg" />
                <Skeleton className="h-9 w-full rounded-lg" />
                <Skeleton className="h-10 w-full rounded-lg" />
              </div>
            ) : previewQuery.error || !preview?.valid ? (
              <div className="space-y-4">
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg bg-rose-50 p-3 text-xs text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{parseRtkError(previewQuery.error)?.message ?? t('inviteInvalidToken')}</span>
                </div>
                <Button asChild variant="secondary" size="lg" className="w-full">
                  <Link href="/login">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>{tCommon('backToLogin')}</span>
                  </Link>
                </Button>
              </div>
            ) : (
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
                <div className="space-y-1 rounded-xl bg-muted/50 px-3.5 py-2.5 text-xs">
                  <p className="font-semibold text-foreground">{preview.email}</p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Shield className="h-3 w-3 text-primary" aria-hidden="true" />
                      <span>{preview.roleName}</span>
                    </span>
                    {preview.tenantName ? (
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3 w-3 text-primary" aria-hidden="true" />
                        <span>{preview.tenantName}</span>
                      </span>
                    ) : null}
                  </div>
                </div>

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
                  <label htmlFor="invite-name" className="block text-xs font-medium text-foreground">
                    {t('fullNameLabel')}
                  </label>
                  <div className="relative">
                    <User
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      id="invite-name"
                      autoComplete="name"
                      placeholder="Nusrat Jahan"
                      className="pl-8"
                      aria-invalid={Boolean(fullNameErr)}
                      {...form.register('fullName')}
                    />
                  </div>
                  {fullNameErr ? <p className="text-xs text-rose-600">{fullNameErr}</p> : null}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="invite-password" className="block text-xs font-medium text-foreground">
                    {t('newPasswordLabel')}
                  </label>
                  <PasswordField
                    id="invite-password"
                    autoComplete="new-password"
                    showCapsWarning
                    aria-invalid={Boolean(passwordErr)}
                    {...form.register('password')}
                  />
                  <PasswordStrengthMeter password={watchedPassword} />
                  {passwordErr ? <p className="text-xs text-rose-600">{passwordErr}</p> : null}
                </div>

                <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>{tCommon('loading')}</span>
                    </>
                  ) : (
                    <span>{t('inviteSubmit')}</span>
                  )}
                </Button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-80 w-full max-w-md rounded-2xl" />
        </div>
      }
    >
      <AcceptInviteContent />
    </Suspense>
  );
}
