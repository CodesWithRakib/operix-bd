'use client';

import { forwardRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { AlertTriangle, Eye, EyeOff, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn, Input } from '@operix/ui';

interface PasswordFieldProps extends Omit<ComponentProps<'input'>, 'type'> {
  showCapsWarning?: boolean;
  hasIcon?: boolean;
}

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField(
    { className, showCapsWarning = false, hasIcon = true, onKeyUp, onKeyDown, ...props },
    ref,
  ) {
    const t = useTranslations('auth');
    const [visible, setVisible] = useState(false);
    const [capsLockOn, setCapsLockOn] = useState(false);

    const checkCaps = (event: KeyboardEvent<HTMLInputElement>) => {
      if (showCapsWarning && typeof event.getModifierState === 'function') {
        setCapsLockOn(event.getModifierState('CapsLock'));
      }
    };

    return (
      <div className="space-y-1">
        <div className="relative">
          {hasIcon ? (
            <Lock
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          ) : null}
          <Input
            ref={ref}
            type={visible ? 'text' : 'password'}
            className={cn(hasIcon ? 'pl-8' : '', 'pr-9', className)}
            onKeyDown={(e) => {
              checkCaps(e);
              onKeyDown?.(e);
            }}
            onKeyUp={(e) => {
              checkCaps(e);
              onKeyUp?.(e);
            }}
            {...props}
          />
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            aria-label={visible ? t('hidePassword') : t('showPassword')}
            title={visible ? t('hidePassword') : t('showPassword')}
            className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {visible ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
        {showCapsWarning && capsLockOn ? (
          <p className="flex items-center gap-1 text-[11px] font-medium text-amber-700" role="status">
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{t('capsLockOn')}</span>
          </p>
        ) : null}
      </div>
    );
  },
);
