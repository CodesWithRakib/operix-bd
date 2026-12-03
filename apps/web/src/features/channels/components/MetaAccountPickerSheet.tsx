'use client';

import { useState } from 'react';
import type { ChannelConnectionDto } from '@operix/contracts';
import { Plug } from 'lucide-react';
import {
  Button,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StateBoundary,
} from '@operix/ui';
import { parseRtkError } from '../../../lib/auth-routing';
import { useCompleteOAuthSelectionMutation, useGetOAuthSelectionQuery } from '../api/channels.api';

interface MetaAccountPickerSheetProps {
  selectionId: string;
  tenantId: string;
  locale: 'en' | 'bn';
  onConnected: (connection: ChannelConnectionDto) => void;
  onClose: () => void;
}

export function MetaAccountPickerSheet({
  selectionId,
  tenantId,
  locale,
  onConnected,
  onClose,
}: MetaAccountPickerSheetProps) {
  const selectionQuery = useGetOAuthSelectionQuery({ selectionId, tenantId });
  const [completeSelection, { isLoading: isConnecting }] = useCompleteOAuthSelectionMutation();
  const [error, setError] = useState<string | null>(null);
  const queryError = parseRtkError(selectionQuery.error);
  const selection = selectionQuery.data?.data;

  const handleSelect = async (externalAccountId: string) => {
    setError(null);
    try {
      const res = await completeSelection({
        selectionId,
        tenantId,
        body: { externalAccountId },
        idempotencyKey: crypto.randomUUID(),
      }).unwrap();
      onConnected(res.data);
    } catch (err) {
      setError(parseRtkError(err)?.message ?? 'Unable to connect account.');
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>
            {locale === 'bn' ? 'অ্যাকাউন্ট নির্বাচন করুন' : 'Choose an account to connect'}
          </SheetTitle>
          <SheetDescription>
            {locale === 'bn'
              ? 'শুধুমাত্র নির্বাচিত অ্যাকাউন্ট থেকে বার্তা গ্রহণ করা হবে।'
              : 'Messages will be received only for the account you select.'}
          </SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-2">
          {error ? (
            <p role="alert" className="rounded-xl bg-rose-50/80 px-3 py-2 text-xs text-rose-900">
              {error}
            </p>
          ) : null}
          <StateBoundary
            isLoading={selectionQuery.isLoading}
            isForbidden={queryError?.status === 403}
            errorMessage={queryError && queryError.status !== 403 ? queryError.message : null}
          >
            <ul className="space-y-2">
              {selection?.accounts.map((account) => (
                <li
                  key={account.externalAccountId}
                  className="flex items-center justify-between gap-3 rounded-xl bg-muted/45 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">
                      {account.displayName}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {account.pageName} · {account.externalAccountId}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={isConnecting}
                    aria-label={`Connect ${account.displayName}`}
                    onClick={() => void handleSelect(account.externalAccountId)}
                  >
                    <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{locale === 'bn' ? 'সংযুক্ত করুন' : 'Connect'}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </StateBoundary>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
