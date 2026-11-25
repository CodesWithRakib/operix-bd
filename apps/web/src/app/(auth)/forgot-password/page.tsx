'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { ForgotPasswordSchema, type ForgotPasswordDto } from '@operix/contracts';
import { Button, Input } from '@operix/ui';
import { AuthShell } from '../../../components/auth-shell';
import { parseRtkError } from '../../../lib/auth-routing';
import { useForgotPasswordMutation } from '../../../store/api-slice';

export default function ForgotPasswordPage() {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const [forgotPassword, { isLoading }] = useForgotPasswordMutation();
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const form = useForm<ForgotPasswordDto>({
    resolver: zodResolver(ForgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotPasswordDto) => {
    setErrorMsg(null);
    try {
      await forgotPassword(values).unwrap();
      setSubmitted(true);
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? 'Unable to send reset instructions.');
    }
  };

  return (
    <AuthShell title={t('forgotTitle')} subtitle={t('forgotSubtitle')}>
      {submitted ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-md border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('forgotSubmitted')}</span>
          </div>
          <Link href="/login" className="block text-center text-xs font-medium text-primary hover:underline">
            {tCommon('backToLogin')}
          </Link>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {errorMsg ? (
            <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="text-xs font-medium text-foreground">
              {t('emailLabel')}
            </label>
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              {...form.register('email')}
            />
            {form.formState.errors.email ? (
              <p className="text-xs text-rose-600">{form.formState.errors.email.message}</p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={isLoading}>
            {t('sendResetLink')}
          </Button>

          <Link href="/login" className="block text-center text-xs text-muted-foreground hover:underline">
            {tCommon('backToLogin')}
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
