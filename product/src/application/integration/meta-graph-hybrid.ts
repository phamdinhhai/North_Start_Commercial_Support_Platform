import {
  isMetaAuthErrorCode, isMetaRateLimitErrorCode, META_INSIGHTS_FIELDS, splitIsoDateRangeIntoChunks,
} from './ads-protocol-helpers';
import { subtractIsoDays } from './connector-checkpoint-window';
import {
  isRecord, parseMaybeJson, UniversalMcpError,
  type DiscoveredMcpResource, type UniversalHttpFetcher,
} from './universal-remote-mcp-helpers';

export const META_GRAPH_HYBRID_VERSION = 'v27.0';
export const META_GRAPH_HYBRID_BASE_URL = 'https://graph.facebook.com';
export const META_AD_ACCOUNT_CAPABILITIES: readonly string[] = Object.freeze(['account_metadata', 'campaigns', 'daily_insights']);
export const META_GRAPH_CORE_INSIGHTS_FIELDS = 'campaign_id,campaign_name,date_start,date_stop,account_currency,impressions,clicks,spend,reach';

const MAX_DISCOVERY_PAGES = 10;
const MAX_INSIGHT_PAGES_PER_CHUNK = 10;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_RATE_LIMIT_RETRIES = 2;

const ACCOUNT_STATUS_LABELS: Readonly<Record<number, string>> = Object.freeze({
  1: 'ACTIVE', 2: 'DISABLED', 3: 'UNSETTLED', 7: 'PENDING_RISK_REVIEW', 8: 'PENDING_SETTLEMENT',
  9: 'IN_GRACE_PERIOD', 100: 'PENDING_CLOSURE', 101: 'CLOSED', 201: 'ANY_ACTIVE', 202: 'ANY_CLOSED',
});

export interface MetaGraphNormalizedAccount extends DiscoveredMcpResource {
  readonly resourceType: 'meta_ad_account';
  readonly parentOrgName: string | null;
  readonly currency: string | null;
  readonly timezone: string | null;
  readonly status: string;
  readonly isQueryable: boolean;
  readonly unavailableReason: string | null;
  readonly capabilities: readonly string[];
}

export interface MetaGraphHybridOptions {
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
  readonly retryDelayMs?: number;
}

export interface MetaGraphInsightsFallbackResult {
  readonly rows: readonly Record<string, unknown>[];
  readonly pages: number;
  readonly queryShape: 'meta_ads.graph_v27.insights.daily';
  readonly truncated: boolean;
  readonly syncStatus: 'COMPLETE' | 'PARTIAL';
}

const cleanText = (raw: unknown, maxLen = 128): string | null =>
  typeof raw === 'string' ? (raw.replace(/[\x00-\x1f\x7f]/gu, '').trim().slice(0, maxLen) || null) : null;

export function normalizeMetaGraphActId(raw: unknown): string | null {
  const str = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!str) return null;
  const digits = str.startsWith('act_') ? str.slice(4) : str;
  return /^\d{1,32}$/.test(digits) ? `act_${digits}` : null;
}

export function mapMetaAccountStatus(raw: unknown): string {
  if (typeof raw === 'number' && Object.prototype.hasOwnProperty.call(ACCOUNT_STATUS_LABELS, raw)) return ACCOUNT_STATUS_LABELS[raw];
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw);
    if (Number.isInteger(n) && Object.prototype.hasOwnProperty.call(ACCOUNT_STATUS_LABELS, n)) return ACCOUNT_STATUS_LABELS[n];
    return cleanText(raw, 64)?.toUpperCase() ?? 'UNKNOWN';
  }
  return 'UNKNOWN';
}

function parseMetricNumeric(raw: unknown): number | null {
  if (Array.isArray(raw)) {
    let total = 0;
    let found = false;
    for (const item of raw) {
      const n = parseMetricNumeric(item);
      if (n !== null) { total += n; found = true; }
    }
    return found ? total : null;
  }
  const val = isRecord(raw) && 'value' in raw ? raw.value : raw;
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN;
  return Number.isFinite(num) && num >= 0 ? num : null;
}

async function executeMetaGraphGet(
  url: string, accessToken: string, fetchFn: UniversalHttpFetcher, timeoutMs: number, retryDelayMs: number,
): Promise<{ readonly status: number; readonly ok: boolean; readonly payload: unknown }> {
  let lastStatus = 502;
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
        redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Meta Graph API v27.0');
    }
    lastStatus = res.status;
    const rawBody = await res.json().catch(() => null);
    const errCode = isRecord(rawBody) && isRecord(rawBody.error) ? rawBody.error.code : undefined;
    if (res.status === 429 || isMetaRateLimitErrorCode(errCode)) {
      if (attempt < MAX_RATE_LIMIT_RETRIES) {
        if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
        continue;
      }
      throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 429, 'Meta Graph API rate limit exceeded');
    }
    if (res.status === 401 || res.status === 403 || isMetaAuthErrorCode(errCode)) {
      throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, 'Meta Graph API rejected the provided token');
    }
    if (rawBody !== null && JSON.stringify(rawBody).includes(accessToken)) {
      throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph API response failed secret-echo check');
    }
    return { status: res.status, ok: res.ok, payload: rawBody };
  }
  throw new UniversalMcpError('PROVIDER_UNAVAILABLE', lastStatus === 429 ? 429 : 502, 'Meta Graph API request failed');
}

function nextCursorFromPaging(parsed: Record<string, unknown>, seen: Set<string>, pageLen: number): string | null {
  const paging = isRecord(parsed.paging) ? parsed.paging : null;
  const cursors = paging && isRecord(paging.cursors) ? paging.cursors : null;
  const nextAfter = typeof cursors?.after === 'string' ? cursors.after.trim() : '';
  const hasNext = typeof paging?.next === 'string' && paging.next.trim().length > 0;
  if (!hasNext || !nextAfter || seen.has(nextAfter) || pageLen === 0) return null;
  seen.add(nextAfter);
  return nextAfter;
}

/** Paginated Meta Graph API v27.0 `/me/adaccounts` discovery (up to 10 pages, limit=100). */
export async function discoverMetaGraphAdAccounts(
  accessToken: string,
  fetchFn: UniversalHttpFetcher = (url, init) => fetch(url, init),
  options: MetaGraphHybridOptions = {},
): Promise<readonly MetaGraphNormalizedAccount[]> {
  const baseUrl = (options.baseUrl?.trim() || META_GRAPH_HYBRID_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? 250;
  const accounts = new Map<string, MetaGraphNormalizedAccount>();
  const seenCursors = new Set<string>();
  let afterCursor: string | null = null;

  for (let page = 0; page < MAX_DISCOVERY_PAGES; page += 1) {
    const url = new URL(`/${META_GRAPH_HYBRID_VERSION}/me/adaccounts`, baseUrl);
    url.searchParams.set('fields', 'id,account_id,name,currency,timezone_name,account_status,business{id,name}');
    url.searchParams.set('limit', '100');
    if (afterCursor) url.searchParams.set('after', afterCursor);

    const { ok, status, payload } = await executeMetaGraphGet(url.toString(), accessToken, fetchFn, timeoutMs, retryDelayMs);
    if (!ok) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, `Meta Graph API /me/adaccounts returned HTTP ${status}`);
    const parsed = parseMaybeJson(payload);
    if (!isRecord(parsed) || !Array.isArray(parsed.data)) {
      throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph API /me/adaccounts missing data array');
    }
    for (const row of parsed.data) {
      if (!isRecord(row)) continue;
      const resourceId = normalizeMetaGraphActId(row.id ?? row.account_id);
      if (!resourceId) continue;
      const displayName = cleanText(row.name, 128) ?? resourceId;
      const currency = cleanText(row.currency, 16);
      const timezone = cleanText(row.timezone_name ?? row.timezone, 64);
      const business = isRecord(row.business) ? row.business : null;
      const parentOrgName = cleanText(business?.name ?? row.business_name, 128);
      const statusLabel = mapMetaAccountStatus(row.account_status);
      const isClosed = statusLabel === 'CLOSED' || statusLabel === 'ANY_CLOSED';
      const unavailableReason = isClosed ? `Meta Ad Account status is ${statusLabel}` : null;
      accounts.set(resourceId, Object.freeze({
        resourceId, resourceName: displayName, displayName, resourceType: 'meta_ad_account' as const,
        parentOrgName, currency, timezone, status: statusLabel, isQueryable: !isClosed, unavailableReason,
        capabilities: META_AD_ACCOUNT_CAPABILITIES,
        metadata: Object.freeze({
          currency, timezoneName: timezone, timezone, businessName: parentOrgName, parentOrgName,
          status: statusLabel, isQueryable: !isClosed, ...(unavailableReason ? { unavailableReason } : {}),
          graphApiFallbackAvailable: true,
        }),
      }));
    }
    afterCursor = nextCursorFromPaging(parsed, seenCursors, parsed.data.length);
    if (!afterCursor) break;
  }
  return Object.freeze([...accounts.values()]);
}

/** Meta Graph API v27.0 `/act_{id}/insights` fallback (30-day chunks, core-field fallback, HTTP 429 retry). */
export async function fetchMetaGraphInsightsFallback(
  accessToken: string,
  adAccountId: string,
  syncWindowDays = 30,
  fetchFn: UniversalHttpFetcher = (url, init) => fetch(url, init),
  options: MetaGraphHybridOptions & {
    readonly accountCurrency?: string | null;
    readonly accountTimezone?: string | null;
    readonly sinceDate?: string;
    readonly untilDate?: string;
    readonly level?: 'campaign' | 'adset' | 'ad';
  } = {},
): Promise<MetaGraphInsightsFallbackResult> {
  const actId = normalizeMetaGraphActId(adAccountId);
  if (!actId) throw new UniversalMcpError('INPUT_INVALID', 400, 'Invalid Meta adAccountId');
  const baseUrl = (options.baseUrl?.trim() || META_GRAPH_HYBRID_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? 250;
  const nowDate = (options.now ?? (() => new Date()))();
  const clampedDays = Math.min(365, Math.max(1, Math.trunc(syncWindowDays || 30)));
  const isoDayRe = /^\d{4}-\d{2}-\d{2}$/u;
  const defaultEnd = subtractIsoDays(nowDate.toISOString().slice(0, 10), 1);
  const endDate = options.untilDate && isoDayRe.test(options.untilDate) ? options.untilDate : defaultEnd;
  const rawStart = options.sinceDate && isoDayRe.test(options.sinceDate)
    ? options.sinceDate
    : subtractIsoDays(endDate, clampedDays - 1);
  const startDate = rawStart <= endDate ? rawStart : endDate;
  const chunks = splitIsoDateRangeIntoChunks(startDate, endDate, 30, 13);
  const graphLevel = options.level ?? 'campaign';

  const rows: Record<string, unknown>[] = [];
  let pages = 0;
  let truncated = chunks.length > 0 && chunks[0].startDate > startDate;

  for (const chunk of chunks) {
    let fields = META_INSIGHTS_FIELDS;
    let usedCoreFallback = false;
    let afterCursor: string | null = null;
    const seenCursors = new Set<string>();

    for (let page = 0; page < MAX_INSIGHT_PAGES_PER_CHUNK; page += 1) {
      const url = new URL(`/${META_GRAPH_HYBRID_VERSION}/${encodeURIComponent(actId)}/insights`, baseUrl);
      url.searchParams.set('level', graphLevel);
      url.searchParams.set('time_increment', '1');
      url.searchParams.set('fields', fields);
      url.searchParams.set('time_range', JSON.stringify({ since: chunk.startDate, until: chunk.endDate }));
      url.searchParams.set('limit', '500');
      if (afterCursor) url.searchParams.set('after', afterCursor);

      const res = await executeMetaGraphGet(url.toString(), accessToken, fetchFn, timeoutMs, retryDelayMs);
      if (!res.ok) {
        if (res.status === 400 && !usedCoreFallback) {
          fields = META_GRAPH_CORE_INSIGHTS_FIELDS;
          usedCoreFallback = true;
          page -= 1;
          continue;
        }
        throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, `Meta Graph API insights returned HTTP ${res.status}`);
      }
      pages += 1;
      const parsed = parseMaybeJson(res.payload);
      if (!isRecord(parsed) || !Array.isArray(parsed.data)) {
        throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph API insights missing data array');
      }
      for (const rawRow of parsed.data) {
        if (!isRecord(rawRow)) continue;
        const spend = parseMetricNumeric(rawRow.spend ?? rawRow.amount_spent);
        const impressions = parseMetricNumeric(rawRow.impressions);
        const clicks = parseMetricNumeric(rawRow.clicks);
        const reach = parseMetricNumeric(rawRow.reach);
        const inlineLinkClicks = parseMetricNumeric(rawRow.inline_link_clicks);
        const outboundClicks = parseMetricNumeric(rawRow.outbound_clicks);
        const frequency = parseMetricNumeric(rawRow.frequency);
        const cpc = parseMetricNumeric(rawRow.cpc);
        const cpm = parseMetricNumeric(rawRow.cpm);
        const ctr = parseMetricNumeric(rawRow.ctr);
        const metrics: Record<string, number | null> = {
          spend,
          impressions,
          clicks,
          reach,
          ...(inlineLinkClicks !== null ? { inline_link_clicks: inlineLinkClicks } : {}),
          ...(outboundClicks !== null ? { outbound_clicks: outboundClicks } : {}),
          ...(frequency !== null ? { frequency } : {}),
          ...(cpc !== null ? { cpc } : {}),
          ...(cpm !== null ? { cpm } : {}),
          ...(ctr !== null ? { ctr } : {}),
        };
        const entityLevelTag = graphLevel === 'adset' ? 'ad_set' : graphLevel === 'ad' ? 'ad' : 'campaign';
        const campaignIdStr = String(rawRow.campaign_id ?? (graphLevel === 'campaign' ? rawRow.id : '') ?? '');
        const adsetIdStr = typeof rawRow.adset_id === 'string' || typeof rawRow.adset_id === 'number'
          ? String(rawRow.adset_id)
          : (graphLevel === 'adset' && rawRow.id ? String(rawRow.id) : '');
        const adIdStr = typeof rawRow.ad_id === 'string' || typeof rawRow.ad_id === 'number'
          ? String(rawRow.ad_id)
          : (graphLevel === 'ad' && rawRow.id ? String(rawRow.id) : '');
        const parentEntityId = graphLevel === 'ad'
          ? (adsetIdStr || campaignIdStr || null)
          : graphLevel === 'adset'
            ? (campaignIdStr || null)
            : null;
        rows.push({
          ...rawRow,
          entityLevel: entityLevelTag,
          ...(parentEntityId ? { parentEntityId } : {}),
          campaign_id: campaignIdStr,
          campaign_name: typeof rawRow.campaign_name === 'string' ? rawRow.campaign_name : (graphLevel === 'campaign' && typeof rawRow.name === 'string' ? rawRow.name : null),
          ...(adsetIdStr ? { adset_id: adsetIdStr } : {}),
          ...(typeof rawRow.adset_name === 'string' ? { adset_name: rawRow.adset_name } : {}),
          ...(adIdStr ? { ad_id: adIdStr } : {}),
          ...(typeof rawRow.ad_name === 'string' ? { ad_name: rawRow.ad_name } : {}),
          date_start: typeof rawRow.date_start === 'string' ? rawRow.date_start : chunk.startDate,
          date_stop: typeof rawRow.date_stop === 'string' ? rawRow.date_stop : chunk.endDate,
          account_currency: typeof rawRow.account_currency === 'string' ? rawRow.account_currency : (options.accountCurrency ?? null),
          account_timezone: options.accountTimezone ?? null,
          spend,
          impressions,
          clicks,
          reach,
          ...(inlineLinkClicks !== null ? { inline_link_clicks: inlineLinkClicks } : {}),
          ...(outboundClicks !== null ? { outbound_clicks: outboundClicks } : {}),
          ...(frequency !== null ? { frequency } : {}),
          ...(cpc !== null ? { cpc } : {}),
          ...(cpm !== null ? { cpm } : {}),
          ...(ctr !== null ? { ctr } : {}),
          metrics,
        });
      }
      afterCursor = nextCursorFromPaging(parsed, seenCursors, parsed.data.length);
      if (!afterCursor) break;
      if (page === MAX_INSIGHT_PAGES_PER_CHUNK - 1) {
        truncated = true;
      }
    }
  }
  return Object.freeze({
    rows: Object.freeze(rows),
    pages,
    queryShape: 'meta_ads.graph_v27.insights.daily' as const,
    truncated,
    syncStatus: truncated ? 'PARTIAL' : 'COMPLETE',
  });
}
