import { sanitizeText } from './pancake-token-normalize';

export type PancakeEndpointStrategy = 'account-jwt' | 'page-token-v2' | 'page-token-v1';

export interface PancakeConversationsDateQuery {
  readonly sinceSec?: number;
  readonly untilSec?: number;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;

const PANCAKE_PAGE_ID_PREFIX_MAP: readonly (readonly [string, string])[] = [
  ['igo_', 'instagram'],
  ['th_', 'threads'],
  ['waba_', 'whatsapp_official'],
  ['wa_', 'whatsapp'],
  ['zl_', 'zalo_oa'],
  ['pzl_', 'personal_zalo'],
  ['tlb_', 'telegram'],
  ['tl_', 'telegram'],
  ['ln_', 'line'],
  ['yt_', 'youtube'],
  ['web_', 'pke_chat_plugin'],
  ['ttm_', 'tiktok_business_messaging'],
  ['tts_', 'tiktok_business_messaging'],
  ['tt_', 'tiktok_business_messaging'],
];

/**
 * Infers Pancake page platform from explicit `item.platform` or the official
 * Pancake `Page.id` prefix table (`openapi.yaml:3406-3430`).
 */
export function inferPancakePagePlatform(pageId: string, rawPlatform?: unknown): string | null {
  if (typeof rawPlatform === 'string') {
    const cleaned = sanitizeText(rawPlatform, 64);
    if (cleaned) return cleaned;
  }
  const trimmed = pageId.trim();
  const lower = trimmed.toLowerCase();
  for (const [prefix, platform] of PANCAKE_PAGE_ID_PREFIX_MAP) {
    if (lower.startsWith(prefix)) return platform;
  }
  if (/^\d+$/.test(trimmed)) return 'facebook';
  return null;
}

export function dateRangeToUnixBounds(sinceDate?: string, untilDate?: string): PancakeConversationsDateQuery {
  let sinceSec: number | undefined;
  let untilSec: number | undefined;
  if (typeof sinceDate === 'string' && ISO_DAY_RE.test(sinceDate.trim())) {
    const ms = Date.parse(`${sinceDate.trim()}T00:00:00.000Z`);
    if (Number.isFinite(ms)) sinceSec = Math.floor(ms / 1000);
  }
  if (typeof untilDate === 'string' && ISO_DAY_RE.test(untilDate.trim())) {
    const ms = Date.parse(`${untilDate.trim()}T23:59:59.000Z`);
    if (Number.isFinite(ms)) untilSec = Math.floor(ms / 1000);
  }
  return {
    ...(sinceSec !== undefined ? { sinceSec } : {}),
    ...(untilSec !== undefined ? { untilSec } : {}),
  };
}

export function buildConversationsUrl(
  baseUrl: string,
  pageId: string,
  token: string,
  offset: number,
  strategy: PancakeEndpointStrategy,
  lastConversationId?: string,
  query?: PancakeConversationsDateQuery,
): string {
  const path = strategy === 'account-jwt'
    ? `/api/v1/pages/${encodeURIComponent(pageId)}/conversations`
    : strategy === 'page-token-v2'
      ? `/api/public_api/v2/pages/${encodeURIComponent(pageId)}/conversations`
      : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/conversations`;
  const url = new URL(path, baseUrl);
  url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
  if (strategy === 'page-token-v2') {
    if (lastConversationId) url.searchParams.set('last_conversation_id', lastConversationId);
  } else {
    url.searchParams.set('current_count', String(offset));
  }
  if (query?.sinceSec !== undefined) url.searchParams.set('since', String(query.sinceSec));
  if (query?.untilSec !== undefined) url.searchParams.set('until', String(query.untilSec));
  return url.toString();
}
