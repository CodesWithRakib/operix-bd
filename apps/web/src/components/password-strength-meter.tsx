'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@operix/ui';

interface PasswordStrengthMeterProps {
  password: string;
}

export function PasswordStrengthMeter({ password }: PasswordStrengthMeterProps) {
  const t = useTranslations('auth');

  const score = [
    password.length >= 12,
    /[A-Z]/.test(password) && /[a-z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  const strength = (() => {
    if (score <= 1) {
      return { label: t('strengthWeak'), segments: 1, barClass: 'bg-rose-500', textClass: 'text-rose-600' };
    }
    if (score === 2) {
      return { label: t('strengthFair'), segments: 2, barClass: 'bg-amber-500', textClass: 'text-amber-700' };
    }
    if (score === 3) {
      return { label: t('strengthGood'), segments: 3, barClass: 'bg-sky-500', textClass: 'text-sky-700' };
    }
    return { label: t('strengthStrong'), segments: 4, barClass: 'bg-emerald-600', textClass: 'text-emerald-700' };
  })();

  return (
    <div className="space-y-1 pt-0.5">
      <div className="grid grid-cols-4 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className={cn(
              'h-1.5 rounded-full transition-colors',
              password.length > 0 && idx <= strength.segments ? strength.barClass : 'bg-muted',
            )}
          />
        ))}
      </div>
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{t('ruleMinLength')}</span>
        {password.length > 0 ? (
          <span className={cn('font-medium', strength.textClass)}>{strength.label}</span>
        ) : null}
      </div>
    </div>
  );
}
