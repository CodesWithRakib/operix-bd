'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertCircle, KeyRound } from 'lucide-react';
import { z } from 'zod';
import { Button, Input } from '@operix/ui';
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

  const onSubmit = async (values: CodeFormValues) => {
    setServerError(null);
    if (!pendingMfaToken) {
      setServerError('MFA challenge session expired. Please sign in again.');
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
      setServerError(parseRtkError(err)?.message ?? 'Verification failed. Check code and try again.');
    }
  };

  return (
    <AuthShell
      title={t('mfaTitle')}
      subtitle={pendingMfaEmail ? `${pendingMfaEmail} — ${t('mfaSubtitle')}` : t('mfaSubtitle')}
    >
      {!pendingMfaToken ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>No active MFA challenge found. Please sign in again.</span>
          </div>
          <Link href="/login" className="block text-center text-xs font-medium text-primary hover:underline">
            {tCommon('backToLogin')}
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
            <div className="flex items-center justify-between">
              <label htmlFor="mfa-code" className="text-xs font-medium text-foreground">
                {useBackupMode ? 'Recovery Backup Code' : t('mfaCodeLabel')}
              </label>
              <button
                type="button"
                onClick={() => {
                  setUseBackupMode((prev) => !prev);
                  form.reset({ code: '' });
                }}
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <KeyRound className="h-3 w-3" aria-hidden="true" />
                <span>{useBackupMode ? 'Use 6-digit TOTP' : 'Use backup code'}</span>
              </button>
            </div>
            <Input
              id="mfa-code"
              autoFocus
              inputMode={useBackupMode ? 'text' : 'numeric'}
              placeholder={useBackupMode ? 'ABCD-EF12' : '123456'}
              {...form.register('code')}
            />
            {form.formState.errors.code ? (
              <p className="text-xs text-rose-600">{form.formState.errors.code.message}</p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={isLoading}>
            {t('mfaSubmit')}
          </Button>
          <Link href="/login" className="block text-center text-xs text-muted-foreground hover:underline">
            {tCommon('backToLogin')}
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
