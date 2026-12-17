/**
 * Shared read-only Ads / POS / Zalo protocol version resolvers, error classifiers,
 * GAQL builders, bounded date/epoch window chunkers, and naive-timestamp parsers.
 */

export const DEFAULT_GOOGLE_ADS_API_VERSION = 'v24';
export const DEFAULT_META_GRAPH_API_VERSION = 'v22.0';
export const PANCAKE_POS_AUTH_ERROR_CODE = 105;
export const PANCAKE_POS_MAX_WINDOW_SECONDS = 7 * 86_400;

const GOOGLE_ADS_API_VERSION_RE = /^v\d{2}$/;
const META_GRAPH_API_VERSION_RE = /^v\d{2}\.\d$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const EXPLICIT_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)$/;

export const GOOGLE_ADS_REPORTING_SELECT_FIELDS =
  'campaign.id, campaign.name, campaign.status, segments.date, customer.currency_code, customer.time_zone, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value';

export const META_INSIGHTS_FIELDS =
  'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,date_start,date_stop,account_currency,impressions,clicks,inline_link_clicks,outbound_clicks,spend,reach,frequency,cpc,cpm,ctr,actions,action_values,video_play_actions';

export const TIKTOK_REPORT_METRICS: readonly string[] = Object.freeze([
  'campaign_name',
  'currency',
  'impressions',
  'clicks',
  'spend',
  'reach',
  'frequency',
  'conversion',
  'cost_per_conversion',
  'total_complete_payment_value',
  'cpc',
  'cpm',
  'ctr',
  'video_play_actions',
  'video_watched_2s',
  'video_watched_6s',
  'video_views_p100',
  'likes',
  'comments',
  'shares',
]);

/** TikTok auth/reauth codes (excludes 40100 & 40133 which are retryable rate-limit codes). */
export const TIKTOK_AUTH_ERROR_CODES: ReadonlySet<number> = new Set([
  40001, 40102, 40104, 40105, 40107, 40110, 40111,
]);
export const TIKTOK_RATE_LIMIT_ERROR_CODES: ReadonlySet<number> = new Set([40100, 40133]);

export const META_AUTH_ERROR_CODES: ReadonlySet<number> = new Set([10, 102, 190, 200, 294]);
export const META_RATE_LIMIT_ERROR_CODES: ReadonlySet<number> = new Set([
  4, 17, 32, 613, 80000, 80001, 80002, 80004,
]);

export const ZALO_AUTH_ERROR_CODES: ReadonlySet<number> = new Set([
  -14014, -14019, -14020, -201, -204, -213, -216, -217, -221, -222, -223, -224, -226, 401, 403,
]);
export const ZALO_RATE_LIMIT_ERROR_CODES: ReadonlySet<number> = new Set([-209, -230, -231, -320]);

export function resolveGoogleAdsApiVersion(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.GOOGLE_ADS_API_VERSION ?? '').trim();
  if (!raw) return DEFAULT_GOOGLE_ADS_API_VERSION;
  if (!GOOGLE_ADS_API_VERSION_RE.test(raw)) {
    throw new Error('INPUT_INVALID:GOOGLE_ADS_API_VERSION must match /^v\\d{2}$/');
  }
  return raw;
}

export function resolveMetaGraphApiVersion(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.META_GRAPH_API_VERSION ?? '').trim();
  if (!raw) return DEFAULT_META_GRAPH_API_VERSION;
  if (!META_GRAPH_API_VERSION_RE.test(raw)) {
    throw new Error('INPUT_INVALID:META_GRAPH_API_VERSION must match /^v\\d{2}\\.\\d$/');
  }
  return raw;
}

export function isTikTokAuthErrorCode(code: unknown): boolean {
  return typeof code === 'number' && TIKTOK_AUTH_ERROR_CODES.has(code);
}

export function isTikTokRateLimitErrorCode(code: unknown): boolean {
  return typeof code === 'number' && TIKTOK_RATE_LIMIT_ERROR_CODES.has(code);
}

export function isMetaAuthErrorCode(code: unknown): boolean {
  return typeof code === 'number' && META_AUTH_ERROR_CODES.has(code);
}

export function isMetaRateLimitErrorCode(code: unknown): boolean {
  return typeof code === 'number' && META_RATE_LIMIT_ERROR_CODES.has(code);
}

export function isZaloAuthErrorCode(code: unknown): boolean {
  return typeof code === 'number' && ZALO_AUTH_ERROR_CODES.has(code);
}

export function isZaloRateLimitErrorCode(code: unknown): boolean {
  return typeof code === 'number' && ZALO_RATE_LIMIT_ERROR_CODES.has(code);
}

function isValidIsoDay(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !ISO_DAY_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/**
 * Builds a Google Ads GAQL campaign reporting query with finite BETWEEN date filtering
 * (when `reportingSinceDate` is supplied), `metrics.conversions_value`, and
 * `PARAMETERS omit_unselected_resource_names=true`.
 */
export function buildGoogleAdsReportingGaql(input: {
  readonly limit: number;
  readonly reportingSinceDate?: string | null;
  readonly reportingUntilDate?: string | null;
  readonly asOf?: Date;
}): string {
  const safeLimit = Math.max(1, Math.trunc(input.limit));
  let whereClause = '';
  if (isValidIsoDay(input.reportingSinceDate)) {
    const fallbackUntil = (input.asOf ?? new Date()).toISOString().slice(0, 10);
    const candidateUntil = isValidIsoDay(input.reportingUntilDate) ? input.reportingUntilDate : fallbackUntil;
    const effectiveUntil = candidateUntil >= input.reportingSinceDate ? candidateUntil : input.reportingSinceDate;
    whereClause = ` WHERE segments.date BETWEEN '${input.reportingSinceDate}' AND '${effectiveUntil}'`;
  }
  return `SELECT ${GOOGLE_ADS_REPORTING_SELECT_FIELDS} FROM campaign${whereClause} LIMIT ${safeLimit} PARAMETERS omit_unselected_resource_names=true`;
}

export interface IsoDateChunk {
  readonly startDate: string;
  readonly endDate: string;
}

/**
 * Splits an inclusive ISO-day window into bounded chunks of at most `maxDaysPerChunk` days
 * (default 30 days for TikTok `stat_time_day`), capped at `maxChunks` chunks (default 12 / <=365 days).
 */
export function splitIsoDateRangeIntoChunks(
  startDate: string,
  endDate: string,
  maxDaysPerChunk = 30,
  maxChunks = 12,
): readonly IsoDateChunk[] {
  const dayMs = 86_400_000;
  const endMs = Date.parse(`${endDate}T00:00:00.000Z`);
  const rawStartMs = Date.parse(`${startDate}T00:00:00.000Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(rawStartMs) || rawStartMs > endMs) {
    return [{ startDate: endDate, endDate }];
  }
  const safeMaxDays = Math.max(1, Math.trunc(maxDaysPerChunk));
  const safeMaxChunks = Math.max(1, Math.trunc(maxChunks));
  const maxSpanDays = Math.min(365, safeMaxDays * safeMaxChunks);
  const minAllowedStartMs = endMs - (maxSpanDays - 1) * dayMs;
  let cursorMs = Math.max(rawStartMs, minAllowedStartMs);
  const chunks: IsoDateChunk[] = [];
  while (cursorMs <= endMs && chunks.length < safeMaxChunks) {
    const chunkEndMs = Math.min(endMs, cursorMs + (safeMaxDays - 1) * dayMs);
    chunks.push({
      startDate: new Date(cursorMs).toISOString().slice(0, 10),
      endDate: new Date(chunkEndMs).toISOString().slice(0, 10),
    });
    cursorMs = chunkEndMs + dayMs;
  }
  return chunks;
}

export interface UnixSecondChunk {
  readonly startSec: number;
  readonly endSec: number;
}

/**
 * Splits a Unix-epoch-second range into bounded chunks of at most `maxWindowSec` seconds
 * (default 7 days for Pancake POS `/orders`), capped at `maxChunks` chunks.
 */
export function splitUnixSecondWindow(
  startSec: number,
  endSec: number,
  maxWindowSec = PANCAKE_POS_MAX_WINDOW_SECONDS,
  maxChunks = 12,
): readonly UnixSecondChunk[] {
  const safeEnd = Math.floor(endSec);
  const safeStart = Math.min(safeEnd, Math.floor(startSec));
  const windowSec = Math.max(1, Math.trunc(maxWindowSec));
  const cap = Math.max(1, Math.trunc(maxChunks));
  const clampedStart = Math.max(safeStart, safeEnd - windowSec * cap);
  if (clampedStart >= safeEnd) return [{ startSec: safeEnd, endSec: safeEnd }];
  const chunks: UnixSecondChunk[] = [];
  let cursor = clampedStart;
  while (cursor < safeEnd && chunks.length < cap) {
    const nextEnd = Math.min(safeEnd, cursor + windowSec);
    chunks.push({ startSec: cursor, endSec: nextEnd });
    cursor = nextEnd;
  }
  return chunks;
}

/**
 * Parses Pancake POS timestamps into epoch milliseconds.
 * Naive datetime strings lacking an explicit timezone offset (`Z` or `±HH:MM`) are
 * interpreted explicitly in `Asia/Ho_Chi_Minh` (`+07:00`).
 */
export function parsePancakePosTimestampMs(rawTs: unknown): number | null {
  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
    return rawTs > 1e12 ? rawTs : rawTs * 1000;
  }
  if (typeof rawTs !== 'string') return null;
  const trimmed = rawTs.trim();
  if (!trimmed) return null;
  if (/^\d{10,13}$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) && numeric > 0 ? (numeric > 1e12 ? numeric : numeric * 1000) : null;
  }
  if (EXPLICIT_TZ_RE.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  const naive = NAIVE_DATETIME_RE.exec(trimmed);
  if (naive) {
    const ms = Date.parse(`${naive[1]}T${naive[2]}+07:00`);
    return Number.isFinite(ms) ? ms : null;
  }
  if (ISO_DAY_RE.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T00:00:00+07:00`);
    return Number.isFinite(ms) ? ms : null;
  }
  const fallback = Date.parse(trimmed);
  return Number.isFinite(fallback) ? fallback : null;
}
