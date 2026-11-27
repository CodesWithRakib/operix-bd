'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Mail, Send } from 'lucide-react';
import { ForgotPasswordSchema, type ForgotPasswordDto } from '@operix/contracts';
import { Button, Input } from '@operix/ui';
import { AuthShell } from '../../../components/auth-shell';
import { parseRtkError } from '../../../lib/auth-routing';
import { useForgotPasswordMutation } from '../../../store/api-slice';

export default function ForgotPasswordPage() {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const [forgotPassword, { isLoading }] = useForgotPasswordMutation();
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const form = useForm<ForgotPasswordDto>({
    resolver: zodResolver(ForgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotPasswordDto) => {
    setErrorMsg(null);
    try {
      await forgotPassword(values).unwrap();
      setSubmittedEmail(values.email);
    } catch (err) {
      setErrorMsg(parseRtkError(err)?.message ?? t('forgotErrorFallback'));
    }
  };

  const emailError = form.formState.errors.email?.message;

  return (
    <AuthShell
      title={t('forgotTitle')}
      subtitle={t('forgotSubtitle')}
      variant="recovery"
      badgeLabel={t('showcaseRecoveryBadge')}
    >
      {submittedEmail ? (
        <div className="space-y-4">
          <div
            role="status"
            className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-900"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>{t('forgotSentTo', { email: submittedEmail })}</span>
            </div>
            <p className="leading-relaxed text-emerald-800">{t('forgotSubmitted')}</p>
          </div>

          <div className="flex flex-col gap-2">
            <Button asChild size="lg" className="w-full">
              <Link href="/login">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>{tCommon('backToLogin')}</span>
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => {
                setSubmittedEmail(null);
                setErrorMsg(null);
              }}
            >
              {t('tryAnotherEmail')}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {errorMsg ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-700"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="block text-xs font-medium text-foreground">
              {t('emailLabel')}
            </label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="forgot-email"
                type="email"
                autoComplete="email"
                placeholder="name@company.com"
                className="pl-8"
                aria-invalid={Boolean(emailError)}
                aria-describedby={emailError ? 'forgot-email-error' : undefined}
                {...form.register('email')}
              />
            </div>
            {emailError ? (
              <p id="forgot-email-error" className="text-xs text-rose-600">
                {emailError}
              </p>
            ) : null}
          </div>

          <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{tCommon('loading')}</span>
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('sendResetLink')}</span>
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
