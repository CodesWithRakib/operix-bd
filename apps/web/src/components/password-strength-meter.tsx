'use client';

import { Check, Circle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@operix/ui';

interface PasswordStrengthMeterProps {
  password: string;
  showChecklist?: boolean;
}

export function PasswordStrengthMeter({
  password,
  showChecklist = true,
}: PasswordStrengthMeterProps) {
  const t = useTranslations('auth');

  const hasLength = password.length >= 12;
  const hasMixedCase = /[A-Z]/.test(password) && /[a-z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);

  const score = [hasLength, hasMixedCase, hasNumber, hasSymbol].filter(Boolean).length;

  const strength = (() => {
    if (score <= 1) {
      return {
        label: t('strengthWeak'),
        segments: 1,
        barClass: 'bg-rose-500',
        textClass: 'text-rose-600',
      };
    }
    if (score === 2) {
      return {
        label: t('strengthFair'),
        segments: 2,
        barClass: 'bg-amber-500',
        textClass: 'text-amber-700',
      };
    }
    if (score === 3) {
      return {
        label: t('strengthGood'),
        segments: 3,
        barClass: 'bg-sky-500',
        textClass: 'text-sky-700',
      };
    }
    return {
      label: t('strengthStrong'),
      segments: 4,
      barClass: 'bg-emerald-600',
      textClass: 'text-emerald-700',
    };
  })();

  const rules = [
    { ok: hasLength, label: t('ruleMinLength') },
    { ok: hasMixedCase, label: t('ruleMixedCase') },
    { ok: hasNumber, label: t('ruleNumber') },
    { ok: hasSymbol, label: t('ruleSymbol') },
  ];

  return (
    <div className="space-y-2 pt-0.5">
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted-foreground">{t('passwordStrengthLabel')}</span>
          {password.length > 0 ? (
            <span className={cn('font-medium', strength.textClass)}>{strength.label}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </div>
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
      </div>

      {showChecklist ? (
        <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {rules.map((rule) => (
            <li
              key={rule.label}
              className={cn(
                'flex items-center gap-1.5 text-[11px] transition-colors',
                rule.ok ? 'text-emerald-700' : 'text-muted-foreground',
              )}
            >
              {rule.ok ? (
                <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : (
                <Circle className="h-2.5 w-2.5 shrink-0 opacity-60" aria-hidden="true" />
              )}
              <span>{rule.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
