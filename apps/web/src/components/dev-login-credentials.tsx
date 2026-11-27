'use client';

import { useTranslations } from 'next-intl';
import { Button, cn } from '@operix/ui';

export interface DevCredentialAccount {
  email: string;
  roleLabel: string;
  scope: 'Platform' | 'Staff' | 'Client';
}

export const DEV_SEEDED_PASSWORD = 'OperixDev#2026';

export const DEV_SEEDED_ACCOUNTS: readonly DevCredentialAccount[] = [
  { email: 'owner@local.operixbd.com', roleLabel: 'Platform Owner', scope: 'Platform' },
  { email: 'ops@local.operixbd.com', roleLabel: 'Ops Manager', scope: 'Staff' },
  { email: 'lead@local.operixbd.com', roleLabel: 'Team Lead', scope: 'Staff' },
  { email: 'exec@local.operixbd.com', roleLabel: 'Ops Executive', scope: 'Staff' },
  { email: 'sales@local.operixbd.com', roleLabel: 'Sales Agent', scope: 'Staff' },
  { email: 'finance@local.operixbd.com', roleLabel: 'Finance Manager', scope: 'Staff' },
  { email: 'qa@local.operixbd.com', roleLabel: 'QA Reviewer', scope: 'Staff' },
  { email: 'support@local.operixbd.com', roleLabel: 'Support Agent', scope: 'Staff' },
  { email: 'client@local.operixbd.com', roleLabel: 'Client Owner', scope: 'Client' },
  { email: 'client.mgr@local.operixbd.com', roleLabel: 'Client Manager', scope: 'Client' },
  { email: 'client.staff@local.operixbd.com', roleLabel: 'Client Staff', scope: 'Client' },
  { email: 'client.finance@local.operixbd.com', roleLabel: 'Client Finance', scope: 'Client' },
];

interface DevLoginCredentialsProps {
  selectedEmail: string;
  onSelect: (email: string, password: string) => void;
}

export function DevLoginCredentials({ selectedEmail, onSelect }: DevLoginCredentialsProps) {
  const t = useTranslations('auth');

  if (process.env.NODE_ENV === 'production') {
    return null;
  }

  return (
    <div className="mt-4 rounded-xl bg-muted/50 p-2.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
        <span className="font-semibold text-foreground">{t('devQuickFillTitle')}</span>
        <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[10px] text-primary">
          {DEV_SEEDED_PASSWORD}
        </code>
      </div>

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {DEV_SEEDED_ACCOUNTS.map((account) => {
          const isSelected = selectedEmail.toLowerCase() === account.email.toLowerCase();
          return (
            <Button
              key={account.email}
              type="button"
              variant="ghost"
              onClick={() => onSelect(account.email, DEV_SEEDED_PASSWORD)}
              className={cn(
                'h-auto w-full flex-col items-start justify-start gap-0.5 rounded-xl px-2.5 py-1.5 text-left font-normal',
                isSelected
                  ? 'bg-primary text-primary-foreground hover:bg-primary/95 hover:text-primary-foreground'
                  : 'bg-card text-foreground hover:bg-teal-50',
              )}
            >
              <span className="flex w-full items-center justify-between gap-1 text-[11px] font-medium">
                <span className="truncate">{account.roleLabel}</span>
                <span
                  className={cn(
                    'text-[10px]',
                    isSelected ? 'text-teal-50' : 'text-muted-foreground',
                  )}
                >
                  {account.scope}
                </span>
              </span>
              <span
                className={cn(
                  'w-full truncate font-mono text-[10px]',
                  isSelected ? 'text-teal-50' : 'text-muted-foreground',
                )}
              >
                {account.email}
              </span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}
