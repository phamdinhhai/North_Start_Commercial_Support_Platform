import { useEffect, useState } from 'react';
import { PlatformLogo, resolvePlatformBrandKey } from '@/components/PlatformLogo';
import {
  getAvatarToneClass,
  getCustomerInitials,
  isSafeRenderableMediaUrl,
  nativePlatformLabel,
} from './inbox-display-helpers';

const SIZE_CLASSES = {
  sm: 'size-8 text-[11px]',
  md: 'size-9 text-xs',
  lg: 'size-11 text-sm',
} as const;

const FALLBACK_PLATFORM_BADGE: Readonly<Record<string, { readonly bg: string; readonly label: string }>> = {
  instagram: { bg: 'bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white', label: 'IG' },
  whatsapp: { bg: 'bg-emerald-600 text-white', label: 'WA' },
  whatsapp_official: { bg: 'bg-emerald-600 text-white', label: 'WA' },
  telegram: { bg: 'bg-sky-500 text-white', label: 'TG' },
  line: { bg: 'bg-green-500 text-white', label: 'LN' },
  pke_chat_plugin: { bg: 'bg-slate-700 text-white', label: 'LC' },
};

export function NativePlatformBadge({
  pagePlatform,
  provider,
  size = 'sm',
}: {
  readonly pagePlatform?: string | null;
  readonly provider?: string | null;
  readonly size?: 'xs' | 'sm';
}) {
  const key = (pagePlatform || provider || '').trim().toLowerCase();
  const brandKey = resolvePlatformBrandKey(key);
  const label = nativePlatformLabel(pagePlatform, provider);
  const dim = size === 'xs' ? 'size-4 text-[8px]' : 'size-5 text-[9px]';

  if (brandKey !== 'generic') {
    return (
      <span
        title={label}
        data-platform-label={label}
        className={`inline-flex shrink-0 items-center justify-center rounded-full border border-white bg-white shadow-xs ${dim}`}
      >
        <PlatformLogo platform={key} size="sm" className={size === 'xs' ? 'scale-75' : 'scale-90'} />
      </span>
    );
  }

  const fallback = FALLBACK_PLATFORM_BADGE[key];
  return (
    <span
      title={label}
      data-platform-label={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-white font-bold shadow-xs ${dim} ${
        fallback ? fallback.bg : 'bg-slate-600 text-white'
      }`}
    >
      {fallback ? fallback.label : label.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function CustomerAvatar({
  name,
  avatarUrl,
  seed,
  pagePlatform,
  provider,
  size = 'md',
  showPlatformBadge = false,
}: {
  readonly name: string;
  readonly avatarUrl?: string | null;
  readonly seed?: string | null;
  readonly pagePlatform?: string | null;
  readonly provider?: string | null;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly showPlatformBadge?: boolean;
}) {
  const rawSafeUrl = isSafeRenderableMediaUrl(avatarUrl);
  // Enforce same-origin CSP (`img-src 'self' data: blob:`) so uncached external CDN refs fall back cleanly to initials
  const safeUrl = rawSafeUrl && (rawSafeUrl.startsWith('/') || rawSafeUrl.startsWith('data:') || rawSafeUrl.startsWith('blob:'))
    ? rawSafeUrl
    : null;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [safeUrl]);

  const initials = getCustomerInitials(name);
  const toneClass = getAvatarToneClass(seed || name);
  const sizeClass = SIZE_CLASSES[size];

  return (
    <span className="relative inline-flex shrink-0">
      {safeUrl && !imgFailed ? (
        <img
          src={safeUrl}
          alt={name}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className={`${sizeClass} rounded-full border border-border/60 object-cover bg-muted`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${sizeClass} grid place-items-center rounded-full font-semibold ${toneClass}`}
        >
          {initials}
        </span>
      )}
      {showPlatformBadge && (
        <span className="absolute -bottom-1 -right-1">
          <NativePlatformBadge pagePlatform={pagePlatform} provider={provider} size="xs" />
        </span>
      )}
    </span>
  );
}
