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
import { AuthShell } from '../../../../components/auth-shell';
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

  const onSubmit = async (values: AcceptFormValues) => {
    setServerError(null);
    if (!token) {
      setServerError('Invitation token is missing.');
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
      setServerError(parseRtkError(err)?.message ?? 'Unable to accept invitation.');
    }
  };

  const preview = previewQuery.data?.data;

  return (
    <AuthShell title={t('inviteTitle')} subtitle={t('inviteSubtitle')}>
      {!token ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Invitation token missing. Contact your workspace administrator.</span>
          </div>
          <Link href="/login" className="block text-center text-xs text-primary hover:underline">
            {tCommon('backToLogin')}
          </Link>
        </div>
      ) : previewQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : previewQuery.error || !preview?.valid ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {parseRtkError(previewQuery.error)?.message ??
                'This invitation has expired or was already used.'}
            </span>
          </div>
          <Link href="/login" className="block text-center text-xs text-primary hover:underline">
            {tCommon('backToLogin')}
          </Link>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs">
            <p className="font-medium text-foreground">{preview.email}</p>
            <p className="text-muted-foreground">
              Role: {preview.roleName}
              {preview.tenantName ? ` • ${preview.tenantName}` : ''}
            </p>
          </div>

          {serverError ? (
            <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{serverError}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="invite-name" className="text-xs font-medium text-foreground">
              {t('fullNameLabel')}
            </label>
            <Input
              id="invite-name"
              placeholder="Nusrat Jahan"
              {...form.register('fullName')}
            />
            {form.formState.errors.fullName ? (
              <p className="text-xs text-rose-600">{form.formState.errors.fullName.message}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="invite-password" className="text-xs font-medium text-foreground">
              {t('newPasswordLabel')}
            </label>
            <Input
              id="invite-password"
              type="password"
              autoComplete="new-password"
              {...form.register('password')}
            />
            {form.formState.errors.password ? (
              <p className="text-xs text-rose-600">{form.formState.errors.password.message}</p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {t('inviteSubmit')}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6">
          <Skeleton className="h-72 w-full max-w-md" />
        </div>
      }
    >
      <AcceptInviteContent />
    </Suspense>
  );
}
