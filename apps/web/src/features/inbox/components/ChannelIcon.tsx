'use client';

import type { ChannelType } from '@operix/contracts';
import { AtSign, Globe, MessageCircle, MessagesSquare } from 'lucide-react';
import { cn } from '@operix/ui';

const CHANNEL_META: Record<
  ChannelType,
  { label: string; colorClass: string; Icon: typeof MessageCircle }
> = {
  MESSENGER: {
    label: 'Messenger',
    colorClass: 'bg-sky-50 text-sky-700 border-sky-200/70',
    Icon: MessageCircle,
  },
  INSTAGRAM: {
    label: 'Instagram',
    colorClass: 'bg-pink-50 text-pink-700 border-pink-200/70',
    Icon: AtSign,
  },
  WHATSAPP: {
    label: 'WhatsApp',
    colorClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
    Icon: MessagesSquare,
  },
  WEBSITE_CHAT: {
    label: 'Web Chat',
    colorClass: 'bg-slate-100 text-slate-700 border-slate-200/70',
    Icon: Globe,
  },
};

export function ChannelBadge({
  channel,
  compact = false,
  className,
}: {
  channel: ChannelType;
  compact?: boolean;
  className?: string;
}) {
  const meta = CHANNEL_META[channel];
  const Icon = meta.Icon;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium',
        meta.colorClass,
        className,
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {compact ? null : <span>{meta.label}</span>}
    </span>
  );
}
