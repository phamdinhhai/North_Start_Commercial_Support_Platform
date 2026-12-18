import {
  assertCalendarDay, classifyTikTokError, CursorLoopGuard,
  parseExactInt64, parseExactMetricDecimal, validateTikTokPageInfo, type TikTokPageInfoInput,
} from './ads-read-contract';

export type TikTokApiVersion = 'v1.3' | 'v2.0';
export type TikTokCampaignFamily = 'STANDARD' | 'SMART_PLUS' | 'SPARK' | 'GMV_MAX';
export type TikTokOperationGrant = 'get_read_only' | 'async_report_task' | 'reporting_subscription';
export type TikTokReportCompleteness = 'COMPLETE' | 'PARTIAL_RESUMABLE' | 'TRUNCATED_REQUIRES_ASYNC' | 'UNKNOWN';
export type TikTokCapabilityName = 'sync_report' | 'async_report_task' | 'hierarchy_read' | 'reporting_subscription';
export type TikTokNativeContractErrorCode =
  | 'FORBIDDEN' | 'INPUT_INVALID' | 'VERSION_MIX_FORBIDDEN'
  | 'TOKEN_VALIDATION_FAILED' | 'RATE_LIMITED' | 'PROVIDER_RESPONSE_INVALID';

export class TikTokNativeContractError extends Error {
  constructor(readonly code: TikTokNativeContractErrorCode, readonly status: number, message: string) {
    super(message); this.name = 'TikTokNativeContractError';
  }
}

export interface TikTokVersionCapabilities {
  readonly version: TikTokApiVersion; readonly syncReportPath: string; readonly asyncTaskCreatePath: string;
  readonly asyncTaskCheckPath: string; readonly reportingSubscriptionPath: string | null;
  readonly maxFilterBatchIds: number; readonly maxSyncAdsDocumented: number | null;
}

export const TIKTOK_VERSION_CAPABILITIES: Readonly<Record<TikTokApiVersion, TikTokVersionCapabilities>> = Object.freeze({
  'v1.3': Object.freeze({
    version: 'v1.3', syncReportPath: '/open_api/v1.3/report/integrated/get/',
    asyncTaskCreatePath: '/open_api/v1.3/report/task/create/', asyncTaskCheckPath: '/open_api/v1.3/report/task/check/',
    reportingSubscriptionPath: null, maxFilterBatchIds: 100, maxSyncAdsDocumented: null,
  }),
  'v2.0': Object.freeze({
    version: 'v2.0', syncReportPath: '/open_api/v2.0/report/sync/run/',
    asyncTaskCreatePath: '/open_api/v2.0/report/task/create/', asyncTaskCheckPath: '/open_api/v2.0/report/task/check/',
    reportingSubscriptionPath: '/open_api/v2.0/report/subscription/create/', maxFilterBatchIds: 100, maxSyncAdsDocumented: 20_000,
  }),
});

export interface TikTokFamilyCapability {
  readonly family: TikTokCampaignFamily; readonly reportType: 'BASIC' | 'SMART_PLUS' | 'GMV_MAX';
  readonly supportsStandardAdGroupHierarchy: boolean; readonly requiresDedicatedEndpoint: boolean; readonly preservesOrganicPostLink: boolean;
}

export const TIKTOK_FAMILY_CAPABILITIES: Readonly<Record<TikTokCampaignFamily, TikTokFamilyCapability>> = Object.freeze({
  STANDARD: Object.freeze({ family: 'STANDARD', reportType: 'BASIC', supportsStandardAdGroupHierarchy: true, requiresDedicatedEndpoint: false, preservesOrganicPostLink: false }),
  SMART_PLUS: Object.freeze({ family: 'SMART_PLUS', reportType: 'SMART_PLUS', supportsStandardAdGroupHierarchy: false, requiresDedicatedEndpoint: true, preservesOrganicPostLink: false }),
  SPARK: Object.freeze({ family: 'SPARK', reportType: 'BASIC', supportsStandardAdGroupHierarchy: true, requiresDedicatedEndpoint: false, preservesOrganicPostLink: true }),
  GMV_MAX: Object.freeze({ family: 'GMV_MAX', reportType: 'GMV_MAX', supportsStandardAdGroupHierarchy: false, requiresDedicatedEndpoint: true, preservesOrganicPostLink: false }),
});

const NUMERIC_ID_RE = /^\d{1,32}$/;
function requireNumericId(value: unknown, label: string): string {
  const raw = typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
  if (!NUMERIC_ID_RE.test(raw)) throw new TikTokNativeContractError('INPUT_INVALID', 400, `Invalid TikTok ${label} ID`);
  return raw;
}

/** Verifies pinned API version compatibility; refuses silent mixing of v1.3 and v2.0. */
export function assertTikTokVersionCompatibility(
  pinnedVersion: TikTokApiVersion, capability: TikTokCapabilityName, requestedVersion?: TikTokApiVersion,
): TikTokVersionCapabilities {
  const caps = TIKTOK_VERSION_CAPABILITIES[pinnedVersion];
  if (!caps) throw new TikTokNativeContractError('INPUT_INVALID', 400, `Unsupported TikTok API version: ${String(pinnedVersion)}`);
  if (requestedVersion && requestedVersion !== pinnedVersion) {
    throw new TikTokNativeContractError('VERSION_MIX_FORBIDDEN', 400, `Cannot mix TikTok API ${requestedVersion} with pinned ${pinnedVersion} session`);
  }
  if (capability === 'reporting_subscription' && !caps.reportingSubscriptionPath) {
    throw new TikTokNativeContractError('VERSION_MIX_FORBIDDEN', 400, `Reporting Subscription API requires TikTok v2.0 (pinned: ${pinnedVersion})`);
  }
  return caps;
}

interface TikTokEntityBase {
  readonly advertiserId: string; readonly entityId: string; readonly name: string | null;
  readonly status: string | null; readonly capabilities: TikTokFamilyCapability;
}

export type TikTokNativeEntity =
  | (TikTokEntityBase & { readonly family: 'STANDARD'; readonly campaignId: string; readonly adGroupId: string | null; readonly objectiveType: string | null })
  | (TikTokEntityBase & { readonly family: 'SMART_PLUS'; readonly smartPlusAutomationMode: string; readonly creativeAssetGroupIds: readonly string[] })
  | (TikTokEntityBase & { readonly family: 'SPARK'; readonly campaignId: string; readonly tiktokItemId: string; readonly creatorIdentityType: string })
  | (TikTokEntityBase & { readonly family: 'GMV_MAX'; readonly storeId: string; readonly gmvMaxMode: 'PRODUCT_GMV_MAX' | 'LIVE_GMV_MAX'; readonly roasBidTarget: string | null });

/** Classifies and normalizes Standard, Smart+, Spark, and GMV Max entities without flattening. */
export function normalizeTikTokNativeEntity(raw: Record<string, unknown>, advertiserId: string): TikTokNativeEntity {
  const advId = requireNumericId(advertiserId, 'advertiser');
  if (raw.advertiser_id != null && requireNumericId(raw.advertiser_id, 'advertiser') !== advId) {
    throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok entity outside authorized advertiser');
  }
  const name = typeof raw.campaign_name === 'string' ? raw.campaign_name : typeof raw.ad_name === 'string' ? raw.ad_name : typeof raw.name === 'string' ? raw.name : null;
  const status = typeof raw.operation_status === 'string' ? raw.operation_status : typeof raw.status === 'string' ? raw.status : null;

  if (raw.campaign_product_source === 'GMV_MAX' || raw.gmv_max_mode != null || (raw.store_id != null && raw.roas_bid !== undefined)) {
    return Object.freeze({
      family: 'GMV_MAX', advertiserId: advId, entityId: requireNumericId(raw.campaign_id ?? raw.ad_id ?? raw.id, 'gmv_max'),
      storeId: requireNumericId(raw.store_id, 'store'), gmvMaxMode: raw.gmv_max_mode === 'LIVE_GMV_MAX' ? 'LIVE_GMV_MAX' : 'PRODUCT_GMV_MAX',
      roasBidTarget: parseExactMetricDecimal(raw.roas_bid ?? null), name, status, capabilities: TIKTOK_FAMILY_CAPABILITIES.GMV_MAX,
    });
  }
  if (raw.is_smart_performance_campaign === true || raw.smart_plus_mode != null || raw.campaign_automation_type === 'SMART_PLUS') {
    const assetIds = Array.isArray(raw.creative_asset_group_ids) ? raw.creative_asset_group_ids.map((id) => String(id)) : [];
    return Object.freeze({
      family: 'SMART_PLUS', advertiserId: advId, entityId: requireNumericId(raw.campaign_id ?? raw.ad_id ?? raw.id, 'smart_plus'),
      smartPlusAutomationMode: typeof raw.smart_plus_mode === 'string' ? raw.smart_plus_mode : 'AUTOMATED',
      creativeAssetGroupIds: Object.freeze(assetIds), name, status, capabilities: TIKTOK_FAMILY_CAPABILITIES.SMART_PLUS,
    });
  }
  if (typeof raw.tiktok_item_id === 'string' && raw.tiktok_item_id.trim()) {
    return Object.freeze({
      family: 'SPARK', advertiserId: advId, entityId: requireNumericId(raw.ad_id ?? raw.campaign_id ?? raw.id, 'spark ad'),
      campaignId: requireNumericId(raw.campaign_id ?? raw.id, 'campaign'), tiktokItemId: raw.tiktok_item_id.trim(),
      creatorIdentityType: typeof raw.identity_type === 'string' ? raw.identity_type : 'AUTH_CODE',
      name, status, capabilities: TIKTOK_FAMILY_CAPABILITIES.SPARK,
    });
  }
  const campaignId = requireNumericId(raw.campaign_id ?? raw.id, 'campaign');
  const adGroupId = raw.adgroup_id != null ? requireNumericId(raw.adgroup_id, 'adgroup') : null;
  return Object.freeze({
    family: 'STANDARD', advertiserId: advId, entityId: requireNumericId(raw.ad_id ?? raw.adgroup_id ?? campaignId, 'standard'),
    campaignId, adGroupId, objectiveType: typeof raw.objective_type === 'string' ? raw.objective_type : null,
    name, status, capabilities: TIKTOK_FAMILY_CAPABILITIES.STANDARD,
  });
}

export interface TikTokParsedEnvelope {
  readonly requestId: string; readonly list: readonly Record<string, unknown>[]; readonly pageInfo: TikTokPageInfoInput | null;
}

/** Validates TikTok JSON envelope: body `code === 0`, non-empty `request_id`, and `data.list`. */
export function parseTikTokEnvelope(payload: unknown): TikTokParsedEnvelope {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok payload must be a JSON object');
  }
  const rec = payload as Record<string, unknown>;
  if (typeof rec.code !== 'number' || !Number.isSafeInteger(rec.code)) {
    throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok payload missing numeric body code');
  }
  if (rec.code !== 0) {
    const c = classifyTikTokError({ code: rec.code });
    if (c.category === 'rate_limit') throw new TikTokNativeContractError('RATE_LIMITED', 429, c.message);
    if (c.category === 'auth') throw new TikTokNativeContractError('TOKEN_VALIDATION_FAILED', 422, c.message);
    throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, `TikTok API returned non-zero code ${rec.code}`);
  }
  const requestId = typeof rec.request_id === 'string' ? rec.request_id.trim() : '';
  if (!requestId) throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok payload missing non-empty request_id');
  const data = rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data) ? (rec.data as Record<string, unknown>) : null;
  if (!data || !Array.isArray(data.list)) throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok payload missing data.list array');
  const list = data.list.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object' && !Array.isArray(row));
  const pageInfo = data.page_info && typeof data.page_info === 'object' && !Array.isArray(data.page_info) ? (data.page_info as TikTokPageInfoInput) : null;
  return { requestId, list, pageInfo };
}

export interface TikTokResumableReportResult {
  readonly apiVersion: TikTokApiVersion; readonly rows: readonly Record<string, unknown>[]; readonly requestIds: readonly string[];
  readonly pagesProcessed: number; readonly nextPage: number | null; readonly hasMore: boolean;
  readonly truncated: boolean; readonly completeness: TikTokReportCompleteness; readonly recommendedFallback: 'async_report_task' | null;
}

/** Resumable TikTok page reader supporting continuation past 100 rows and explicit truncation detection. */
export async function readTikTokResumablePages(input: {
  readonly pinnedVersion: TikTokApiVersion; readonly requestedVersion?: TikTokApiVersion;
  readonly pageSize?: number; readonly startPage?: number; readonly maxPages?: number;
  readonly fetchPage: (page: number, pageSize: number) => Promise<unknown>;
}): Promise<TikTokResumableReportResult> {
  assertTikTokVersionCompatibility(input.pinnedVersion, 'sync_report', input.requestedVersion);
  const pageSize = input.pageSize ?? 100; const startPage = input.startPage ?? 1; const maxPages = input.maxPages ?? 10;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new TikTokNativeContractError('INPUT_INVALID', 400, 'pageSize must be between 1 and 1000');
  if (!Number.isSafeInteger(startPage) || startPage < 1 || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 100) {
    throw new TikTokNativeContractError('INPUT_INVALID', 400, 'Invalid startPage or maxPages');
  }
  const pageGuard = new CursorLoopGuard();
  const rows: Record<string, unknown>[] = []; const requestIds: string[] = [];
  let pagesProcessed = 0; let currentPage = startPage; let truncated = false; let hasMore = false; let nextPage: number | null = null; let sawTerminal = false;
  while (pagesProcessed < maxPages) {
    pageGuard.acceptNext(`page:${currentPage}`);
    const env = parseTikTokEnvelope(await input.fetchPage(currentPage, pageSize));
    requestIds.push(env.requestId); rows.push(...env.list); pagesProcessed += 1;
    let v;
    try { v = validateTikTokPageInfo(env.pageInfo, currentPage, pageSize, env.list.length); }
    catch (err) { throw new TikTokNativeContractError('PROVIDER_RESPONSE_INVALID', 502, err instanceof Error ? err.message : 'Invalid page_info'); }
    if (v.truncated) truncated = true;
    if (!v.hasMore) { sawTerminal = v.isTerminal; hasMore = false; nextPage = null; break; }
    if (pagesProcessed >= maxPages) { hasMore = true; nextPage = currentPage + 1; break; }
    currentPage += 1;
  }
  const completeness: TikTokReportCompleteness = truncated ? 'TRUNCATED_REQUIRES_ASYNC' : hasMore ? 'PARTIAL_RESUMABLE' : sawTerminal ? 'COMPLETE' : 'UNKNOWN';
  return Object.freeze({ apiVersion: input.pinnedVersion, rows, requestIds, pagesProcessed, nextPage, hasMore, truncated, completeness, recommendedFallback: truncated ? 'async_report_task' : null });
}

/** Explicit operation-gated builder for TikTok async report task creation (refused under GET-only grants). */
export function buildTikTokAsyncReportTaskRequest(input: {
  readonly pinnedVersion: TikTokApiVersion; readonly grantedOperations?: readonly TikTokOperationGrant[];
  readonly advertiserId: string; readonly family: TikTokCampaignFamily;
  readonly startDate: string; readonly endDate: string; readonly filterEntityIds?: readonly string[];
}): { readonly method: 'POST'; readonly path: string; readonly body: Record<string, unknown> } {
  if (!Array.isArray(input.grantedOperations) || !input.grantedOperations.includes('async_report_task')) {
    throw new TikTokNativeContractError('FORBIDDEN', 403, 'TikTok async report task creation requires explicit async_report_task grant; refused under GET-only grant');
  }
  const caps = assertTikTokVersionCompatibility(input.pinnedVersion, 'async_report_task');
  const advertiserId = requireNumericId(input.advertiserId, 'advertiser');
  const startDate = assertCalendarDay(input.startDate); const endDate = assertCalendarDay(input.endDate);
  if (endDate < startDate) throw new TikTokNativeContractError('INPUT_INVALID', 400, 'endDate must be >= startDate');
  if (input.filterEntityIds && input.filterEntityIds.length > caps.maxFilterBatchIds) {
    throw new TikTokNativeContractError('INPUT_INVALID', 400, `TikTok filter batch cannot exceed ${caps.maxFilterBatchIds} IDs`);
  }
  return Object.freeze({
    method: 'POST', path: caps.asyncTaskCreatePath,
    body: Object.freeze({
      advertiser_id: advertiserId, report_type: TIKTOK_FAMILY_CAPABILITIES[input.family].reportType, start_date: startDate, end_date: endDate,
      ...(input.filterEntityIds?.length ? { filtering: { entity_ids: input.filterEntityIds } } : {}),
    }),
  });
}

/** Explicit operation-gated builder for TikTok v2.0 Reporting Subscription API (change signal only, refused under GET-only grants). */
export function buildTikTokReportingSubscriptionRequest(input: {
  readonly pinnedVersion: TikTokApiVersion; readonly grantedOperations?: readonly TikTokOperationGrant[];
  readonly advertiserId: string; readonly callbackUrl: string;
}): { readonly method: 'POST'; readonly path: string; readonly role: 'CHANGE_SIGNAL_ONLY'; readonly replacesFullHistory: false; readonly advertiserId: string; readonly callbackUrl: string } {
  if (!Array.isArray(input.grantedOperations) || !input.grantedOperations.includes('reporting_subscription')) {
    throw new TikTokNativeContractError('FORBIDDEN', 403, 'TikTok Reporting Subscription API requires explicit reporting_subscription grant; refused under GET-only grant');
  }
  const caps = assertTikTokVersionCompatibility(input.pinnedVersion, 'reporting_subscription');
  const advertiserId = requireNumericId(input.advertiserId, 'advertiser');
  let parsed: URL;
  try { parsed = new URL(input.callbackUrl); } catch { throw new TikTokNativeContractError('INPUT_INVALID', 400, 'Invalid callbackUrl'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new TikTokNativeContractError('INPUT_INVALID', 400, 'Reporting subscription callbackUrl must be clean HTTPS');
  return Object.freeze({ method: 'POST', path: caps.reportingSubscriptionPath!, role: 'CHANGE_SIGNAL_ONLY', replacesFullHistory: false, advertiserId, callbackUrl: parsed.toString() });
}

export interface TikTokRevisionRow {
  readonly entityId: string; readonly statDate: string; readonly currency: string;
  readonly spend: string | null; readonly impressions: string | null; readonly clicks: string | null;
  readonly conversions: string | null; readonly conversionValue: string | null;
}
export interface TikTokStoredRevision extends TikTokRevisionRow {
  readonly grainKey: string; readonly revisionId: string; readonly revisionNumber: number; readonly observedAt: string;
}

/** Revision-aware report ledger: replaces overlapping conversion windows cleanly without duplicating totals (I-05). */
export class TikTokReportRevisionLedger {
  private readonly activeByGrain = new Map<string, TikTokStoredRevision>();
  private readonly history: TikTokStoredRevision[] = [];

  registerRevision(batch: {
    readonly workspaceId: string; readonly advertiserId: string; readonly apiVersion: TikTokApiVersion;
    readonly family: TikTokCampaignFamily; readonly dataLevel: string; readonly revisionId: string;
    readonly revisionNumber: number; readonly observedAt: string; readonly rows: readonly TikTokRevisionRow[];
  }) {
    const advId = requireNumericId(batch.advertiserId, 'advertiser');
    if (!Number.isSafeInteger(batch.revisionNumber) || batch.revisionNumber < 1) throw new TikTokNativeContractError('INPUT_INVALID', 400, 'revisionNumber must be a positive integer');
    let newlyRegisteredCount = 0; let replacedCount = 0; let ignoredStaleCount = 0;
    for (const row of batch.rows) {
      const statDate = assertCalendarDay(row.statDate);
      const entityId = requireNumericId(row.entityId, 'entity');
      const normalized: TikTokStoredRevision = Object.freeze({
        grainKey: `${batch.workspaceId}:${advId}:${batch.apiVersion}:${batch.family}:${batch.dataLevel}:${entityId}:${statDate}:${row.currency}`,
        revisionId: batch.revisionId, revisionNumber: batch.revisionNumber, observedAt: batch.observedAt,
        entityId, statDate, currency: row.currency,
        spend: parseExactMetricDecimal(row.spend), impressions: parseExactInt64(row.impressions),
        clicks: parseExactInt64(row.clicks), conversions: parseExactMetricDecimal(row.conversions), conversionValue: parseExactMetricDecimal(row.conversionValue),
      });
      this.history.push(normalized);
      const existing = this.activeByGrain.get(normalized.grainKey);
      if (!existing) { this.activeByGrain.set(normalized.grainKey, normalized); newlyRegisteredCount += 1; }
      else if (normalized.revisionNumber > existing.revisionNumber || (normalized.revisionNumber === existing.revisionNumber && normalized.observedAt >= existing.observedAt)) {
        this.activeByGrain.set(normalized.grainKey, normalized); replacedCount += 1;
      } else { ignoredStaleCount += 1; }
    }
    return Object.freeze({ newlyRegisteredCount, replacedCount, ignoredStaleCount, activeCount: this.activeByGrain.size, historyCount: this.history.length });
  }
  listActiveRows(): readonly TikTokStoredRevision[] { return Object.freeze([...this.activeByGrain.values()]); }
  listRevisionHistory(): readonly TikTokStoredRevision[] { return Object.freeze([...this.history]); }
}
