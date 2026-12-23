/**
 * Strict Ads Reporting Row Classifier & Parser (§4-§5, §8).
 *
 * Truthfully separates:
 * - `valid_reporting`: valid typed reporting observation ready for AdsReportingStore
 * - `malformed_reporting`: row with reporting intent (metrics/date/currency fields)
 *   that fails required ID, ISO day, ISO 3-letter currency, or finite non-negative metric checks
 * - `discovery_preview`: pure campaign discovery metadata (no reporting metric/period fields)
 */

import { createHash } from 'node:crypto';
import type { AdsReportingObservationInput, AdsReportingProvider } from '../../ports/ads-reporting';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';

export interface AdsRowParseContext {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: string;
  readonly provider: AdsReportingProvider;
  readonly advertiserScope: string;
  readonly credentialVersion: number;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly accountCurrency?: string | null;
  readonly accountTimezone?: string | null;
  readonly attributionContext?: string | Record<string, unknown> | null;
  readonly queryShape: string;
}

export interface ParsedReportingRow {
  readonly input: AdsReportingObservationInput;
  readonly nativeDeliveryId: string;
  readonly provenance: Record<string, unknown>;
}

export type ClassifiedAdsRow =
  | { readonly kind: 'valid_reporting'; readonly parsed: ParsedReportingRow }
  | { readonly kind: 'malformed_reporting'; readonly reason: string }
  | { readonly kind: 'discovery_preview' };

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const CURRENCY_RE = /^[A-Z]{3}$/u;
const SAFE_ID_RE = /^[A-Za-z0-9._:/-]{1,160}$/u;

const META_METRIC_KEYS = [
  'impressions', 'clicks', 'inline_link_clicks', 'outbound_clicks', 'spend', 'reach', 'frequency',
  'cpc', 'cpm', 'ctr', 'leads', 'messaging_started', 'conversions', 'conversion_value', 'video_views', 'engagements',
] as const;
const GOOGLE_METRIC_KEYS = ['impressions', 'clicks', 'costMicros', 'cost_micros', 'conversions', 'conversionsValue', 'conversions_value', 'ctr', 'averageCpc'] as const;
const TIKTOK_METRIC_KEYS = [
  'impressions', 'clicks', 'spend', 'reach', 'frequency', 'conversion', 'conversions', 'cost_per_conversion',
  'total_complete_payment_value', 'cpc', 'cpm', 'ctr',
  'video_play_actions', 'video_watched_2s', 'video_watched_6s', 'video_views_p100', 'likes', 'comments', 'shares',
] as const;
const TIKTOK_STRING_METADATA_KEYS: ReadonlySet<string> = new Set(['campaign_name', 'currency']);

function extractMetaActionNumeric(list: unknown, allowedTypes: ReadonlySet<string>): number | null {
  if (!Array.isArray(list)) return null;
  let total = 0;
  let found = false;
  for (const entry of list) {
    if (!isRecord(entry) || typeof entry.action_type !== 'string') continue;
    if (!allowedTypes.has(entry.action_type)) continue;
    const val = parseFiniteMetric(entry.value);
    if (val !== null) { total += val; found = true; }
  }
  return found ? total : null;
}

const META_LEAD_ACTIONS = new Set(['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead']);
const META_MESSAGING_ACTIONS = new Set(['onsite_conversion.messaging_conversation_started_7d', 'onsite_conversion.messaging_first_reply']);
const META_CONVERSION_ACTIONS = new Set(['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']);
const META_ENGAGEMENT_ACTIONS = new Set(['post_engagement', 'page_engagement']);
const META_VIDEO_ACTIONS = new Set(['video_view']);

const META_INTENT_KEYS = ['date_start', 'date_stop', 'account_currency', 'currency', 'metrics', ...META_METRIC_KEYS] as const;
const GOOGLE_INTENT_KEYS = ['metrics', 'segments', 'date', 'periodStart', 'periodEnd', 'currency', ...GOOGLE_METRIC_KEYS] as const;
const TIKTOK_INTENT_KEYS = [
  'metrics', 'dimensions', 'stat_time_day', 'periodStart', 'periodEnd', 'start_date', 'end_date', 'currency', ...TIKTOK_METRIC_KEYS,
] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const hasAnyDefinedKey = (obj: Record<string, unknown>, keys: readonly string[]): boolean =>
  keys.some((k) => Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined);

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) out[key] = canonicalize(value[key]);
  }
  return out;
}

function validIsoDay(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim().slice(0, 10);
  if (!ISO_DAY_RE.test(candidate)) return null;
  const ms = Date.parse(`${candidate}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === candidate ? candidate : null;
}

function validCurrency(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  return CURRENCY_RE.test(upper) ? upper : null;
}

function validId(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return String(raw);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return SAFE_ID_RE.test(trimmed) ? trimmed : null;
}

function safeDisplayText(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

function parseFiniteMetric(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function stripTikTokMetricMetadata(source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (TIKTOK_STRING_METADATA_KEYS.has(key) && (typeof value === 'string' || value === null || value === undefined)) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

/**
 * Strictly extracts non-negative finite metrics.
 * Returns `null` if ANY present metric value is negative, NaN, Infinity, or non-numeric,
 * or if no valid metrics are present.
 */
function extractStrictMetrics(
  source: Record<string, unknown>,
  keys: readonly string[],
  validateAllNestedKeys: boolean,
): Record<string, number> | null {
  const out: Record<string, number> = {};
  const keySet = new Set(keys);
  if (validateAllNestedKeys) {
    for (const k of Object.keys(source)) {
      if (source[k] === undefined || source[k] === null) continue;
      if (parseFiniteMetric(source[k]) === null) return null;
    }
  }
  for (const key of keySet) {
    if (source[key] === undefined || source[key] === null) continue;
    const value = parseFiniteMetric(source[key]);
    if (value === null) return null;
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function resolveTimezone(rowTz: unknown, accountTz: string | null | undefined): string {
  for (const candidate of [rowTz, accountTz]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0 && candidate.trim().length <= 64 && !/[\x00-\x1f\x7f]/.test(candidate)) {
      return candidate.trim();
    }
  }
  return 'UNKNOWN';
}

function resolveAttributionContext(
  rawRow: Record<string, unknown>,
  fallback: string | Record<string, unknown> | null | undefined,
): string | Record<string, unknown> | null {
  const candidate = rawRow.attribution_setting ?? rawRow.attributionContext ?? rawRow.attribution_window ?? fallback;
  if (typeof candidate === 'string') return safeDisplayText(candidate, 128);
  if (isRecord(candidate)) return canonicalize(candidate) as Record<string, unknown>;
  return null;
}

function buildDeliveryId(
  connectorId: string,
  connectionId: string,
  nativeResourceId: string,
  periodStart: string,
  periodEnd: string,
  payload: Record<string, unknown>,
): string {
  const digest = createHash('sha256').update(JSON.stringify(canonicalize(payload)), 'utf8').digest('hex').slice(0, 24);
  return `uif-ads:${connectorId}:${connectionId}:${nativeResourceId}:${periodStart}:${periodEnd}:${digest}`;
}

export function hasReportingIntent(provider: AdsReportingProvider, rawRow: Record<string, unknown>): boolean {
  if (provider === 'meta-ads') return hasAnyDefinedKey(rawRow, META_INTENT_KEYS);
  if (provider === 'google-ads') {
    if (hasAnyDefinedKey(rawRow, GOOGLE_INTENT_KEYS)) return true;
    const customer = isRecord(rawRow.customer) ? rawRow.customer : null;
    return Boolean(customer && (customer.currencyCode !== undefined || customer.currency_code !== undefined));
  }
  return hasAnyDefinedKey(rawRow, TIKTOK_INTENT_KEYS);
}

function normalizeParsedEntityLevel(raw: unknown): 'account' | 'campaign' | 'ad_set' | 'adgroup' | 'ad' | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (v === 'account') return 'account';
  if (v === 'campaign') return 'campaign';
  if (v === 'ad_set' || v === 'adset') return 'ad_set';
  if (v === 'adgroup' || v === 'ad_group') return 'adgroup';
  if (v === 'ad') return 'ad';
  return null;
}

export function classifyAdsRow(ctx: AdsRowParseContext, rawRow: unknown): ClassifiedAdsRow {
  if (!isRecord(rawRow)) {
    return { kind: 'malformed_reporting', reason: 'row_not_object' };
  }
  if (!hasReportingIntent(ctx.provider, rawRow)) {
    return { kind: 'discovery_preview' };
  }

  let nativeResourceId: string | null = null;
  let entityLevel: 'account' | 'campaign' | 'ad_set' | 'adgroup' | 'ad' = 'campaign';
  let parentEntityId: string | null = null;
  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  let currency: string | null = null;
  let units = 'provider-native';
  let metrics: Record<string, number> | null = null;
  let rowTimezone: unknown = null;
  let campaignId: string | null = null;
  let campaignName: string | null = null;
  let campaignStatus: string | null = null;
  let objective: string | null = null;
  let campaignType: string | null = null;
  let adsetId: string | null = null;
  let adsetName: string | null = null;
  let adId: string | null = null;
  let adName: string | null = null;
  let creativeId: string | null = null;

  if (ctx.provider === 'meta-ads') {
    campaignId = validId(rawRow.campaign_id);
    adsetId = validId(rawRow.adset_id);
    adId = validId(rawRow.ad_id);
    const explicitLevel = normalizeParsedEntityLevel(rawRow.entityLevel ?? rawRow.entity_level);
    entityLevel = explicitLevel ?? 'campaign';
    const explicitParent = validId(rawRow.parentEntityId ?? rawRow.parent_entity_id);
    if (entityLevel === 'ad') {
      if (!adId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
      nativeResourceId = `${ctx.advertiserScope}/ads/${adId}`;
      parentEntityId = explicitParent ?? adsetId ?? campaignId;
    } else if (entityLevel === 'ad_set' || entityLevel === 'adgroup') {
      if (!adsetId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
      entityLevel = 'ad_set';
      nativeResourceId = `${ctx.advertiserScope}/adsets/${adsetId}`;
      parentEntityId = explicitParent ?? campaignId;
    } else if (entityLevel === 'account') {
      nativeResourceId = ctx.advertiserScope;
      parentEntityId = explicitParent;
    } else {
      if (!campaignId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
      nativeResourceId = `${ctx.advertiserScope}/campaigns/${campaignId}`;
      parentEntityId = explicitParent;
    }
    periodStart = validIsoDay(rawRow.date_start);
    periodEnd = validIsoDay(rawRow.date_stop ?? rawRow.date_start);
    currency = validCurrency(rawRow.account_currency ?? rawRow.currency ?? ctx.accountCurrency);
    const metricSource = isRecord(rawRow.metrics) ? rawRow.metrics : rawRow;
    metrics = extractStrictMetrics(metricSource, META_METRIC_KEYS, isRecord(rawRow.metrics));
    if (metrics) {
      const leads = extractMetaActionNumeric(rawRow.actions, META_LEAD_ACTIONS);
      const messaging = extractMetaActionNumeric(rawRow.actions, META_MESSAGING_ACTIONS);
      const conversions = extractMetaActionNumeric(rawRow.actions, META_CONVERSION_ACTIONS);
      const engagements = extractMetaActionNumeric(rawRow.actions, META_ENGAGEMENT_ACTIONS);
      const videoViews = extractMetaActionNumeric(rawRow.video_play_actions ?? rawRow.actions, META_VIDEO_ACTIONS);
      const conversionValue = extractMetaActionNumeric(rawRow.action_values, META_CONVERSION_ACTIONS);
      if (leads !== null && metrics.leads === undefined) metrics.leads = leads;
      if (messaging !== null && metrics.messaging_started === undefined) metrics.messaging_started = messaging;
      if (conversions !== null && metrics.conversions === undefined) metrics.conversions = conversions;
      if (engagements !== null && metrics.engagements === undefined) metrics.engagements = engagements;
      if (videoViews !== null && metrics.video_views === undefined) metrics.video_views = videoViews;
      if (conversionValue !== null && metrics.conversion_value === undefined) metrics.conversion_value = conversionValue;
    }
    rowTimezone = rawRow.account_timezone ?? rawRow.timezone;
    units = 'meta-standard';
    campaignName = safeDisplayText(rawRow.campaign_name, 128);
    campaignStatus = safeDisplayText(rawRow.campaign_status ?? rawRow.effective_status, 32);
    objective = safeDisplayText(rawRow.objective, 64);
    adsetName = safeDisplayText(rawRow.adset_name, 128);
    adName = safeDisplayText(rawRow.ad_name, 128);
    creativeId = validId(rawRow.creative_id ?? (isRecord(rawRow.creative) ? rawRow.creative.id : undefined));
  } else if (ctx.provider === 'google-ads') {
    const campaign = isRecord(rawRow.campaign) ? rawRow.campaign : null;
    const segments = isRecord(rawRow.segments) ? rawRow.segments : null;
    const customer = isRecord(rawRow.customer) ? rawRow.customer : null;
    const rawMetrics = isRecord(rawRow.metrics) ? rawRow.metrics : null;
    campaignId = validId(campaign?.id ?? rawRow.campaignId);
    if (!campaignId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
    if (!rawMetrics) return { kind: 'malformed_reporting', reason: 'invalid_metrics' };
    entityLevel = normalizeParsedEntityLevel(rawRow.entityLevel ?? rawRow.entity_level) ?? 'campaign';
    parentEntityId = validId(rawRow.parentEntityId ?? rawRow.parent_entity_id);
    const segDate = validIsoDay(segments?.date ?? rawRow.date);
    periodStart = validIsoDay(rawRow.periodStart) ?? segDate;
    periodEnd = validIsoDay(rawRow.periodEnd) ?? segDate;
    currency = validCurrency(customer?.currencyCode ?? customer?.currency_code ?? rawRow.currency ?? ctx.accountCurrency);
    metrics = extractStrictMetrics(rawMetrics, GOOGLE_METRIC_KEYS, true);
    rowTimezone = customer?.timeZone ?? customer?.time_zone ?? rawRow.accountTimezone;
    nativeResourceId = `customers/${ctx.advertiserScope}/campaigns/${campaignId}`;
    units = metrics && ('costMicros' in metrics || 'cost_micros' in metrics) ? 'cost_micros' : 'google-ads-standard';
    campaignName = safeDisplayText(campaign?.name, 128);
    campaignStatus = safeDisplayText(campaign?.status, 32);
  } else {
    const dimObj = isRecord(rawRow.dimensions) ? rawRow.dimensions : rawRow;
    const hasNestedMetrics = Object.prototype.hasOwnProperty.call(rawRow, 'metrics') && rawRow.metrics !== undefined;
    if (hasNestedMetrics && !isRecord(rawRow.metrics)) {
      return { kind: 'malformed_reporting', reason: 'invalid_metrics' };
    }
    const metricCampaignName = isRecord(rawRow.metrics) ? rawRow.metrics.campaign_name : undefined;
    const metricCurrency = isRecord(rawRow.metrics) ? rawRow.metrics.currency : undefined;
    const numericMetricObj = isRecord(rawRow.metrics) ? stripTikTokMetricMetadata(rawRow.metrics) : rawRow;
    campaignId = validId(dimObj.campaign_id ?? rawRow.campaign_id);
    adsetId = validId(dimObj.adgroup_id ?? rawRow.adgroup_id);
    adId = validId(dimObj.ad_id ?? rawRow.ad_id);
    const explicitLevel = normalizeParsedEntityLevel(dimObj.entityLevel ?? rawRow.entityLevel ?? rawRow.entity_level);
    entityLevel = explicitLevel ?? 'campaign';
    const explicitParent = validId(dimObj.parentEntityId ?? rawRow.parentEntityId ?? rawRow.parent_entity_id);
    if (entityLevel === 'ad') {
      if (!adId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
      nativeResourceId = `advertisers/${ctx.advertiserScope}/ads/${adId}`;
      parentEntityId = explicitParent ?? adsetId ?? campaignId;
    } else if (entityLevel === 'adgroup' || entityLevel === 'ad_set') {
      if (!adsetId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
      entityLevel = 'adgroup';
      nativeResourceId = `advertisers/${ctx.advertiserScope}/adgroups/${adsetId}`;
      parentEntityId = explicitParent ?? campaignId;
    } else {
      if (!campaignId) return { kind: 'malformed_reporting', reason: 'invalid_native_resource_id' };
      nativeResourceId = `advertisers/${ctx.advertiserScope}/campaigns/${campaignId}`;
      parentEntityId = explicitParent;
    }
    const statDay = validIsoDay(dimObj.stat_time_day ?? rawRow.stat_time_day);
    periodStart = validIsoDay(rawRow.periodStart ?? rawRow.start_date) ?? statDay;
    periodEnd = validIsoDay(rawRow.periodEnd ?? rawRow.end_date) ?? statDay;
    currency = validCurrency(rawRow.currency ?? dimObj.currency ?? metricCurrency ?? ctx.accountCurrency);
    metrics = extractStrictMetrics(numericMetricObj, TIKTOK_METRIC_KEYS, isRecord(rawRow.metrics));
    rowTimezone = rawRow.account_timezone ?? rawRow.timezone ?? dimObj.timezone;
    units = 'tiktok-standard';
    campaignName = safeDisplayText(dimObj.campaign_name ?? metricCampaignName ?? rawRow.campaign_name, 128);
    campaignStatus = safeDisplayText(dimObj.campaign_status ?? rawRow.campaign_status, 32);
    objective = safeDisplayText(dimObj.objective ?? dimObj.objective_type ?? rawRow.objective ?? rawRow.objective_type, 64);
    campaignType = safeDisplayText(dimObj.campaign_type ?? rawRow.campaign_type, 64);
    adsetName = safeDisplayText(dimObj.adgroup_name ?? rawRow.adgroup_name, 128);
    adName = safeDisplayText(dimObj.ad_name ?? rawRow.ad_name, 128);
  }

  if (!periodStart || !periodEnd || periodEnd < periodStart) {
    return { kind: 'malformed_reporting', reason: 'invalid_period' };
  }
  if (!currency) return { kind: 'malformed_reporting', reason: 'invalid_currency' };
  if (!metrics) return { kind: 'malformed_reporting', reason: 'invalid_metrics' };

  const accountTimezone = resolveTimezone(rowTimezone, ctx.accountTimezone);
  const attributionContext = resolveAttributionContext(rawRow, ctx.attributionContext);
  // Keep dimensions strictly stable for campaign-rename deduplication (§5); mutable display/hierarchy metadata belongs in provenance.
  const dimensions: Record<string, unknown> = {
    entityLevel,
    nativeResourceId,
    ...(parentEntityId ? { parentEntityId } : {}),
  };
  const contextDigest: Record<string, unknown> = {
    connectorId: ctx.connectorId,
    executionMode: ctx.executionMode,
    currency,
    accountTimezone,
    units,
    attributionState: 'UNKNOWN',
    ...(attributionContext !== null ? { attributionContext } : {}),
  };

  const input: AdsReportingObservationInput = {
    workspaceId: ctx.workspaceId,
    connectionId: ctx.connectionId,
    provider: ctx.provider,
    credentialVersion: ctx.credentialVersion,
    nativeResourceId,
    advertiserScope: ctx.advertiserScope,
    periodStart,
    periodEnd,
    accountTimezone,
    currency,
    units,
    queryShape: ctx.queryShape,
    dimensions,
    metrics,
    contextDigest,
    completeness: 'unknown',
    dataOrigin: ctx.executionMode === 'live' ? 'live' : 'synthetic',
  };

  const provenance: Record<string, unknown> = {
    via: 'uif-ads-connector-bridge',
    connectorId: ctx.connectorId,
    executionMode: ctx.executionMode,
    attributionState: 'UNKNOWN',
    ...(parentEntityId ? { parentEntityId } : {}),
    ...(campaignId ? { campaignId } : {}),
    ...(campaignName ? { campaignName } : {}),
    ...(campaignStatus ? { campaignStatus } : {}),
    ...(objective ? { objective } : {}),
    ...(campaignType ? { campaignType } : {}),
    ...(adsetId ? { adsetId } : {}),
    ...(adsetName ? { adsetName } : {}),
    ...(adId ? { adId } : {}),
    ...(adName ? { adName } : {}),
    ...(creativeId ? { creativeId } : {}),
  };

  const nativeDeliveryId = buildDeliveryId(ctx.connectorId, ctx.connectionId, nativeResourceId, periodStart, periodEnd, {
    dimensions,
    metrics,
    contextDigest,
    provenance,
  });
  return { kind: 'valid_reporting', parsed: { input, nativeDeliveryId, provenance } };
}
