/**
 * §4 Pancake Separate Page Avatar & Customer Avatar Resolver.
 * Official pinned endpoint: `GET https://pages.fm/api/v1/pages/{page_id}/avatar/{psid}?access_token=...`
 * (returns HTTP 301/302 `Location` to CDN URL).
 *
 * Security & Evidence Honesty:
 * - Page avatar and Customer avatar are tracked as strictly separate tracks.
 * - Redirect targets are checked against an explicit HTTPS CDN allowlist.
 * - Query tokens are NEVER logged or echoed in errors or persisted URLs.
 * - NEVER marks `binary_downloaded` when only a URL reference exists; binary download requires
 *   explicit `binaryDownloadAuthorized === true`.
 */

import { DurableAdaptiveError } from '../../ports/adaptive-acquisition';

const OFFICIAL_PANCAKE_USER_API_ORIGIN = 'https://pages.fm';
const ALLOWED_AVATAR_CDN_HOSTS = [
  'pages.fm',
  'cdn.pages.fm',
  'content.pancake.vn',
  'pancake.vn',
  'fbcdn.net',
  'fbsbx.com',
  'tiktokcdn.com',
] as const;

export type AvatarSubjectKind = 'page_avatar' | 'customer_avatar';
export type AvatarAssetState = 'reference_only' | 'binary_downloaded' | 'unavailable' | 'unauthorized_binary';

export interface PancakeAvatarResolution {
  readonly subjectKind: AvatarSubjectKind;
  readonly workspaceId: string;
  readonly pageId: string;
  readonly subjectId: string;
  readonly assetState: AvatarAssetState;
  readonly resolvedCdnUrl: string | null;
  readonly contentType: string | null;
  readonly byteSize: number | null;
  readonly binaryDownloaded: boolean;
  readonly reason: string | null;
}

export interface PancakeAvatarFetchOptions {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly subjectId: string;
  readonly subjectKind: AvatarSubjectKind;
  readonly accessToken?: string | null;
  readonly binaryDownloadAuthorized: boolean;
  readonly maxBytes?: number;
  readonly baseOriginOverrideForTest?: string;
  readonly allowedCdnHostsOverrideForTest?: readonly string[];
  readonly fetcher?: typeof fetch;
}

function isAllowedCdnUrl(rawUrl: string, allowTestHosts?: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (allowTestHosts && allowTestHosts.includes(parsed.hostname)) {
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_AVATAR_CDN_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function sanitizeAvatarUrl(rawUrl: string, token?: string | null): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of ['access_token', 'page_access_token']) {
      if (parsed.searchParams.has(key)) parsed.searchParams.set(key, '[REDACTED]');
    }
    let out = parsed.toString();
    if (token && token.length >= 4) out = out.split(token).join('[REDACTED]');
    return out;
  } catch {
    return '[INVALID_URL]';
  }
}

function validateSafePathToken(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f/\\?#]/.test(trimmed)) {
    throw new DurableAdaptiveError('AVATAR_IDENTIFIER_INVALID', 400, `Invalid ${label}`);
  }
  return trimmed;
}

/**
 * Resolves a Page or Customer avatar through the official Pancake avatar route.
 * Step 1: Manual redirect inspection (`redirect: 'manual'`) validates allowlisted CDN `Location` header.
 * Step 2: Only if `binaryDownloadAuthorized === true` does it fetch bounded image bytes from the allowlisted CDN.
 */
export async function resolvePancakeAvatar(input: PancakeAvatarFetchOptions): Promise<PancakeAvatarResolution> {
  const pageId = validateSafePathToken(input.pageId, 'pageId');
  const subjectId = validateSafePathToken(input.subjectId, 'subjectId');
  const origin = input.baseOriginOverrideForTest ?? OFFICIAL_PANCAKE_USER_API_ORIGIN;
  if (!input.baseOriginOverrideForTest && origin !== OFFICIAL_PANCAKE_USER_API_ORIGIN) {
    throw new DurableAdaptiveError('LIVE_ORIGIN_NOT_ALLOWLISTED', 403, 'Avatar route must use official pages.fm origin');
  }
  const url = new URL(`${origin}/api/v1/pages/${encodeURIComponent(pageId)}/avatar/${encodeURIComponent(subjectId)}`);
  if (input.accessToken) url.searchParams.set('access_token', input.accessToken);

  const fetcher = input.fetcher ?? fetch;
  const res = await fetcher(url.toString(), {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 301 || res.status === 302 || res.status === 307 || res.status === 308) {
    const location = res.headers.get('location')?.trim() ?? '';
    if (!location || !isAllowedCdnUrl(location, input.allowedCdnHostsOverrideForTest)) {
      throw new DurableAdaptiveError('AVATAR_CDN_REDIRECT_BLOCKED', 403, 'Avatar redirect target is not on allowlisted CDN');
    }
    const cleanUrl = sanitizeAvatarUrl(location, input.accessToken);
    if (!input.binaryDownloadAuthorized) {
      return Object.freeze({
        subjectKind: input.subjectKind,
        workspaceId: input.workspaceId,
        pageId,
        subjectId,
        assetState: 'reference_only' as const,
        resolvedCdnUrl: cleanUrl,
        contentType: null,
        byteSize: null,
        binaryDownloaded: false,
        reason: 'URL reference resolved; binary download not authorized under metadata-only grant',
      });
    }
    const maxBytes = Math.max(1024, input.maxBytes ?? 2 * 1024 * 1024);
    const cdnRes = await fetcher(location, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!cdnRes.ok) {
      return Object.freeze({
        subjectKind: input.subjectKind,
        workspaceId: input.workspaceId,
        pageId,
        subjectId,
        assetState: 'unavailable' as const,
        resolvedCdnUrl: cleanUrl,
        contentType: null,
        byteSize: null,
        binaryDownloaded: false,
        reason: `CDN fetch returned HTTP ${cdnRes.status}`,
      });
    }
    const buf = Buffer.from(await cdnRes.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new DurableAdaptiveError('AVATAR_BINARY_TOO_LARGE', 413, `Avatar binary exceeds ${maxBytes} byte cap`);
    }
    const ct = (cdnRes.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() || null;
    if (!ct || !ct.startsWith('image/')) {
      throw new DurableAdaptiveError('AVATAR_MIME_INVALID', 415, 'Avatar binary content-type must be image/*');
    }
    return Object.freeze({
      subjectKind: input.subjectKind,
      workspaceId: input.workspaceId,
      pageId,
      subjectId,
      assetState: 'binary_downloaded' as const,
      resolvedCdnUrl: cleanUrl,
      contentType: ct,
      byteSize: buf.byteLength,
      binaryDownloaded: true,
      reason: null,
    });
  }

  return Object.freeze({
    subjectKind: input.subjectKind,
    workspaceId: input.workspaceId,
    pageId,
    subjectId,
    assetState: 'unavailable' as const,
    resolvedCdnUrl: null,
    contentType: null,
    byteSize: null,
    binaryDownloaded: false,
    reason: `Avatar endpoint returned HTTP ${res.status}`,
  });
}
