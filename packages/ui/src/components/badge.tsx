import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'unknown';

export const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium leading-none transition-colors',
  {
    variants: {
      tone: {
        neutral: 'border-slate-200/70 bg-slate-100 text-slate-700',
        success: 'border-emerald-200/70 bg-emerald-50 text-emerald-700',
        warning: 'border-amber-200/70 bg-amber-50 text-amber-800',
        danger: 'border-rose-200/70 bg-rose-50 text-rose-700',
        info: 'border-sky-200/70 bg-sky-50 text-sky-700',
        unknown: 'border-purple-200/70 bg-purple-50 text-purple-800',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
);

export interface BadgeProps
  extends ComponentProps<'span'>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone = 'neutral', ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ tone }), className)}
      {...props}
    />
  );
}
