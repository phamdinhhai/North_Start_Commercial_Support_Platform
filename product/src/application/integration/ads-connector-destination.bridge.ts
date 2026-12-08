/**
 * Ads Destination Convergence Bridge (§4 / W8-A2).
 *
 * Bridges all 6 UIF Ads Connectors (`meta-ads-oauth`, `meta-system-user-token`,
 * `google-ads-oauth`, `google-ads-mcp`, `google-ads-service-account`,
 * `tiktok-ads-oauth`) to the existing canonical `AdsReportingStore` without
 * creating synthetic credentials, competing tables, or fabricated metrics.
 *
 * Strictly separates:
 * - Campaign discovery metadata -> `acquisition_preview` / `fetch_only` (0 persisted)
 * - Typed reporting observations (real period + currency + metrics) -> durable
 *   `AdsReportingStore` persistence + post-persistence checkpoint watermark advancement.
 */

import { createHash } from 'node:crypto';
import type {
  AdsReportingObservationInput,
  AdsReportingProvider,
  AdsReportingStore,
} from '../../ports/ads-reporting';
import type { ConnectorCheckpointStorePort } from '../../ports/connector-destination';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import {
  canAdvanceSyncCheckpoint,
  classifyConnectorSyncOutcome,
  type ConnectorSyncOutcome,
} from './connector-sync-outcome';

export type SupportedAdsConnectorId =
  | 'meta-ads-oauth'
  | 'meta-system-user-token'
  | 'google-ads-oauth'
  | 'google-ads-mcp'
  | 'google-ads-service-account'
  | 'tiktok-ads-oauth';

export interface AdsBridgePersistInput {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly connectorId: SupportedAdsConnectorId;
  readonly provider: AdsReportingProvider;
  readonly advertiserScope: string;
  readonly credentialVersion: number;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly rows: readonly unknown[];
  readonly accountCurrency?: string | null;
  readonly accountTimezone?: string | null;
  readonly queryShape: string;
  readonly syncedAt: string;
}

export interface AdsBridgePersistResult {
  readonly recordsFetched: number;
  readonly reportingRowsDetected: number;
  readonly recordsPersisted: number;
  readonly newlyAdmitted: number;
  readonly duplicates: number;
  readonly failedRecords: number;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
  readonly checkpointAdvanced: boolean;
  readonly destinationConfigured: boolean;
  readonly mode: 'reporting_observations' | 'campaign_discovery_preview' | 'unconfigured_destination' | 'empty';
}

interface ParsedReportingRow {
  readonly input: AdsReportingObservationInput;
  readonly nativeDeliveryId: string;
  readonly provenance: Record<string, unknown>;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;
const CURRENCY_RE = /^[A-Z]{3}$/u;
const SAFE_ID_RE = /^[A-Za-z0-9._:/-]{1,160}$/u;
const META_METRIC_KEYS = ['impressions', 'clicks', 'spend', 'reach', 'cpc', 'cpm', 'ctr'] as const;
const GOOGLE_METRIC_KEYS = ['impressions', 'clicks', 'costMicros', 'cost_micros', 'conversions', 'ctr', 'averageCpc'] as const;
const TIKTOK_METRIC_KEYS = ['impressions', 'clicks', 'spend', 'conversion', 'conversions', 'cpc', 'cpm', 'ctr'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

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

function parseFiniteMetric(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function extractMetrics(source: Record<string, unknown>, keys: readonly string[]): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const key of keys) {
    if (source[key] === undefined || source[key] === null) continue;
    const value = parseFiniteMetric(source[key]);
    if (value !== null) out[key] = value;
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

function buildDeliveryId(
  connectorId: string,
  connectionId: string,
  nativeResourceId: string,
  periodStart: string,
  periodEnd: string,
  dimensions: Record<string, unknown>,
  metrics: Record<string, unknown>,
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify({ dimensions, metrics }), 'utf8')
    .digest('hex')
    .slice(0, 20);
  return `uif-ads:${connectorId}:${connectionId}:${nativeResourceId}:${periodStart}:${periodEnd}:${digest}`;
}

function parseReportingRow(ctx: AdsBridgePersistInput, rawRow: unknown): ParsedReportingRow | null {
  if (!isRecord(rawRow)) return null;

  let nativeResourceId: string | null = null;
  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  let currency: string | null = null;
  let units = 'provider-native';
  let dimensions: Record<string, unknown> = {};
  let metrics: Record<string, number> | null = null;
  let rowTimezone: unknown = null;

  if (ctx.provider === 'meta-ads') {
    const campaignId = validId(rawRow.campaign_id);
    if (!campaignId) return null;
    periodStart = validIsoDay(rawRow.date_start);
    periodEnd = validIsoDay(rawRow.date_stop ?? rawRow.date_start);
    currency = validCurrency(rawRow.account_currency ?? rawRow.currency ?? ctx.accountCurrency);
    metrics = extractMetrics(rawRow, META_METRIC_KEYS);
    rowTimezone = rawRow.account_timezone ?? rawRow.timezone;
    nativeResourceId = `${ctx.advertiserScope}/campaigns/${campaignId}`;
    units = 'meta-standard';
    dimensions = {
      campaignId,
      ...(typeof rawRow.campaign_name === 'string' ? { campaignName: rawRow.campaign_name.slice(0, 128) } : {}),
    };
  } else if (ctx.provider === 'google-ads') {
    const campaign = isRecord(rawRow.campaign) ? rawRow.campaign : null;
    const segments = isRecord(rawRow.segments) ? rawRow.segments : null;
    const customer = isRecord(rawRow.customer) ? rawRow.customer : null;
    const rawMetrics = isRecord(rawRow.metrics) ? rawRow.metrics : null;
    const campaignId = validId(campaign?.id ?? rawRow.campaignId);
    if (!campaignId || !rawMetrics) return null;
    const segDate = validIsoDay(segments?.date ?? rawRow.date);
    periodStart = validIsoDay(rawRow.periodStart) ?? segDate;
    periodEnd = validIsoDay(rawRow.periodEnd) ?? segDate;
    currency = validCurrency(customer?.currencyCode ?? customer?.currency_code ?? rawRow.currency ?? ctx.accountCurrency);
    metrics = extractMetrics(rawMetrics, GOOGLE_METRIC_KEYS);
    rowTimezone = customer?.timeZone ?? customer?.time_zone ?? rawRow.accountTimezone;
    nativeResourceId = `customers/${ctx.advertiserScope}/campaigns/${campaignId}`;
    units = metrics && ('costMicros' in metrics || 'cost_micros' in metrics) ? 'cost_micros' : 'google-ads-standard';
    dimensions = {
      campaignId,
      ...(typeof campaign?.name === 'string' ? { campaignName: campaign.name.slice(0, 128) } : {}),
      ...(typeof campaign?.status === 'string' ? { campaignStatus: campaign.status.slice(0, 32) } : {}),
    };
  } else {
    const dimObj = isRecord(rawRow.dimensions) ? rawRow.dimensions : rawRow;
    const metricObj = isRecord(rawRow.metrics) ? rawRow.metrics : rawRow;
    const campaignId = validId(dimObj.campaign_id ?? rawRow.campaign_id);
    if (!campaignId) return null;
    const statDay = validIsoDay(dimObj.stat_time_day ?? rawRow.stat_time_day);
    periodStart = validIsoDay(rawRow.periodStart ?? rawRow.start_date) ?? statDay;
    periodEnd = validIsoDay(rawRow.periodEnd ?? rawRow.end_date) ?? statDay;
    currency = validCurrency(rawRow.currency ?? dimObj.currency ?? ctx.accountCurrency);
    metrics = extractMetrics(metricObj, TIKTOK_METRIC_KEYS);
    rowTimezone = rawRow.account_timezone ?? rawRow.timezone;
    nativeResourceId = `advertisers/${ctx.advertiserScope}/campaigns/${campaignId}`;
    units = 'tiktok-standard';
    dimensions = {
      campaignId,
      ...(typeof (dimObj.campaign_name ?? rawRow.campaign_name) === 'string'
        ? { campaignName: String(dimObj.campaign_name ?? rawRow.campaign_name).slice(0, 128) }
        : {}),
    };
  }

  if (!nativeResourceId || !periodStart || !periodEnd || periodEnd < periodStart || !currency || !metrics) {
    return null;
  }

  const input: AdsReportingObservationInput = {
    workspaceId: ctx.workspaceId,
    connectionId: ctx.connectionId,
    provider: ctx.provider,
    credentialVersion: ctx.credentialVersion,
    nativeResourceId,
    advertiserScope: ctx.advertiserScope,
    periodStart,
    periodEnd,
    accountTimezone: resolveTimezone(rowTimezone, ctx.accountTimezone),
    currency,
    units,
    queryShape: ctx.queryShape,
    dimensions,
    metrics,
    contextDigest: {
      connectorId: ctx.connectorId,
      executionMode: ctx.executionMode,
      credentialVersion: ctx.credentialVersion,
      attributionState: 'UNKNOWN',
    },
    completeness: 'unknown',
  };

  const nativeDeliveryId = buildDeliveryId(
    ctx.connectorId,
    ctx.connectionId,
    nativeResourceId,
    periodStart,
    periodEnd,
    dimensions,
    metrics,
  );
  const provenance = {
    via: 'uif-ads-connector-bridge',
    connectorId: ctx.connectorId,
    executionMode: ctx.executionMode,
    attributionState: 'UNKNOWN',
  };
  return { input, nativeDeliveryId, provenance };
}

function isAuthFenceError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return msg.includes('CREDENTIAL_FENCE_CONFLICT') || msg.includes('BINDING_NOT_FOUND') || msg.includes('CREDENTIAL_REVOKED');
}

export class AdsConnectorDestinationBridge {
  constructor(
    private readonly store: AdsReportingStore | null = null,
    private readonly checkpoints: ConnectorCheckpointStorePort | null = null,
  ) {}

  async readCheckpointWatermark(
    workspaceId: string,
    connectionId: string,
    connectorId: SupportedAdsConnectorId,
    advertiserScope: string,
  ): Promise<string | null> {
    if (!this.checkpoints) return null;
    const cp = await this.checkpoints.getCheckpoint({
      workspaceId,
      connectionId,
      connectorId,
      resourceScope: advertiserScope,
    });
    return cp?.cursorWatermark ?? null;
  }

  async persistBatch(ctx: AdsBridgePersistInput): Promise<AdsBridgePersistResult> {
    const recordsFetched = ctx.rows.length;

    if (!this.store) {
      return {
        recordsFetched,
        reportingRowsDetected: 0,
        recordsPersisted: 0,
        newlyAdmitted: 0,
        duplicates: 0,
        failedRecords: 0,
        syncOutcome: classifyConnectorSyncOutcome({
          state: 'COMPLETED',
          destinationConfigured: false,
          recordsFetched,
          recordsPersisted: 0,
          newlyAdmitted: 0,
        }),
        cursorWatermark: null,
        checkpointAdvanced: false,
        destinationConfigured: false,
        mode: 'unconfigured_destination',
      };
    }

    if (recordsFetched === 0) {
      const prior = await this.readCheckpointWatermark(ctx.workspaceId, ctx.connectionId, ctx.connectorId, ctx.advertiserScope);
      return {
        recordsFetched: 0,
        reportingRowsDetected: 0,
        recordsPersisted: 0,
        newlyAdmitted: 0,
        duplicates: 0,
        failedRecords: 0,
        syncOutcome: 'empty_provider_result',
        cursorWatermark: prior,
        checkpointAdvanced: false,
        destinationConfigured: true,
        mode: 'empty',
      };
    }

    const parsedRows = ctx.rows
      .map((row) => parseReportingRow(ctx, row))
      .filter((row): row is ParsedReportingRow => row !== null);

    if (parsedRows.length === 0) {
      return {
        recordsFetched,
        reportingRowsDetected: 0,
        recordsPersisted: 0,
        newlyAdmitted: 0,
        duplicates: 0,
        failedRecords: 0,
        syncOutcome: classifyConnectorSyncOutcome({
          state: 'COMPLETED',
          destinationConfigured: true,
          previewOnly: true,
          recordsFetched,
          recordsPersisted: 0,
          newlyAdmitted: 0,
        }),
        cursorWatermark: null,
        checkpointAdvanced: false,
        destinationConfigured: true,
        mode: 'campaign_discovery_preview',
      };
    }

    let recordsPersisted = 0;
    let newlyAdmitted = 0;
    let duplicates = 0;
    let failedRecords = 0;
    let reauthRequired = false;
    let maxPeriodEnd: string | null = null;

    for (const parsed of parsedRows) {
      try {
        const observation = await this.store.record(parsed.input);
        const delivery = await this.store.recordDelivery(
          observation.id,
          parsed.input.workspaceId,
          parsed.nativeDeliveryId,
          parsed.provenance,
        );
        recordsPersisted += 1;
        if (delivery.duplicate) {
          duplicates += 1;
        } else {
          newlyAdmitted += 1;
        }
        if (maxPeriodEnd === null || parsed.input.periodEnd > maxPeriodEnd) {
          maxPeriodEnd = parsed.input.periodEnd;
        }
      } catch (error) {
        failedRecords += 1;
        if (isAuthFenceError(error)) {
          reauthRequired = true;
        }
      }
    }

    const syncOutcome = classifyConnectorSyncOutcome({
      state: reauthRequired ? 'REAUTHORIZATION_REQUIRED' : failedRecords > 0 && recordsPersisted > 0 ? 'PARTIAL' : 'COMPLETED',
      destinationConfigured: true,
      recordsFetched: parsedRows.length,
      recordsPersisted,
      newlyAdmitted,
      duplicates,
      failedRecords,
    });

    let cursorWatermark: string | null = null;
    let checkpointAdvanced = false;
    if (canAdvanceSyncCheckpoint(syncOutcome) && maxPeriodEnd !== null) {
      cursorWatermark = `${ctx.provider}:period:${maxPeriodEnd}`;
      if (this.checkpoints) {
        await this.checkpoints.advanceCheckpoint(
          {
            workspaceId: ctx.workspaceId,
            connectionId: ctx.connectionId,
            connectorId: ctx.connectorId,
            resourceScope: ctx.advertiserScope,
          },
          {
            cursorWatermark,
            recordsPersistedDelta: newlyAdmitted,
            syncOutcome,
            updatedAt: ctx.syncedAt,
          },
        );
        checkpointAdvanced = true;
      }
    }

    return {
      recordsFetched,
      reportingRowsDetected: parsedRows.length,
      recordsPersisted,
      newlyAdmitted,
      duplicates,
      failedRecords,
      syncOutcome,
      cursorWatermark,
      checkpointAdvanced,
      destinationConfigured: true,
      mode: 'reporting_observations',
    };
  }
}

export function formatAdsSyncNextAction(connectorLabel: string, result: AdsBridgePersistResult): string {
  if (!result.destinationConfigured) {
    return `Chỉ đọc/đếm (chưa lưu vào kho đích AdsReportingStore, recordsPersisted=0/${result.recordsFetched}, outcome=${result.syncOutcome}): đã đọc ${result.recordsFetched} bản ghi ${connectorLabel} (phân bổ MM-1 giữ nguyên UNKNOWN); độ đầy đủ là UNKNOWN.`;
  }
  if (result.mode === 'campaign_discovery_preview') {
    return `Khám phá chiến dịch chỉ đọc (chưa có dữ liệu báo cáo kỳ/tiền tệ/chỉ số để lưu vào AdsReportingStore, recordsPersisted=0/${result.recordsFetched}, outcome=${result.syncOutcome}): đã đọc ${result.recordsFetched} chiến dịch ${connectorLabel} (phân bổ MM-1 giữ nguyên UNKNOWN); độ đầy đủ là UNKNOWN.`;
  }
  if (result.syncOutcome === 'persisted_new_records') {
    return `Đã đồng bộ bền vững ${result.newlyAdmitted} bản ghi báo cáo mới (${result.duplicates} trùng, recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, outcome=${result.syncOutcome}) từ ${connectorLabel} vào AdsReportingStore (phân bổ MM-1 giữ nguyên UNKNOWN); độ đầy đủ là UNKNOWN.`;
  }
  if (result.syncOutcome === 'replayed_no_new_records') {
    return `Không có bản ghi báo cáo mới (${result.duplicates} bản ghi trùng đã được đối chiếu, recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, outcome=${result.syncOutcome}) từ ${connectorLabel}; phân bổ MM-1 giữ nguyên UNKNOWN.`;
  }
  if (result.syncOutcome === 'empty_provider_result') {
    return `Đã hoàn tất truy vấn ${connectorLabel} nhưng nhà cung cấp chưa trả về dòng báo cáo nào (outcome=${result.syncOutcome}); phân bổ MM-1 giữ nguyên UNKNOWN.`;
  }
  return `Đồng bộ ${connectorLabel} kết thúc với trạng thái ${result.syncOutcome} (recordsPersisted=${result.recordsPersisted}/${result.recordsFetched}, failed=${result.failedRecords}); phân bổ MM-1 giữ nguyên UNKNOWN.`;
}
