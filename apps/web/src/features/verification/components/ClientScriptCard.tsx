'use client';

import { useState } from 'react';
import { formatBdtMinor, type VerificationTaskDto } from '@operix/contracts';
import { FileText } from 'lucide-react';
import { Button } from '@operix/ui';

export function ClientScriptCard({ task }: { task: VerificationTaskDto }) {
  const [lang, setLang] = useState<'bn' | 'en'>('bn');
  const brand = task.brandName ?? 'our store';
  const amount = formatBdtMinor(task.codCollectibleMinor, lang);
  const itemsText =
    task.items.length > 0
      ? task.items.map((it) => `${it.productNameSnapshot} (${it.variantNameSnapshot}) ×${it.quantity}`).join(', ')
      : task.orderNumber;

  const bnScript = `আসসালামু আলাইকুম ${task.customerDisplayName}, আমি ${brand}-এর পক্ষ থেকে বলছি। আপনার ${task.orderNumber} নং অর্ডারটি (${itemsText}) কনফার্ম করার জন্য কল করেছি। ডেলিভারি ঠিকানা: ${task.area}, ${task.district}। ক্যাশ অন ডেলিভারি মোট বিল ${amount}। ঠিকানা এবং অর্ডারটি কনফার্ম করলে আমরা আজই পার্সেল প্রসেস করব।`;
  const enScript = `Assalamu alaikum ${task.customerDisplayName}, calling from ${brand} regarding order ${task.orderNumber} (${itemsText}). Please confirm your delivery location in ${task.area}, ${task.district} and total COD payable amount ${amount} so we can hand it over for dispatch.`;

  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-muted/20 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <FileText className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>Seller Call Script · {brand}</span>
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={lang === 'bn' ? 'default' : 'outline'}
            className="h-6 px-2 text-[11px]"
            onClick={() => setLang('bn')}
          >
            বাংলা
          </Button>
          <Button
            type="button"
            size="sm"
            variant={lang === 'en' ? 'default' : 'outline'}
            className="h-6 px-2 text-[11px]"
            onClick={() => setLang('en')}
          >
            English
          </Button>
        </div>
      </div>

      <p className="leading-relaxed text-foreground">{lang === 'bn' ? bnScript : enScript}</p>

      {task.deliveryPolicyText ? (
        <p className="border-t border-border/50 pt-1.5 text-[11px] text-muted-foreground">
          Policy: {task.deliveryPolicyText}
        </p>
      ) : null}
    </div>
  );
}
