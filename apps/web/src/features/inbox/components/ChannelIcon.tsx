'use client';

import type { ChannelType } from '@operix/contracts';
import { AtSign, Globe, MessageCircle, MessagesSquare } from 'lucide-react';
import { Badge, type BadgeTone, cn } from '@operix/ui';

const CHANNEL_META: Record<
  ChannelType,
  { label: string; tone: BadgeTone; colorClass?: string; Icon: typeof MessageCircle }
> = {
  MESSENGER: {
    label: 'Messenger',
    tone: 'info',
    Icon: MessageCircle,
  },
  INSTAGRAM: {
    label: 'Instagram',
    tone: 'neutral',
    colorClass: 'bg-pink-50 text-pink-700',
    Icon: AtSign,
  },
  WHATSAPP: {
    label: 'WhatsApp',
    tone: 'success',
    Icon: MessagesSquare,
  },
  WEBSITE_CHAT: {
    label: 'Web Chat',
    tone: 'neutral',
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
    <Badge
      tone={meta.tone}
      title={compact ? meta.label : undefined}
      aria-label={compact ? meta.label : undefined}
      className={cn(
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        meta.colorClass,
        className,
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {compact ? null : <span>{meta.label}</span>}
    </Badge>
  );
}
