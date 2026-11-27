import { cn } from '@operix/ui';

interface BrandIconProps {
  size?: number;
  alt?: string;
  decorative?: boolean;
  className?: string;
}

export function BrandIcon({
  size = 28,
  alt = 'Operix BD',
  decorative = false,
  className,
}: BrandIconProps) {
  return (
    <img
      src="/brand/operix-icon.png"
      alt={decorative ? '' : alt}
      aria-hidden={decorative || undefined}
      width={size}
      height={size}
      className={cn('shrink-0 select-none object-contain', className)}
    />
  );
}

interface BrandLogoProps {
  variant?: 'light' | 'dark';
  alt?: string;
  className?: string;
}

export function BrandLogo({
  variant = 'light',
  alt = 'Operix BD',
  className,
}: BrandLogoProps) {
  const src =
    variant === 'dark' ? '/brand/operix-logo-full-dark.svg' : '/brand/operix-logo-full.svg';

  return (
    <img
      src={src}
      alt={alt}
      width={158}
      height={44}
      className={cn('h-8 w-auto shrink-0 select-none object-contain', className)}
    />
  );
}
