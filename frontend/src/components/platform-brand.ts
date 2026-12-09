export type PlatformBrandKey =
  | 'meta'
  | 'google-ads'
  | 'tiktok'
  | 'zalo-oa'
  | 'zalo-personal'
  | 'pancake'
  | 'pancake-pos'
  | 'hubspot'
  | 'facebook'
  | 'generic';

/**
 * Normalizes any North Start providerId, connectorId, providerSurface, or channel
 * identifier to a canonical brand key for inline SVG mark rendering.
 */
export function resolvePlatformBrandKey(identifier?: string | null): PlatformBrandKey {
  const raw = (identifier ?? '').trim().toLowerCase();
  if (!raw) return 'generic';
  const normalized = raw.replace(/[_\s]+/g, '-');

  if (normalized.includes('pancake-pos') || normalized === 'pos-pancake') {
    return 'pancake-pos';
  }
  if (normalized.includes('pancake')) {
    return 'pancake';
  }
  if (normalized.includes('zalo-oa') || normalized.includes('zalo-official')) {
    return 'zalo-oa';
  }
  if (normalized.includes('zalo')) {
    return 'zalo-personal';
  }
  if (
    normalized.includes('google-ads')
    || normalized === 'google'
    || normalized === 'gads'
    || normalized.startsWith('google-')
  ) {
    return 'google-ads';
  }
  if (normalized.includes('tiktok')) {
    return 'tiktok';
  }
  if (normalized.includes('facebook') || normalized === 'fb' || normalized.startsWith('fb-')) {
    return 'facebook';
  }
  if (normalized.includes('meta') || normalized === 'messenger') {
    return 'meta';
  }
  if (normalized.includes('hubspot')) {
    return 'hubspot';
  }
  return 'generic';
}
