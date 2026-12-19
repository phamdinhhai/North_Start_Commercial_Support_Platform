import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { AdsEntityMetadataInput, AdsMetadataEntityLevel, AdsReportingObservationInput, AdsReportingStore } from '../../ports/ads-reporting';
import { DurableAdaptiveError, type DurableAdaptiveRoute } from '../../ports/adaptive-acquisition';
import type { AdaptiveAcquisitionStorePort, AdaptiveConnectorDispatchResult, CrossRouteReconcilerPort } from '../../ports/adaptive-runtime-ports';
import type { AdsConnectorDestinationBridge, SupportedAdsConnectorId } from './ads-connector-destination.bridge';
import {
  assertCalendarDay, parseExactInt64, parseExactMetricDecimal,
  type ValidatedScopedAccount,
} from './ads-read-contract';
import { assertSafeMetaMetricAggregation } from './meta-system-user-connector.service';
import type { TikTokApiVersion, TikTokCampaignFamily } from './tiktok-native-reporting';

export type NativeAdsProvider = 'meta-ads' | 'tiktok-ads';
export type NativeAdsDataCategory = 'ads_account_metadata' | 'ads_hierarchy_metadata' | 'ads_insights' | 'ads_lead_forms';
export type NativeAdsOperationGrant = 'get_read_only' | 'async_report_task' | 'reporting_subscription';
export type NativeAdsRequestedOperation = 'sync_get' | 'async_report_task' | 'reporting_subscription';
export type NativeAdsContinuationStatus = 'COMPLETED' | 'PARTIAL_BACKPRESSURE' | 'PARTIAL_BUDGET_BOUNDED' | 'TRUNCATED_REQUIRES_ASYNC';

export type NativeAdsMeteredFetch = <T = unknown>(req: {
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly dataCategory: NativeAdsDataCategory;
  readonly headers?: Record<string, string>;
  readonly secretToRedact?: string;
  readonly operation?: string;
}) => Promise<T>;

export interface NativeAdsDispatchInput {
  readonly actor: AuthContext;
  readonly route: DurableAdaptiveRoute;
  readonly connectionId: string;
  readonly workerId: string;
  readonly baseOrigin: string;
  readonly executionMode: 'offline_fixture' | 'live_authorized';
  readonly accessToken?: string;
  readonly partitionStart?: string | null;
  readonly partitionEnd?: string | null;
  readonly existingJobId?: string;
  readonly idempotencySalt?: string;
  readonly pageSize?: number;
  readonly maxPagesPerRun?: number;
  readonly reportGrain?: 'account' | 'campaign' | 'adset' | 'adgroup' | 'ad';
  readonly breakdowns?: readonly string[];
  readonly actionReportTime?: 'conversion' | 'impression' | 'mixed';
  readonly useUnifiedAttributionSetting?: boolean;
  readonly metaApiVersion?: string;
  readonly tiktokApiVersion?: TikTokApiVersion;
  readonly includeHierarchyEdges?: readonly ('adsets' | 'ads' | 'adcreatives' | 'leadgen_forms' | 'adgroups')[];
  readonly leadFormPageId?: string;
  readonly grantedOperations?: readonly NativeAdsOperationGrant[];
  readonly requestedOperation?: NativeAdsRequestedOperation;
  readonly aggregateMetrics?: readonly string[];
  readonly crossLevelAggregation?: boolean;
  readonly snapshotVersion?: string;
  readonly credentialVersion?: number;
  readonly connectorId?: SupportedAdsConnectorId;
  readonly stats: { requests: number; bytes: number };
  readonly acquisition: AdaptiveAcquisitionStorePort;
  readonly reconciler: CrossRouteReconcilerPort;
  readonly meteredFetch: NativeAdsMeteredFetch;
  readonly adsReportingStore?: AdsReportingStore | null;
  readonly adsDestinationBridge?: AdsConnectorDestinationBridge | null;
  readonly now?: () => Date;
}

export interface NativeAdsDispatchResult extends AdaptiveConnectorDispatchResult {
  readonly continuationStatus: NativeAdsContinuationStatus;
  readonly pauseReason: string | null;
  readonly account: ValidatedScopedAccount | null;
  readonly hierarchyCount: number;
  readonly canonicalPersistedCount: number;
  readonly checkpoint: NativeAdsJobCheckpoint;
}

export interface CompactCampaignMeta { readonly n: string | null; readonly s: string | null; readonly f?: TikTokCampaignFamily; readonly o?: string | null; }
export interface NativeAdsJobCheckpoint {
  readonly version: 1;
  readonly provider: NativeAdsProvider;
  readonly account: ValidatedScopedAccount | null;
  readonly accountName: string | null;
  readonly accountStatus: string | null;
  readonly hierarchyComplete: boolean;
  readonly hierarchyCursor: string | null;
  readonly hierarchyPage: number;
  readonly insightsComplete: boolean;
  readonly insightsCursor: string | null;
  readonly insightsPage: number;
  readonly hierarchyCount: number;
  readonly insightsAcquiredCount: number;
  readonly insightsPersistedCount: number;
  readonly canonicalPersistedCount: number;
  readonly lastStatus: NativeAdsContinuationStatus;
  readonly campaigns: Readonly<Record<string, CompactCampaignMeta>>;
  readonly edgeCursors?: Readonly<Record<string, string | null>>;
  readonly edgePages?: Readonly<Record<string, number>>;
  readonly completedEdges?: readonly string[];
}

export interface NormalizedInsightRow {
  readonly entityId: string;
  readonly campaignId: string;
  readonly dateStart: string;
  readonly dateStop: string;
  readonly currency: string;
  readonly spend: string | null;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly reach: string | null;
  readonly frequency: string | null;
  readonly conversions: string | null;
  readonly conversionValue: string | null;
  readonly explicitRevision: string | null;
  readonly campaignName: string | null;
  readonly campaignStatus: string | null;
  readonly campaignFamily: TikTokCampaignFamily | null;
  readonly objective: string | null;
  readonly adsetName?: string | null;
  readonly adName?: string | null;
  readonly parentEntityId?: string | null;
}

export const SAFE_ID_RE = /^[A-Za-z0-9._:/-]{1,160}$/;
export const NUMERIC_ID_RE = /^\d{1,32}$/;
export const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
export const BUDGET_PAUSE_CODES = new Set(['GRANT_REQUEST_BUDGET_EXHAUSTED', 'GRANT_BYTE_BUDGET_EXHAUSTED', 'GRANT_EXPIRED']);
export const RATE_LIMIT_CODES = new Set(['PROVIDER_RATE_LIMITED', 'RATE_LIMITED']);
export const TIKTOK_REPORT_METRICS = ['spend', 'impressions', 'clicks', 'reach', 'frequency', 'conversion', 'total_complete_payment_value', 'currency'];
export const META_CONV_ACTIONS = new Set(['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'lead', 'onsite_conversion.lead_grouped']);

export const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export const cleanText = (v: unknown, max = 128): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
  return s.length > 0 ? s : null;
};

/** Enforces GET-only operation gating: refuses async report & reporting subscription POSTs with 403. */
export function assertNativeAdsOperationAllowed(
  provider: NativeAdsProvider,
  operation: NativeAdsRequestedOperation = 'sync_get',
  grantedOperations: readonly NativeAdsOperationGrant[] = ['get_read_only'],
): void {
  if (operation === 'sync_get') return;
  if (operation === 'async_report_task' && !grantedOperations.includes('async_report_task')) {
    throw new DurableAdaptiveError('FORBIDDEN', 403, `${provider} async report task POST refused under GET-only grant`);
  }
  if (operation === 'reporting_subscription') {
    if (provider !== 'tiktok-ads') throw new DurableAdaptiveError('INPUT_INVALID', 400, 'Reporting subscription applies only to tiktok-ads');
    if (!grantedOperations.includes('reporting_subscription')) {
      throw new DurableAdaptiveError('FORBIDDEN', 403, 'TikTok Reporting Subscription POST refused under GET-only grant');
    }
  }
}

/** Refuses non-additive Meta/Ads metric summation (reach/frequency across rows or cross-level rollups). */
export function assertSafeNativeAdsAggregation(
  metrics: readonly string[],
  ctx: { readonly multipleRows?: boolean; readonly crossLevel?: boolean },
): void {
  try { assertSafeMetaMetricAggregation(metrics, ctx); }
  catch (err) { throw new DurableAdaptiveError('INPUT_INVALID', 400, err instanceof Error ? err.message : 'Unsafe metric aggregation'); }
}

export function requireSafeId(raw: unknown, label: string): string {
  const s = typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!SAFE_ID_RE.test(s)) throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, `Invalid ${label} ID`);
  return s;
}

export function parseStrictDay(raw: unknown, label: string): string {
  const candidate = typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
  try { return assertCalendarDay(candidate); }
  catch { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, `Invalid ${label} calendar day (refusing 1970-01-01 fallback)`); }
}

export function parseOptionalMetric(raw: unknown, kind: 'decimal' | 'int64', label: string): string | null {
  try { return kind === 'decimal' ? parseExactMetricDecimal(raw) : parseExactInt64(raw); }
  catch { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, `Invalid ${label} metric value`); }
}

export function resolveRowCurrency(rowRaw: unknown, accountCurrency: string | null): string {
  const candidate = typeof rowRaw === 'string' && rowRaw.trim() ? rowRaw.trim().toUpperCase() : null;
  if (candidate) {
    if (!ISO_CURRENCY_RE.test(candidate)) throw new DurableAdaptiveError('CURRENCY_MISMATCH', 422, `Invalid row currency: ${candidate}`);
    if (accountCurrency && candidate !== accountCurrency) {
      throw new DurableAdaptiveError('CURRENCY_MISMATCH', 422, `Row currency ${candidate} mismatches validated account currency ${accountCurrency}`);
    }
    return candidate;
  }
  if (!accountCurrency || !ISO_CURRENCY_RE.test(accountCurrency)) {
    throw new DurableAdaptiveError('CURRENCY_MISMATCH', 422, 'Missing validated 3-letter ISO currency (refusing UNKNOWN currency)');
  }
  return accountCurrency;
}

export function extractMetaActionTotal(list: unknown, allowedTypes: ReadonlySet<string>): string | null {
  if (!Array.isArray(list)) return null;
  let sum = 0; let found = false;
  for (const item of list) {
    if (!isRecord(item) || typeof item.action_type !== 'string' || !allowedTypes.has(item.action_type)) continue;
    const dec = parseOptionalMetric(item.value, 'decimal', `action.${item.action_type}`);
    if (dec !== null) { sum += Number(dec); found = true; }
  }
  return found ? String(Number(sum.toFixed(6))) : null;
}

export function parseCheckpoint(raw: string | null, provider: NativeAdsProvider): NativeAdsJobCheckpoint {
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<NativeAdsJobCheckpoint>;
      if (p && p.version === 1 && p.provider === provider) {
        return {
          version: 1, provider, account: p.account ?? null, accountName: p.accountName ?? null, accountStatus: p.accountStatus ?? null,
          hierarchyComplete: Boolean(p.hierarchyComplete), hierarchyCursor: p.hierarchyCursor ?? null,
          hierarchyPage: typeof p.hierarchyPage === 'number' && p.hierarchyPage >= 1 ? p.hierarchyPage : 1,
          insightsComplete: Boolean(p.insightsComplete), insightsCursor: p.insightsCursor ?? null,
          insightsPage: typeof p.insightsPage === 'number' && p.insightsPage >= 1 ? p.insightsPage : 1,
          hierarchyCount: Number(p.hierarchyCount ?? 0), insightsAcquiredCount: Number(p.insightsAcquiredCount ?? 0),
          insightsPersistedCount: Number(p.insightsPersistedCount ?? 0), canonicalPersistedCount: Number(p.canonicalPersistedCount ?? 0),
          lastStatus: p.lastStatus ?? 'PARTIAL_BUDGET_BOUNDED', campaigns: p.campaigns ?? {},
          edgeCursors: p.edgeCursors ?? {}, edgePages: p.edgePages ?? {},
          completedEdges: Array.isArray(p.completedEdges) ? [...p.completedEdges] : [],
        };
      }
    } catch { /* ignore malformed legacy cursor and start fresh */ }
  }
  return {
    version: 1, provider, account: null, accountName: null, accountStatus: null,
    hierarchyComplete: false, hierarchyCursor: null, hierarchyPage: 1,
    insightsComplete: false, insightsCursor: null, insightsPage: 1,
    hierarchyCount: 0, insightsAcquiredCount: 0, insightsPersistedCount: 0, canonicalPersistedCount: 0,
    lastStatus: 'PARTIAL_BUDGET_BOUNDED', campaigns: {},
    edgeCursors: {}, edgePages: {}, completedEdges: [],
  };
}

export function validateSameOriginNext(baseOrigin: string, rawNext: string): URL {
  let parsed: URL;
  try { parsed = new URL(rawNext); } catch { throw new DurableAdaptiveError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid paging.next URL'); }
  if (parsed.origin !== new URL(baseOrigin).origin || parsed.username || parsed.password) {
    throw new DurableAdaptiveError('LIVE_ORIGIN_NOT_ALLOWLISTED', 403, 'paging.next origin mismatch');
  }
  return parsed;
}

export function stableHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

export function toObservationInput(
  input: NativeAdsDispatchInput,
  row: NormalizedInsightRow,
  account: ValidatedScopedAccount,
  reportGrain: string,
  breakdowns: readonly string[],
  attributionSettings: Record<string, unknown>,
  queryShape: string,
): { readonly obs: AdsReportingObservationInput; readonly nativeDeliveryId: string; readonly provenance: Record<string, unknown> } {
  const nativeResourceId = input.route.provider === 'meta-ads'
    ? `${account.id}/${reportGrain}s/${row.entityId}`
    : `advertisers/${account.id}/${reportGrain}s/${row.entityId}`;
  const normalizedLevel = reportGrain === 'adset' ? 'ad_set' : reportGrain;
  const dimensions: Record<string, unknown> = {
    entityLevel: normalizedLevel,
    nativeResourceId,
    ...(row.parentEntityId ? { parentEntityId: row.parentEntityId } : {}),
    ...(breakdowns.length > 0 ? { breakdowns: [...breakdowns] } : {}),
    ...(row.campaignFamily ? { campaignFamily: row.campaignFamily } : {}),
  };
  const metrics: Record<string, unknown> = {
    spend: row.spend, impressions: row.impressions, clicks: row.clicks,
    ...(row.reach !== null ? { reach: row.reach } : {}),
    ...(row.frequency !== null ? { frequency: row.frequency } : {}),
    ...(row.conversions !== null ? { conversions: row.conversions } : {}),
    ...(row.conversionValue !== null ? { conversion_value: row.conversionValue } : {}),
  };
  const units = input.route.provider === 'meta-ads' ? 'meta-standard' : 'tiktok-standard';
  const dataOrigin = input.executionMode === 'live_authorized' ? 'live' as const : 'synthetic' as const;
  const contextDigest: Record<string, unknown> = {
    connectorId: input.connectorId ?? (input.route.provider === 'meta-ads' ? 'meta-system-user-token' : 'tiktok-ads-oauth'),
    executionMode: dataOrigin,
    currency: row.currency, accountTimezone: account.timezone, units, reportGrain: normalizedLevel,
    attributionSettings, breakdowns: [...breakdowns], attributionState: 'UNKNOWN',
    nonAdditiveMetrics: ['reach', 'frequency'], allowCrossLevelSummation: false,
  };
  const provenance: Record<string, unknown> = {
    via: 'adaptive-ads-native-dispatcher', routeId: input.route.routeId, executionMode: input.executionMode,
    attributionState: 'UNKNOWN', campaignId: row.campaignId,
    ...(row.parentEntityId ? { parentEntityId: row.parentEntityId } : {}),
    ...(row.campaignName ? { campaignName: row.campaignName } : {}),
    ...(row.adsetName ? { adsetName: row.adsetName } : {}),
    ...(row.adName ? { adName: row.adName } : {}),
    ...(row.campaignStatus ? { campaignStatus: row.campaignStatus } : {}),
    ...(row.campaignFamily ? { campaignFamily: row.campaignFamily } : {}),
    ...(row.objective ? { objective: row.objective } : {}),
  };
  const deliveryDigest = stableHash({ dimensions, metrics, contextDigest, provenance }).slice(0, 24);
  const nativeDeliveryId = `native-ads:${input.route.provider}:${input.connectionId}:${nativeResourceId}:${row.dateStart}:${row.dateStop}:${deliveryDigest}`;
  return {
    obs: {
      workspaceId: input.actor.workspaceId, connectionId: input.connectionId, provider: input.route.provider as NativeAdsProvider,
      credentialVersion: input.credentialVersion ?? 1, nativeResourceId, advertiserScope: account.id,
      periodStart: row.dateStart, periodEnd: row.dateStop, accountTimezone: account.timezone,
      currency: row.currency, units, queryShape, dimensions, metrics, contextDigest, completeness: 'complete',
      dataOrigin,
    },
    nativeDeliveryId,
    provenance,
  };
}

function toMetaLevel(raw: string): AdsMetadataEntityLevel | null {
  const v = raw.trim().toLowerCase();
  if (v === 'account') return 'account';
  if (v === 'campaign' || v === 'campaigns') return 'campaign';
  if (v === 'adset' || v === 'adsets' || v === 'ad_set') return 'ad_set';
  if (v === 'adgroup' || v === 'adgroups' || v === 'ad_group') return 'adgroup';
  if (v === 'ad' || v === 'ads') return 'ad';
  if (v === 'creative' || v === 'adcreatives' || v === 'creatives') return 'creative';
  return null;
}

function cleanMetaField(v: unknown, max = 160): string | null {
  const s = cleanText(v, max);
  return s && s !== '__UNKNOWN__' ? s : null;
}

export async function upsertAdaptiveHierarchyMetadata(
  store: AdsReportingStore | null | undefined,
  params: {
    readonly workspaceId: string;
    readonly provider: NativeAdsProvider;
    readonly advertiserScope: string;
    readonly kind: string;
    readonly entityId: string;
    readonly fields: Record<string, unknown>;
    readonly observedAtIso: string;
  },
): Promise<void> {
  if (!store?.upsertEntityMetadata) return;
  const level = toMetaLevel(params.kind);
  if (!level) return;
  const f = params.fields;
  const segment = level === 'ad_set' ? 'adsets' : level === 'adgroup' ? 'adgroups' : level === 'ad' ? 'ads' : level === 'creative' ? 'adcreatives' : 'campaigns';
  const nativeResourceId = level === 'account'
    ? params.advertiserScope
    : params.provider === 'meta-ads'
      ? `${params.advertiserScope}/${segment}/${params.entityId}`
      : `advertisers/${params.advertiserScope}/${segment}/${params.entityId}`;
  const entry: AdsEntityMetadataInput = {
    workspaceId: params.workspaceId,
    provider: params.provider,
    advertiserScope: params.advertiserScope,
    entityLevel: level,
    entityId: params.entityId,
    nativeResourceId,
    parentEntityId: cleanMetaField(f.parentEntityId ?? f.campaignId),
    campaignId: cleanMetaField(f.campaignId) ?? (level === 'campaign' ? params.entityId : null),
    entityName: cleanMetaField(f.campaignName ?? f.adsetName ?? f.adgroupName ?? f.adName ?? f.accountName ?? f.name),
    status: cleanMetaField(f.campaignStatus ?? f.accountStatus ?? f.status, 64),
    objective: cleanMetaField(f.objective, 96),
    campaignType: cleanMetaField(f.campaignFamily ?? f.campaignType, 96),
    currency: cleanMetaField(f.currency, 16),
    accountTimezone: cleanMetaField(f.timezone, 64),
    sourceUpdatedAt: params.observedAtIso,
  };
  try { await store.upsertEntityMetadata([entry]); } catch { /* best-effort metadata cache */ }
}

export async function persistCanonicalRow(
  store: AdsReportingStore,
  obs: AdsReportingObservationInput,
  nativeDeliveryId: string,
  provenance: Record<string, unknown>,
): Promise<void> {
  if (store.admitReportingRow) {
    await store.admitReportingRow(obs, nativeDeliveryId, provenance);
  } else {
    const existing = await store.record(obs);
    const del = await store.recordDelivery(existing.id, obs.workspaceId, nativeDeliveryId, provenance);
    if (!del.duplicate) await store.revise(existing.id, obs.metrics, obs.contextDigest);
  }
  if (store.upsertEntityMetadata) {
    const level = toMetaLevel(String(obs.dimensions.entityLevel ?? 'campaign')) ?? 'campaign';
    const entityId = obs.nativeResourceId.split('/').pop() || obs.nativeResourceId;
    const entityName = level === 'ad_set' || level === 'adgroup'
      ? cleanMetaField(provenance.adsetName)
      : level === 'ad'
        ? cleanMetaField(provenance.adName)
        : cleanMetaField(provenance.campaignName);
    const status = cleanMetaField(provenance.campaignStatus, 64);
    const objective = cleanMetaField(provenance.objective, 96);
    const campaignType = cleanMetaField(provenance.campaignFamily ?? provenance.campaignType, 96);
    if (entityName || status || objective || campaignType) {
      try {
        await store.upsertEntityMetadata([{
          workspaceId: obs.workspaceId, provider: obs.provider, advertiserScope: obs.advertiserScope,
          entityLevel: level, entityId, nativeResourceId: obs.nativeResourceId,
          parentEntityId: cleanMetaField(obs.dimensions.parentEntityId ?? provenance.parentEntityId),
          campaignId: cleanMetaField(provenance.campaignId) ?? (level === 'campaign' ? entityId : null),
          entityName, status, objective, campaignType, currency: obs.currency, accountTimezone: obs.accountTimezone,
        }]);
      } catch { /* best-effort metadata cache */ }
    }
  }
}
