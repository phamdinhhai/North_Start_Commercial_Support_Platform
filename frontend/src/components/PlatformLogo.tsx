import { Plug } from 'lucide-react';
import { cn } from '@/lib/utils';
import { resolvePlatformBrandKey, type PlatformBrandKey } from './platform-brand';

export { resolvePlatformBrandKey, type PlatformBrandKey };

export interface PlatformLogoProps {
  readonly platform?: string | null;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly framed?: boolean;
  readonly className?: string;
}

const FRAMED_WRAPPER_SIZES: Readonly<Record<'sm' | 'md' | 'lg', string>> = {
  sm: 'size-6',
  md: 'size-9',
  lg: 'size-10',
};

const FRAMED_SVG_SIZES: Readonly<Record<'sm' | 'md' | 'lg', string>> = {
  sm: 'size-4',
  md: 'size-5',
  lg: 'size-6',
};

const INLINE_SVG_SIZES: Readonly<Record<'sm' | 'md' | 'lg', string>> = {
  sm: 'size-4',
  md: 'size-6',
  lg: 'size-8',
};

function BrandMarkSvg({ brandKey, svgClass }: { readonly brandKey: PlatformBrandKey; readonly svgClass: string }) {
  switch (brandKey) {
    case 'google-ads':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <path d="M4 22.93a4 4 0 1 1 0-8 4 4 0 0 1 0 8Z" fill="#34A853" />
          <path d="M23.464 16.929 15.463 3.072A4 4 0 0 0 8.534 7.072l8.001 13.857a4 4 0 0 0 6.929-4Z" fill="#4285F4" />
          <path d="M7.514 4.844 1.565 15.148A4.5 4.5 0 0 1 4 14.43a4.5 4.5 0 0 1 4.494 4.715l3.217-5.573-3.61-6.25a4 4 0 0 1-.587-2.478Z" fill="#FBBC04" />
        </svg>
      );
    case 'meta':
      return (
        <svg viewBox="0 0 24 24" fill="#0866FF" className={svgClass} aria-hidden="true" focusable="false">
          <path d="M6.915 4.03C2.484 4.03 0 9.95 0 14.449c0 3.37 1.276 5.521 4.439 5.521 2.93 0 4.146-2.574 6.628-6.764l.942-1.664 2.335 3.895c1.883 3.15 3.38 4.533 5.53 4.533 2.788 0 4.126-1.93 4.126-5.56 0-5.53-2.73-10.38-6.8-10.38-2.04 0-3.835 1.53-5.173 3.348C10.16 5.01 8.593 4.03 6.915 4.03Zm-.04 2.606c1.55 0 2.445 1.193 3.908 3.025l-1.02 1.566c-2.22 3.41-3.576 6.155-5.323 6.155-1.23 0-2.154-1.075-2.154-2.9 0-3.755 2.088-7.846 4.588-7.846Zm10.2-.553c2.488 0 4.639 4.054 4.639 8.4 0 1.547-.368 2.899-1.839 2.899-1.193 0-2.027-1.42-4.496-5.362l-1.872-3.008c1.12-1.814 2.248-2.929 3.559-2.929Z" />
        </svg>
      );
    case 'tiktok':
      return (
        <svg viewBox="0 0 58 58" className={svgClass} aria-hidden="true" focusable="false">
          <path d="M25.98 0v37.68c0 4.94-3.55 8.11-7.88 8.11-1.43 0-2.79-.33-3.97-.95 1.5 1.91 3.87 3.01 6.47 3.01 4.32 0 7.87-3.17 7.87-8.11V2.06h6.85A20.3 20.3 0 0 1 34.87 0h-8.89ZM20.36 21.91v-1.87a15.6 15.6 0 0 0-2.45-.19C8.16 19.85 0 27.66 0 37.35c0 6.36 3.1 11.79 7.81 15.01a18.09 18.09 0 0 1-5.32-12.96c0-9.67 8.14-17.48 17.87-17.49Zm29-6.56v-1.69a17.4 17.4 0 0 1-7.63-2.55 16.14 16.14 0 0 0 7.63 4.24Z" fill="#2DCCD3" />
          <path d="M41.73 11.11a17.48 17.48 0 0 1-4.37-9.05h-2.04c1.16 4.23 3.56 7.18 6.41 9.05Zm7.63 11.37a19.31 19.31 0 0 1-11-2.97c3.84 3.84 8.5 5.03 13.5 5.03v-8.82a17.4 17.4 0 0 1-2.5-.37v7.13ZM14.13 44.84a8.05 8.05 0 0 1-1.7-5.1c0-5.7 4.47-8.72 10.42-8.09v-9.55a14.98 14.98 0 0 0-2.45-.2h-.04v7.69c-5.95-.62-10.42 2.38-10.42 8.09 0 3.34 1.71 5.87 4.19 7.16Zm21.74-7.78c0 12.03-9.22 18.41-17.91 18.41-3.76 0-7.26-1.14-10.15-3.11a18.12 18.12 0 0 0 12.64 5.17c8.69 0 17.91-6.38 17.91-18.41V19.51a19.9 19.9 0 0 1-2.49-2.06v19.61Z" fill="#F1204A" />
          <path d="M35.32 2.06h-6.85v37.68c0 4.94-3.55 8.11-7.87 8.11-2.6 0-4.97-1.1-6.47-3.01-2.48-1.29-4.19-3.82-4.19-7.16 0-5.71 4.47-8.71 10.42-8.09v-7.68C10.63 21.93 2.49 29.73 2.49 39.4c0 5.16 2.04 9.71 5.32 12.96 2.89 1.97 6.39 3.11 10.15 3.11 8.69 0 17.91-6.38 17.91-18.41V17.45c.8.8 1.63 1.48 2.49 2.06a19.31 19.31 0 0 0 11 2.97v-7.13a16.14 16.14 0 0 1-7.63-4.24c-2.85-1.87-5.25-4.82-6.41-9.05Z" fill="#000" />
        </svg>
      );
    case 'zalo-personal':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <rect width="24" height="24" rx="6" fill="#0068FF" />
          <text
            x="12"
            y="15.3"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="9.2"
            fontWeight="800"
            fontFamily="Inter, system-ui, sans-serif"
          >
            Zalo
          </text>
        </svg>
      );
    case 'zalo-oa':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <rect width="24" height="24" rx="6" fill="#0068FF" />
          <text
            x="12"
            y="11"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="8.2"
            fontWeight="800"
            fontFamily="Inter, system-ui, sans-serif"
          >
            Zalo
          </text>
          <rect x="4.5" y="13.5" width="15" height="7" rx="3.5" fill="#FACC15" />
          <text
            x="12"
            y="18.9"
            textAnchor="middle"
            fill="#0F172A"
            fontSize="5.8"
            fontWeight="800"
            fontFamily="Inter, system-ui, sans-serif"
          >
            OA
          </text>
        </svg>
      );
    case 'pancake':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <rect width="24" height="24" rx="6" fill="#FFF7ED" />
          <path d="M5 14.3c0 1.4 3.13 2.55 7 2.55s7-1.15 7-2.55v2.05c0 1.4-3.13 2.55-7 2.55s-7-1.15-7-2.55V14.3Z" fill="#C2410C" />
          <path d="M5 10.9c0 1.4 3.13 2.55 7 2.55s7-1.15 7-2.55v2.05c0 1.4-3.13 2.55-7 2.55s-7-1.15-7-2.55V10.9Z" fill="#EA580C" />
          <ellipse cx="12" cy="8.4" rx="7" ry="2.7" fill="#F97316" />
          <ellipse cx="12" cy="7.9" rx="2.3" ry="0.9" fill="#FED7AA" />
          <path d="M18.8 18.8 16.1 18l1.8-1.5.9 2.3Z" fill="#C2410C" />
        </svg>
      );
    case 'pancake-pos':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <rect width="24" height="24" rx="6" fill="#FFF7ED" />
          <path d="M4.2 13.7c0 1.25 2.75 2.25 6.15 2.25s6.15-1 6.15-2.25v1.85c0 1.25-2.75 2.25-6.15 2.25s-6.15-1-6.15-2.25V13.7Z" fill="#C2410C" />
          <path d="M4.2 10.6c0 1.25 2.75 2.25 6.15 2.25s6.15-1 6.15-2.25v1.85c0 1.25-2.75 2.25-6.15 2.25s-6.15-1-6.15-2.25V10.6Z" fill="#EA580C" />
          <ellipse cx="10.35" cy="8.3" rx="6.15" ry="2.45" fill="#F97316" />
          <ellipse cx="10.35" cy="7.9" rx="2" ry="0.8" fill="#FED7AA" />
          <rect x="12" y="13.2" width="11" height="9.8" rx="2.5" fill="#0F766E" />
          <text
            x="17.5"
            y="19.8"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="4.9"
            fontWeight="800"
            fontFamily="Inter, system-ui, sans-serif"
          >
            POS
          </text>
        </svg>
      );
    case 'hubspot':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <line x1="13.4" y1="5.6" x2="13.4" y2="9.4" stroke="#FF7A59" strokeWidth="1.9" strokeLinecap="round" />
          <line x1="7.2" y1="8.1" x2="10.4" y2="10.7" stroke="#FF7A59" strokeWidth="1.9" strokeLinecap="round" />
          <line x1="6.4" y1="18.1" x2="10.2" y2="15.5" stroke="#FF7A59" strokeWidth="1.9" strokeLinecap="round" />
          <circle cx="13.4" cy="13.4" r="4.1" fill="none" stroke="#FF7A59" strokeWidth="2.3" />
          <circle cx="13.4" cy="4.2" r="2.2" fill="#FF7A59" />
          <circle cx="5.9" cy="7.2" r="1.7" fill="#FF7A59" />
          <circle cx="5.1" cy="19" r="2.3" fill="#FF7A59" />
        </svg>
      );
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" className={svgClass} aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="11" fill="#1877F2" />
          <path
            d="M15.4 15.4l.5-3.3h-3.1v-2.1c0-.9.44-1.8 1.87-1.8h1.45V5.4s-1.31-.22-2.57-.22c-2.62 0-4.33 1.59-4.33 4.46v2.52H6.38v3.3h2.84v7.5a11.1 11.1 0 0 0 3.58 0v-7.5h2.6Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    default:
      return <Plug aria-hidden="true" className={cn(svgClass, 'text-primary')} />;
  }
}

export function PlatformLogo({
  platform,
  size = 'md',
  framed = false,
  className,
}: PlatformLogoProps) {
  const brandKey = resolvePlatformBrandKey(platform);
  const svgClass = framed ? FRAMED_SVG_SIZES[size] : INLINE_SVG_SIZES[size];

  if (framed) {
    return (
      <span
        data-platform-brand={brandKey}
        aria-hidden="true"
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-lg border border-border/80 bg-white shadow-xs',
          FRAMED_WRAPPER_SIZES[size],
          className,
        )}
      >
        <BrandMarkSvg brandKey={brandKey} svgClass={svgClass} />
      </span>
    );
  }

  return (
    <span
      data-platform-brand={brandKey}
      aria-hidden="true"
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
    >
      <BrandMarkSvg brandKey={brandKey} svgClass={svgClass} />
    </span>
  );
}
