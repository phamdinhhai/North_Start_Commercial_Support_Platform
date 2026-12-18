import { createHmac, timingSafeEqual } from 'node:crypto';

export const ADS_MAX_CURSOR_LENGTH = 16_384;
export const ADS_MAX_WEBHOOK_BYTES = 262_144;
export const ADS_DEFAULT_TIMEOUT_MS = 15_000;
export const ADS_MAX_COMPLETED_WINDOW_DAYS = 7;

const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_METRIC_RE = /^\d{1,18}(\.\d{1,6})?$/;
const INT64_RE = /^\d{1,19}$/;
const MAX_INT64 = 9_223_372_036_854_775_807n;
const NUMERIC_TZ_OFFSET_RE = /^(?:[+-]|(?:UTC|GMT)[+-])/i;
const SHA256_SIG_RE = /^sha256=([0-9a-fA-F]{64})$/;

/** Meta Graph v22.0–v25.0+ auth error codes (plus inclusive 200..299 permission range). */
export const META_GRAPH_AUTH_CODES: ReadonlySet<number> = new Set([10, 102, 190]);
/** Meta Graph v22.0–v25.0+ rate-limit error codes (including 80000..80004). */
export const META_GRAPH_RATE_LIMIT_CODES: ReadonlySet<number> = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004]);
/** TikTok Business API v1.3/v2.0 auth/permission error codes. */
export const TIKTOK_API_AUTH_CODES: ReadonlySet<number> = new Set([40001, 40102, 40104, 40105, 40107, 40110, 40111]);
/** TikTok Business API v1.3/v2.0 retryable rate-limit error codes. */
export const TIKTOK_API_RATE_LIMIT_CODES: ReadonlySet<number> = new Set([40100, 40133]);

export type AdsErrorCategory = 'auth' | 'rate_limit' | 'schema' | 'transient';
export interface ClassifiedProviderError {
  readonly provider: 'meta' | 'tiktok'; readonly category: AdsErrorCategory; readonly httpStatus: number;
  readonly retryable: boolean; readonly code: '42501' | 'RATE_LIMITED' | 'PROVIDER_SCHEMA_INVALID' | 'PROVIDER_TRANSIENT';
  readonly providerCode: number | null; readonly message: string;
}
export interface ScopedAccountInput { readonly id: string; readonly currency: string; readonly timezone: string; }
export interface ValidatedScopedAccount { readonly id: string; readonly currency: string; readonly timezone: string; }
export interface TikTokPageInfoInput {
  readonly page?: unknown; readonly page_size?: unknown; readonly total_page?: unknown; readonly total_number?: unknown;
  readonly truncated?: unknown; readonly is_truncated?: unknown; readonly has_truncated?: unknown;
}
export interface ValidatedTikTokPageInfo {
  readonly page: number; readonly pageSize: number; readonly totalPage: number | null; readonly totalNumber: number | null;
  readonly hasMore: boolean; readonly isTerminal: boolean; readonly truncated: boolean;
}

export class AdsReadTransportError extends Error {
  readonly code?: string; readonly category?: AdsErrorCategory; readonly status?: number;
  constructor(message: string, opts?: { readonly code?: string; readonly category?: AdsErrorCategory; readonly status?: number }) {
    super(message); this.name = 'AdsReadTransportError';
    this.code = opts?.code; this.category = opts?.category; this.status = opts?.status;
  }
}

export class AdsCursorLoopError extends Error {
  readonly code = 'CURSOR_LOOP_DETECTED' as const;
  constructor(message = 'Repeated provider continuation cursor detected; aborting fail-closed') {
    super(message); this.name = 'AdsCursorLoopError';
  }
}

/** Validates an IANA timezone via Intl.DateTimeFormat and explicitly rejects numeric +/- offsets. */
export function validateIanaTimezone(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('IANA timezone required');
  const trimmed = value.trim();
  if (!trimmed || NUMERIC_TZ_OFFSET_RE.test(trimmed)) {
    throw new TypeError('IANA timezone required (numeric +/- offsets are forbidden)');
  }
  try {
    const resolved = new Intl.DateTimeFormat('en', { timeZone: trimmed }).resolvedOptions().timeZone;
    if (!resolved || NUMERIC_TZ_OFFSET_RE.test(resolved)) throw new TypeError('IANA timezone required');
    return resolved;
  } catch {
    throw new TypeError('Invalid IANA timezone');
  }
}

/** Validates a single scoped ad account (ID, 3-char ISO currency, IANA timezone). */
export function validateScopedAccount(
  entry: ScopedAccountInput,
  normalizeId: (raw: string) => string = (raw) => {
    const id = String(raw ?? '').trim();
    if (!id) throw new TypeError('Account ID is required');
    return id;
  },
): ValidatedScopedAccount {
  if (!entry || typeof entry !== 'object') throw new TypeError('A scoped ad account entry is required');
  const id = normalizeId(entry.id);
  if (typeof entry.currency !== 'string' || !ISO_CURRENCY_RE.test(entry.currency)) {
    throw new TypeError('Account currency must be a 3-letter uppercase ISO-4217 code');
  }
  validateIanaTimezone(entry.timezone);
  return Object.freeze({ id, currency: entry.currency, timezone: entry.timezone.trim() });
}

/** Validates a tenant/workspace scoped set of unique authorized ad accounts. */
export function validateScopedAccounts(
  scope: { readonly workspaceId?: string; readonly tenantId?: string; readonly connectionId: string; readonly accounts: readonly ScopedAccountInput[] },
  normalizeId?: (raw: string) => string,
): ReadonlyMap<string, ValidatedScopedAccount> {
  const ownerId = scope?.workspaceId ?? scope?.tenantId;
  if (!ownerId || !scope?.connectionId || !Array.isArray(scope.accounts) || scope.accounts.length === 0) {
    throw new TypeError('A scoped ads connection with at least one account is required');
  }
  const map = new Map<string, ValidatedScopedAccount>();
  for (const entry of scope.accounts) {
    const validated = validateScopedAccount(entry, normalizeId);
    if (map.has(validated.id)) throw new TypeError(`Duplicate scoped account ID: ${validated.id}`);
    map.set(validated.id, validated);
  }
  return map;
}

/** Strict YYYY-MM-DD round-trip calendar validation (rejects 2026-02-30, etc.). */
export function assertCalendarDay(value: unknown): string {
  if (typeof value !== 'string' || !ISO_DAY_RE.test(value)) {
    throw new TypeError('Expected calendar day in YYYY-MM-DD format');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new TypeError(`Invalid calendar day: ${value}`);
  }
  return value;
}

/** Parses exact non-negative decimal metric (/^\d{1,18}(\.\d{1,6})?$/), preserving null/'UNKNOWN' as null. */
export function parseExactMetricDecimal(value: unknown): string | null {
  if (value === null || value === undefined || value === 'UNKNOWN') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new TypeError('Invalid provider decimal metric');
  } else if (typeof value !== 'string' && typeof value !== 'bigint') {
    throw new TypeError('Invalid provider decimal metric');
  }
  const raw = String(value);
  if (!DECIMAL_METRIC_RE.test(raw)) throw new TypeError('Invalid provider decimal metric');
  return raw;
}

/** Parses exact non-negative 64-bit integer count (0..9223372036854775807), preserving null/'UNKNOWN' as null. */
export function parseExactInt64(value: unknown): string | null {
  if (value === null || value === undefined || value === 'UNKNOWN') return null;
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) throw new TypeError('Invalid provider int64 count');
  if (typeof value === 'bigint') {
    if (value < 0n || value > MAX_INT64) throw new TypeError('Invalid provider int64 count');
    return value.toString();
  }
  if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError('Invalid provider int64 count');
  const raw = String(value);
  if (!INT64_RE.test(raw) || BigInt(raw) > MAX_INT64) throw new TypeError('Invalid provider int64 count');
  return raw;
}

/** Classifies Meta Graph v22.0–v25.0+ errors without leaking upstream payloads or secrets. */
export function classifyMetaGraphError(input: { readonly code?: unknown; readonly httpStatus?: number }): ClassifiedProviderError {
  const providerCode = typeof input.code === 'number' && Number.isSafeInteger(input.code) ? input.code : null;
  if (input.httpStatus === 429 || (providerCode !== null && META_GRAPH_RATE_LIMIT_CODES.has(providerCode))) {
    return Object.freeze({ provider: 'meta', category: 'rate_limit', httpStatus: 429, retryable: true, code: 'RATE_LIMITED', providerCode, message: 'Meta Graph API rate limit exceeded' });
  }
  if (input.httpStatus === 401 || input.httpStatus === 403 || (providerCode !== null && (META_GRAPH_AUTH_CODES.has(providerCode) || (providerCode >= 200 && providerCode <= 299)))) {
    return Object.freeze({ provider: 'meta', category: 'auth', httpStatus: 422, retryable: false, code: '42501', providerCode, message: 'Meta Graph API authentication or permission error' });
  }
  return Object.freeze({ provider: 'meta', category: 'transient', httpStatus: 502, retryable: true, code: 'PROVIDER_TRANSIENT', providerCode, message: 'Meta Graph API read failed' });
}

/** Timing-safe X-Hub-Signature-256 HMAC verification for Meta webhooks. */
export function verifyMetaWebhookSignature256(
  rawBody: Buffer | string, signatureHeader: string | undefined | null, appSecret: string, maxBytes = ADS_MAX_WEBHOOK_BYTES,
): Buffer {
  if (typeof appSecret !== 'string' || !appSecret.trim()) throw new TypeError('Meta webhook appSecret is required');
  const buffer = Buffer.isBuffer(rawBody) ? rawBody : typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : null;
  if (!buffer || buffer.length === 0 || buffer.length > maxBytes) throw new TypeError('Meta webhook payload size is invalid');
  if (typeof signatureHeader !== 'string') throw new AdsReadTransportError('Missing Meta webhook signature', { code: '42501', category: 'auth', status: 401 });
  const match = SHA256_SIG_RE.exec(signatureHeader.trim());
  if (!match) throw new AdsReadTransportError('Malformed Meta webhook signature', { code: '42501', category: 'auth', status: 401 });
  const expected = Buffer.from(createHmac('sha256', appSecret).update(buffer).digest('hex'), 'hex');
  const provided = Buffer.from(match[1].toLowerCase(), 'hex');
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    throw new AdsReadTransportError('Invalid Meta webhook signature', { code: '42501', category: 'auth', status: 401 });
  }
  return buffer;
}

/** Classifies TikTok Business API v1.3/v2.0 errors into auth, rate_limit, or transient categories. */
export function classifyTikTokError(input: { readonly code?: unknown; readonly httpStatus?: number }): ClassifiedProviderError {
  const providerCode = typeof input.code === 'number' && Number.isSafeInteger(input.code) ? input.code : null;
  if (input.httpStatus === 429 || (providerCode !== null && TIKTOK_API_RATE_LIMIT_CODES.has(providerCode))) {
    return Object.freeze({ provider: 'tiktok', category: 'rate_limit', httpStatus: 429, retryable: true, code: 'RATE_LIMITED', providerCode, message: 'TikTok API rate limit exceeded' });
  }
  if (input.httpStatus === 401 || input.httpStatus === 403 || (providerCode !== null && TIKTOK_API_AUTH_CODES.has(providerCode))) {
    return Object.freeze({ provider: 'tiktok', category: 'auth', httpStatus: 422, retryable: false, code: '42501', providerCode, message: 'TikTok API authentication or permission error' });
  }
  return Object.freeze({ provider: 'tiktok', category: 'transient', httpStatus: 502, retryable: true, code: 'PROVIDER_TRANSIENT', providerCode, message: 'TikTok API read failed' });
}

/** Validates TikTok page_info contract (`info.page === page`, `total_page >= page`, truncation detection). */
export function validateTikTokPageInfo(
  info: TikTokPageInfoInput | null | undefined, expectedPage: number, expectedPageSize: number, returnedCount: number,
): ValidatedTikTokPageInfo {
  if (!Number.isSafeInteger(expectedPage) || expectedPage < 1 || !Number.isSafeInteger(expectedPageSize) || expectedPageSize < 1) {
    throw new TypeError('Invalid TikTok page parameters');
  }
  if (!Number.isSafeInteger(returnedCount) || returnedCount < 0 || returnedCount > expectedPageSize) {
    throw new TypeError('Invalid TikTok report page size');
  }
  if (info == null) {
    if (returnedCount < expectedPageSize) {
      return Object.freeze({ page: expectedPage, pageSize: expectedPageSize, totalPage: null, totalNumber: null, hasMore: false, isTerminal: false, truncated: false });
    }
    throw new TypeError('Missing TikTok page_info on full page');
  }
  const truncatedFlag = info.truncated === true || info.is_truncated === true || info.has_truncated === true;
  if (info.page === expectedPage && info.total_page === 0 && returnedCount === 0 && expectedPage === 1) {
    return Object.freeze({ page: 1, pageSize: expectedPageSize, totalPage: 0, totalNumber: Number.isSafeInteger(info.total_number) ? Number(info.total_number) : 0, hasMore: false, isTerminal: !truncatedFlag, truncated: truncatedFlag });
  }
  if (info.page !== expectedPage || typeof info.total_page !== 'number' || !Number.isSafeInteger(info.total_page) || info.total_page < expectedPage || (info.page_size != null && info.page_size !== expectedPageSize)) {
    throw new TypeError('Invalid TikTok page_info metadata');
  }
  const totalNumber = typeof info.total_number === 'number' && Number.isSafeInteger(info.total_number) && info.total_number >= 0 ? info.total_number : null;
  const truncated = truncatedFlag || (totalNumber !== null && totalNumber > info.total_page * expectedPageSize);
  const hasMore = expectedPage < info.total_page;
  return Object.freeze({ page: expectedPage, pageSize: expectedPageSize, totalPage: info.total_page, totalNumber, hasMore, isTerminal: !hasMore && !truncated, truncated });
}

/** 7-day completed-day window guard for Ads reporting jobs only. */
export class CompletedDayWindowGuard {
  constructor(private readonly maxDays = ADS_MAX_COMPLETED_WINDOW_DAYS) {}
  validate(input: { readonly resource: string; readonly windowStart: string; readonly windowEnd: string; readonly now?: Date }) {
    if (input.resource !== 'provider.ads') throw new TypeError('CompletedDayWindowGuard applies exclusively to provider.ads resources');
    const startSec = Date.parse(`${assertCalendarDay(input.windowStart)}T00:00:00Z`) / 1000;
    const endSec = Date.parse(`${assertCalendarDay(input.windowEnd)}T00:00:00Z`) / 1000;
    const throughSec = endSec + 86_399;
    const nowSec = Math.floor((input.now ?? new Date()).getTime() / 1000);
    if (endSec < startSec || endSec - startSec > (this.maxDays - 1) * 86_400) {
      throw new TypeError(`Ads completed-day window must span 1 to ${this.maxDays} calendar days`);
    }
    if (throughSec >= nowSec) throw new TypeError('Ads completed-day window must contain only completed calendar days');
    return Object.freeze({ startSec, endSec, throughSec, dayCount: Math.round((endSec - startSec) / 86_400) + 1 });
  }
}

/** Repeated-cursor loop detector + monotonic watermark advancement guard. */
export class CursorLoopGuard {
  private readonly seenCursors = new Set<string>();
  constructor(initialCursor: string | null = null, private readonly maxCursorLength = ADS_MAX_CURSOR_LENGTH) {
    if (initialCursor !== null) this.acceptNext(initialCursor);
  }
  acceptNext(cursor: string | null): string | null {
    if (cursor === null) return null;
    if (typeof cursor !== 'string' || !cursor.trim() || cursor.length > this.maxCursorLength) throw new TypeError('Invalid provider continuation cursor');
    if (this.seenCursors.has(cursor)) throw new AdsCursorLoopError();
    this.seenCursors.add(cursor);
    return cursor;
  }
  get seenCount(): number { return this.seenCursors.size; }
  /** Monotonic watermark: `null` while `nextCursor !== null`, `Math.max` on completion. */
  static computeMonotonicWatermarkMs(input: { readonly nextCursor: string | null; readonly windowThroughMs: number; readonly priorWatermarkMs?: number | null }): number | null {
    return input.nextCursor !== null ? null : Math.max(input.windowThroughMs, input.priorWatermarkMs ?? 0);
  }
}

/** Bounded read-only HTTP transport: `redirect: 'error'`, 15s AbortSignal.timeout, redacted errors. */
export async function boundedReadTransport<TResponse extends { readonly status: number; readonly ok: boolean }>(
  fetchImpl: (input: string, init: { readonly method?: string; readonly headers?: Record<string, string>; readonly redirect: 'error'; readonly signal: AbortSignal }) => Promise<TResponse>,
  input: string,
  options: { readonly method?: string; readonly headers?: Record<string, string>; readonly timeoutMs?: number; readonly authEndpoint?: boolean } = {},
): Promise<TResponse> {
  let response: TResponse;
  try {
    response = await fetchImpl(input, {
      method: options.method ?? 'GET', headers: options.headers,
      redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs ?? ADS_DEFAULT_TIMEOUT_MS),
    });
  } catch {
    throw new AdsReadTransportError('Provider read transport failed', { category: 'transient', status: 502 });
  }
  if (response.status === 429) throw new AdsReadTransportError('Provider read was rejected', { category: 'rate_limit', status: 429 });
  if (response.status === 401 || response.status === 403 || (options.authEndpoint && response.status === 400)) {
    throw new AdsReadTransportError('Provider read was rejected', { code: '42501', category: 'auth', status: response.status });
  }
  return response;
}

export type MetaHierarchyEdge = 'account' | 'campaigns' | 'adsets' | 'ads' | 'adcreatives' | 'insights' | 'leadgen_forms';
export type MetaCompleteness = 'COMPLETE' | 'PARTIAL_RESUMABLE' | 'UNKNOWN';
export type MetaOperationGrant = 'get_read_only' | 'async_report_task';

export interface MetaEffectiveAttributionSemantics {
  readonly apiVersion: string; readonly actionReportTime: 'conversion' | 'impression' | 'mixed' | 'provider_default';
  readonly useUnifiedAttributionSetting: boolean | null; readonly nonAdditiveMetrics: readonly ['reach', 'frequency'];
  readonly allowCrossLevelSummation: false;
}
export interface MetaResumableEdgeInput {
  readonly edge: MetaHierarchyEdge; readonly pageId?: string; readonly level?: 'account' | 'campaign' | 'adset' | 'ad';
  readonly pageSize?: number; readonly maxPages?: number; readonly cursor?: string | null;
  readonly actionReportTime?: 'conversion' | 'impression' | 'mixed'; readonly useUnifiedAttributionSetting?: boolean;
  readonly timeRange?: { readonly since: string; readonly until: string };
}
export interface MetaResumablePageResult<TRow = Record<string, unknown>> {
  readonly edge: MetaHierarchyEdge; readonly rows: readonly TRow[]; readonly pagesProcessed: number;
  readonly nextCursor: string | null; readonly hasMore: boolean; readonly completeness: MetaCompleteness;
  readonly effectiveAttributionSemantics: MetaEffectiveAttributionSemantics;
}

export const META_HIERARCHY_FIELDS: Readonly<Record<Exclude<MetaHierarchyEdge, 'insights'>, string>> = Object.freeze({
  account: 'id,name,currency,timezone_name,account_status,business',
  campaigns: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time',
  adsets: 'id,campaign_id,name,status,effective_status,optimization_goal,daily_budget,lifetime_budget,start_time,end_time',
  ads: 'id,campaign_id,adset_id,name,status,effective_status,creative{id}',
  adcreatives: 'id,name,title,body,call_to_action_type,object_story_id,image_url,thumbnail_url',
  leadgen_forms: 'id,name,status,locale,leads_count,created_time',
});

/** Reusable resumable Meta Graph cursor paginator with same-origin check and CursorLoopGuard. */
export async function paginateMetaCursorEdge(input: {
  readonly baseUrl: string; readonly firstUrl: URL; readonly edge: MetaHierarchyEdge;
  readonly maxPages: number; readonly initialCursor: string | null;
  readonly semantics: MetaEffectiveAttributionSemantics;
  readonly executeGet: (url: string) => Promise<unknown>;
}): Promise<MetaResumablePageResult> {
  const loopGuard = new CursorLoopGuard(input.initialCursor);
  if (input.initialCursor) input.firstUrl.searchParams.set('after', input.initialCursor);
  const baseOrigin = new URL(input.baseUrl).origin;
  const rows: Record<string, unknown>[] = [];
  let currentUrl: string | null = input.firstUrl.toString();
  let pagesProcessed = 0; let nextCursor: string | null = null; let hasMore = false; let sawExplicitPaging = false;
  while (currentUrl && pagesProcessed < input.maxPages) {
    const payload = await input.executeGet(currentUrl);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Array.isArray((payload as { data?: unknown }).data)) {
      throw new AdsReadTransportError(`Meta ${input.edge} response missing data array`, { category: 'schema', status: 502 });
    }
    const rec = payload as Record<string, unknown>;
    pagesProcessed += 1;
    for (const item of rec.data as unknown[]) if (item && typeof item === 'object' && !Array.isArray(item)) rows.push(item as Record<string, unknown>);
    const paging = rec.paging && typeof rec.paging === 'object' && !Array.isArray(rec.paging) ? (rec.paging as Record<string, unknown>) : null;
    if (paging) sawExplicitPaging = true;
    const cursors = paging?.cursors && typeof paging.cursors === 'object' && !Array.isArray(paging.cursors) ? (paging.cursors as Record<string, unknown>) : null;
    const rawNext = typeof paging?.next === 'string' && paging.next.trim() ? paging.next.trim() : null;
    const afterCursor = typeof cursors?.after === 'string' && cursors.after.trim() ? cursors.after.trim() : null;
    if (!rawNext) { nextCursor = null; hasMore = false; currentUrl = null; break; }
    let parsedNext: URL;
    try { parsedNext = new URL(rawNext); } catch { throw new AdsReadTransportError('Meta paging.next URL is invalid', { category: 'schema', status: 502 }); }
    if (parsedNext.origin !== baseOrigin || parsedNext.username || parsedNext.password) {
      throw new AdsReadTransportError('Meta paging.next origin does not match allowed baseUrl', { code: 'BASE_URL_NOT_ALLOWED', category: 'auth', status: 400 });
    }
    const nextToken = afterCursor ?? parsedNext.searchParams.get('after') ?? parsedNext.toString();
    loopGuard.acceptNext(nextToken);
    if (pagesProcessed >= input.maxPages) { nextCursor = nextToken; hasMore = true; break; }
    currentUrl = parsedNext.toString();
  }
  const completeness: MetaCompleteness = hasMore ? 'PARTIAL_RESUMABLE' : (sawExplicitPaging ? 'COMPLETE' : 'UNKNOWN');
  return { edge: input.edge, rows, pagesProcessed, nextCursor, hasMore, completeness, effectiveAttributionSemantics: input.semantics };
}
