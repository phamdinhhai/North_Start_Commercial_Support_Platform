import {
  extractSafeId, isJwtToken, isRecord, PancakeTokenConnectorError, sanitizeText,
  type PancakeHttpFetcher, type PancakeHttpResponse,
} from './pancake-token-normalize';

export type PancakeEndpointStrategy = 'account-jwt' | 'page-token-v2' | 'page-token-v1';

export interface PancakeConversationsDateQuery {
  readonly sinceSec?: number;
  readonly untilSec?: number;
}

export interface FetchPancakePageCustomersResult {
  readonly customers: readonly Record<string, unknown>[];
  readonly pagesProcessed: number;
  readonly truncated: boolean;
  readonly errorCode: string | null;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RATE_LIMIT_RETRIES = 2;

const rateLimitBackoffMs = (url: string, attempt: number): number =>
  (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost') ? 10 : 450) * (attempt + 1);
const sleepMs = async (ms: number): Promise<void> => {
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
};

export function parseCurrentCountCursor(cursor: string | null | undefined): number {
  if (typeof cursor !== 'string') return 0;
  const trimmed = cursor.trim();
  if (!trimmed.startsWith('current_count:')) return 0;
  const parsed = Number.parseInt(trimmed.slice('current_count:'.length), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export async function executeBoundedGet(fetcher: PancakeHttpFetcher, url: string, token: string): Promise<unknown> {
  let response: PancakeHttpResponse | null = null;
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      response = await fetcher(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal });
    } catch {
      if (attempt < MAX_RATE_LIMIT_RETRIES) {
        await sleepMs(rateLimitBackoffMs(url, attempt));
        continue;
      }
      throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake endpoint');
    } finally {
      clearTimeout(timer);
    }
    if ((response.status === 429 || response.status === 503) && attempt < MAX_RATE_LIMIT_RETRIES) {
      await sleepMs(rateLimitBackoffMs(url, attempt));
      continue;
    }
    break;
  }
  if (!response) throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake endpoint');
  if (response.status === 429) throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 429, 'Pancake rate limit exceeded (HTTP 429); retry shortly');
  if (response.status === 401 || response.status === 403) throw new PancakeTokenConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Pancake rejected the provided token');
  if (!response.ok) throw new PancakeTokenConnectorError('PROVIDER_UNAVAILABLE', 502, `Pancake endpoint returned HTTP ${response.status}`);
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Pancake endpoint'); }
  const serialized = JSON.stringify(payload);
  if (serialized.includes(token) || serialized.includes(encodeURIComponent(token))) {
    throw new PancakeTokenConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
  }
  return payload;
}

/**
 * Fetches Pancake Page Customers directory via official
 * `GET /api/public_api/v1/pages/{page_id}/page_customers` (openapi.yaml L1815).
 * Surfaces truncation and provider error codes rather than silently swallowing failures.
 */
export async function fetchPancakePageCustomersDetailed(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  options: { readonly sinceDate?: string; readonly untilDate?: string; readonly maxPages?: number; readonly pageSize?: number; readonly startPage?: number } = {},
): Promise<FetchPancakePageCustomersResult> {
  const dateQuery = dateRangeToUnixBounds(options.sinceDate, options.untilDate);
  const nowSec = Math.floor(Date.now() / 1000);
  const untilSec = dateQuery.untilSec ?? nowSec;
  const sinceSec = dateQuery.sinceSec ?? Math.max(1, untilSec - 90 * 86_400);
  const pageSize = Math.max(1, Math.min(100, Math.trunc(options.pageSize ?? 100)));
  const maxPages = Math.max(1, Math.min(30, Math.trunc(options.maxPages ?? 10)));
  const startPage = Math.max(1, Math.trunc(options.startPage ?? 1));
  const strategy: PancakeEndpointStrategy = isJwtToken(token) ? 'account-jwt' : 'page-token-v1';
  const path = strategy === 'account-jwt'
    ? `/api/v1/pages/${encodeURIComponent(pageId)}/page_customers`
    : `/api/public_api/v1/pages/${encodeURIComponent(pageId)}/page_customers`;
  const collected: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let pagesProcessed = 0;
  let truncated = false;
  let errorCode: string | null = null;

  for (let offsetIdx = 0; offsetIdx < maxPages; offsetIdx += 1) {
    const pageNumber = startPage + offsetIdx;
    try {
      const url = new URL(path, baseUrl);
      url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', token);
      url.searchParams.set('since', String(sinceSec));
      url.searchParams.set('until', String(untilSec));
      url.searchParams.set('page_number', String(pageNumber));
      url.searchParams.set('page_size', String(pageSize));
      const payload = await executeBoundedGet(fetcher, url.toString(), token);
      pagesProcessed += 1;
      if (!isRecord(payload) || payload.success === false) {
        errorCode = 'PROVIDER_REJECTED_PAGE_CUSTOMERS';
        truncated = true;
        break;
      }
      const items = Array.isArray(payload.customers) ? payload.customers : Array.isArray(payload.data) ? payload.data : null;
      if (!items || items.length === 0) break;
      let added = 0;
      for (const raw of items) {
        if (!isRecord(raw)) continue;
        const key = extractSafeId(raw.id ?? raw.page_customer_id ?? raw.fb_id ?? raw.psid ?? raw.customer_id);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        collected.push(raw);
        added += 1;
      }
      if (added === 0) {
        if (items.length >= pageSize) truncated = true;
        break;
      }
      if (items.length < pageSize) break;
      if (offsetIdx + 1 >= maxPages) truncated = true;
    } catch (err) {
      errorCode = err instanceof PancakeTokenConnectorError ? err.code : 'PAGE_CUSTOMERS_FETCH_FAILED';
      truncated = true;
      break;
    }
  }
  return Object.freeze({ customers: collected, pagesProcessed, truncated, errorCode });
}

export async function fetchPancakePageCustomers(
  fetcher: PancakeHttpFetcher,
  baseUrl: string,
  pageId: string,
  token: string,
  options: { readonly sinceDate?: string; readonly untilDate?: string; readonly maxPages?: number; readonly pageSize?: number } = {},
): Promise<readonly Record<string, unknown>[]> {
  return (await fetchPancakePageCustomersDetailed(fetcher, baseUrl, pageId, token, options)).customers;
}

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
