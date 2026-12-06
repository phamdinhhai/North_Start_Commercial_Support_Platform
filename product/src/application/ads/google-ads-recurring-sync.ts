import { createHash } from 'node:crypto';
import type { DurablePageRequest, SyncCheckpointStore, SyncLease } from '../../ports/durable-sync';
import type { AdsReportingObservationInput } from '../../ports/ads-reporting';
import type { ProviderReadCredentialFence } from '../../ports/provider-credentials';
import type { TransportResponse } from '../../ports/provider-transport';
import { SourceIntegrationError } from '../../ports/source-observation';
import { runDurableOfflineSync, type DurableSyncOptions } from '../durable-sync/offline-sync';
import type { GoogleAdsReportingRow } from './google-ads-reporting-ingest';

const CUSTOMER_ID = /^\d{10}$/u;
const CAMPAIGN_ID = /^[1-9]\d{0,18}$/u;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CURRENCY_CODE = /^[A-Z]{3}$/u;
const TIMEZONE = /^[A-Za-z0-9_+\-/]{1,64}$/u;
const CURSOR_TOKEN = /^[\x21-\x7e]{1,4096}$/u;
const INTEGER = /^(0|[1-9]\d{0,18})$/u;
const MAX_ROWS_PER_PAGE = 100;

export interface GoogleAdsRecurringPage {
  readonly records: readonly GoogleAdsReportingRow[];
  readonly nextCursor: string | null;
  readonly completeness: 'UNKNOWN';
  readonly credentialFence?: ProviderReadCredentialFence;
}

export interface GoogleAdsRecurringReader {
  readPage(
    input: { readonly pageToken?: string; readonly signal: AbortSignal; readonly lease: SyncLease },
  ): Promise<GoogleAdsRecurringPage>;
}

export interface GoogleAdsRecurringSyncTarget {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly streamId: string;
  readonly advertiserScope: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly accountTimezone: string;
  readonly queryShape: string;
  readonly credentialVersion: number;
  readonly credentialId?: string;
}

export interface GoogleAdsRecurringSyncObservation {
  readonly observation: AdsReportingObservationInput;
  readonly nativeDeliveryId: string;
}

export interface GoogleAdsRecurringSyncPorts {
  readonly reader: GoogleAdsRecurringReader;
  readonly store: SyncCheckpointStore<GoogleAdsRecurringSyncObservation>;
  readonly authorizeFetch: () => Promise<void>;
}

export type GoogleAdsRecurringSyncOptions = Omit<DurableSyncOptions, 'authorizeFetch'>;

function validCalendarDate(value: string): boolean {
  return CALENDAR_DATE.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function validMetric(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && INTEGER.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n);
}

function validTarget(target: GoogleAdsRecurringSyncTarget): boolean {
  return Boolean(target.workspaceId) && Boolean(target.connectionId) && Boolean(target.streamId)
    && CUSTOMER_ID.test(target.advertiserScope)
    && validCalendarDate(target.periodStart) && validCalendarDate(target.periodEnd) && target.periodStart <= target.periodEnd
    && TIMEZONE.test(target.accountTimezone)
    && typeof target.queryShape === 'string' && target.queryShape.length >= 1 && target.queryShape.length <= 2048
    && Number.isSafeInteger(target.credentialVersion) && target.credentialVersion >= 1;
}

function normalizeRow(
  target: GoogleAdsRecurringSyncTarget,
  row: GoogleAdsReportingRow,
  credentialVersion: number,
  credentialId: string | undefined,
): GoogleAdsRecurringSyncObservation | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  if (row.customerId !== target.advertiserScope || !CAMPAIGN_ID.test(row.campaignId)
      || typeof row.currencyCode !== 'string' || !CURRENCY_CODE.test(row.currencyCode)
      || !validMetric(row.impressions) || !validMetric(row.clicks) || !validMetric(row.costMicros)) {
    return null;
  }
  if (row.campaignName !== undefined && row.campaignName !== null
      && (typeof row.campaignName !== 'string' || row.campaignName.length > 256 || /[\x00-\x1f\x7f]/u.test(row.campaignName))) {
    return null;
  }
  const dimensions: Record<string, unknown> = {
    customerId: row.customerId,
    campaignId: row.campaignId,
    ...(typeof row.campaignName === 'string' ? { campaignName: row.campaignName } : {}),
  };
  const metrics: Record<string, unknown> = {
    impressions: row.impressions,
    clicks: row.clicks,
    costMicros: row.costMicros,
  };
  const contextDigest: Record<string, unknown> = {
    provider: 'google-ads',
    connectionId: target.connectionId,
    advertiserScope: target.advertiserScope,
    periodStart: target.periodStart,
    periodEnd: target.periodEnd,
    accountTimezone: target.accountTimezone,
    queryShape: target.queryShape,
    ...(credentialId ? { credentialId } : {}),
    credentialVersion,
  };
  const observation: AdsReportingObservationInput = {
    workspaceId: target.workspaceId,
    connectionId: target.connectionId,
    provider: 'google-ads',
    credentialVersion,
    nativeResourceId: `customers/${row.customerId}/campaigns/${row.campaignId}`,
    advertiserScope: target.advertiserScope,
    periodStart: target.periodStart,
    periodEnd: target.periodEnd,
    accountTimezone: target.accountTimezone,
    currency: row.currencyCode,
    units: 'micros',
    queryShape: target.queryShape,
    dimensions,
    metrics,
    contextDigest,
    completeness: 'unknown',
  };
  const payloadHash = createHash('sha256')
    .update(JSON.stringify({ queryShape: target.queryShape, currency: row.currencyCode, accountTimezone: target.accountTimezone, dimensions, metrics }))
    .digest('hex');
  const nativeDeliveryId = `google-ads:${target.connectionId}:${target.advertiserScope}:${row.customerId}:${row.campaignId}:${target.periodStart}:${target.periodEnd}:${payloadHash}`;
  return { observation, nativeDeliveryId };
}

function classifyReadError(error: unknown): TransportResponse {
  if (error instanceof SourceIntegrationError) {
    if (error.status === 401 || error.status === 403 || error.code === 'SYNC_CREDENTIAL_CHANGED' || error.code === 'CREDENTIAL_REVOKED') {
      throw error;
    }
  }
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : null;
  const code = typeof value?.code === 'string' ? value.code : error instanceof Error ? error.message : '';
  const status = typeof value?.status === 'number' ? value.status : null;
  if (code === 'AUTH_EXPIRED' || code === 'FORBIDDEN' || code === 'CREDENTIAL_REVOKED' || status === 401 || status === 403) {
    throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
  }
  if (code === 'CREDENTIAL_VERSION_CONFLICT' || code === 'SYNC_CREDENTIAL_CHANGED') {
    throw new SourceIntegrationError('SYNC_CREDENTIAL_CHANGED', 409);
  }
  if (code === 'RATE_LIMITED' || status === 429) {
    const retryAfter = typeof value?.retryAfter === 'string' ? value.retryAfter : undefined;
    return { status: 'rate-limited', ...(retryAfter !== undefined ? { retryAfter } : {}) };
  }
  if (code === 'TIMEOUT' || code === 'AbortError' || (error instanceof Error && error.name === 'AbortError')) {
    return { status: 'timeout' };
  }
  if (code === 'GOOGLE_ADS_SCHEMA_INVALID' || code === 'GOOGLE_ADS_SCOPE_MISMATCH'
      || code === 'GOOGLE_ADS_CURSOR_REPEATED' || code === 'GOOGLE_ADS_CURSOR_INVALID') {
    return { status: 'page', page: null };
  }
  return { status: 'provider-error' };
}

/**
 * Bounded durable page-request adapter for recurring Google Ads reporting sync.
 * Translates Google Ads page reads into SyncPage payloads and delegates leasing,
 * checkpointing, retry backoff, and revocation handling to runDurableOfflineSync.
 */
export function createGoogleAdsRecurringPageRequest(
  target: GoogleAdsRecurringSyncTarget,
  reader: GoogleAdsRecurringReader,
): DurablePageRequest {
  if (!validTarget(target)) {
    throw new SourceIntegrationError('INPUT_INVALID', 400);
  }
  const scopeDigest = createHash('sha256').update(JSON.stringify([
    target.workspaceId,
    target.connectionId,
    target.advertiserScope,
    target.periodStart,
    target.periodEnd,
    target.accountTimezone,
    target.queryShape,
  ])).digest('hex').slice(0, 16);

  return async (cursor, signal, lease): Promise<TransportResponse> => {
    if (cursor !== null && !CURSOR_TOKEN.test(cursor)) {
      return { status: 'page', page: null };
    }
    try {
      const page = await reader.readPage({
        ...(cursor !== null ? { pageToken: cursor } : {}),
        signal,
        lease,
      });
      if (!page || typeof page !== 'object' || page.completeness !== 'UNKNOWN' || !Array.isArray(page.records)
          || page.records.length > MAX_ROWS_PER_PAGE) {
        return { status: 'page', page: null };
      }
      if (page.nextCursor !== null && (typeof page.nextCursor !== 'string' || !CURSOR_TOKEN.test(page.nextCursor) || page.nextCursor === cursor)) {
        return { status: 'page', page: null };
      }
      const fence = page.credentialFence;
      if (fence !== undefined && (!fence.credentialId || !Number.isSafeInteger(fence.version) || fence.version < 1)) {
        throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
      }
      const effectiveVersion = fence?.version ?? target.credentialVersion;
      const effectiveCredentialId = fence?.credentialId ?? target.credentialId;
      const observations: GoogleAdsRecurringSyncObservation[] = [];
      for (const row of page.records) {
        const normalized = normalizeRow(target, row, effectiveVersion, effectiveCredentialId);
        if (!normalized) return { status: 'page', page: null };
        observations.push(normalized);
      }
      const cursorDigest = createHash('sha256').update(JSON.stringify(cursor)).digest('hex');
      const pageKey = `google-ads:${scopeDigest}:${cursorDigest}`;
      return {
        status: 'page',
        ...(fence ? { credentialFence: fence } : {}),
        page: {
          pageKey,
          nextCursor: page.nextCursor,
          completed: page.nextCursor === null,
          observations,
        },
      };
    } catch (error) {
      return classifyReadError(error);
    }
  };
}

/**
 * Runs one bounded recurring Google Ads reporting sync pass over the existing
 * durable sync engine (runDurableOfflineSync) without introducing a competing
 * scheduler or checkpoint store.
 */
export async function runGoogleAdsRecurringSync(
  target: GoogleAdsRecurringSyncTarget,
  owner: string,
  options: GoogleAdsRecurringSyncOptions,
  ports: GoogleAdsRecurringSyncPorts,
) {
  if (!validTarget(target) || typeof ports?.authorizeFetch !== 'function') {
    throw new SourceIntegrationError('INPUT_INVALID', 400);
  }
  const request = createGoogleAdsRecurringPageRequest(target, ports.reader);
  return runDurableOfflineSync<GoogleAdsRecurringSyncObservation>(
    {
      mode: 'offline-synthetic',
      connectionId: target.connectionId,
      provider: 'google-ads',
      accountId: target.advertiserScope,
    },
    target.workspaceId,
    target.streamId,
    owner,
    {
      ...options,
      authorizeFetch: ports.authorizeFetch,
    },
    request,
    ports.store,
  );
}
