import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type OAuth2CredentialBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import {
  IntegrationSyncError, type ConnectorSyncDispatchOutcome,
  type ConnectorSyncHandler, type ConnectorSyncOutcome,
  type IntegrationSyncExecutionMode, type IntegrationSyncMode,
} from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import {
  AdsConnectorDestinationBridge,
  type AdsBridgePersistResult,
} from './ads-connector-destination.bridge';
import {
  buildSyncLeaseOwner, DEFAULT_CHECKPOINT_LEASE_TTL_MS, isCheckpointLeaseConflict, normalizeLookbackDays,
} from './connector-checkpoint-window';
import { isTikTokAuthErrorCode, isTikTokRateLimitErrorCode, TIKTOK_REPORT_METRICS } from './ads-protocol-helpers';
import {
  buildAdsSyncDispatchOutcome, resolveAdsSyncWindow,
  SHARED_ADS_BROKER_ERROR_MAP, SHARED_ADS_SOURCE_ERROR_MAP, SHARED_ADS_SYNC_ERROR_MAP,
} from './ads-oauth-window.helper';
import { enrichTikTokReportRowsWithCampaigns, indexTikTokCampaignMetadata, tiktokRowsNeedCampaignMetadata } from './tiktok-campaign-enrichment';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export const TIKTOK_ADS_CONNECTOR_SERVICE = Symbol('TIKTOK_ADS_CONNECTOR_SERVICE');
export const TIKTOK_ADS_CONNECTOR_ID = 'tiktok-ads-oauth';

const DEFAULT_LIVE_BASE_URL = 'https://business-api.tiktok.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const TIKTOK_READ_SCOPES: readonly string[] = ['campaign.read', 'report.read'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ADVERTISER_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_CAMPAIGNS_PER_SYNC = 500;
const DEFAULT_SYNC_LIMIT = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type TikTokAdsConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'RATE_LIMITED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'CHECKPOINT_LEASE_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class TikTokAdsConnectorError extends Error {
  constructor(readonly code: TikTokAdsConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'TikTokAdsConnectorError';
  }
}

export interface TikTokAdsHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type TikTokAdsHttpFetcher = (url: string, init: { readonly method: 'GET'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<TikTokAdsHttpResponse>;
export interface TikTokLiveAdsBindingRecorder {
  bindReportingAccount(ctx: AuthContext, input: {
    readonly connectionId: string; readonly provider: 'tiktok-ads'; readonly connectorId: string;
    readonly accountScope: string; readonly credentialVersion: number;
    readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  }): Promise<unknown>;
  revokeBinding?(ctx: AuthContext, connectionId: string): Promise<unknown>;
}
export interface ConnectTikTokAdsInput { readonly advertiserId: string; readonly accessToken: string; readonly baseUrl?: string; }
export interface RotateTikTokAdsInput { readonly accessToken: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncTikTokAdsInput {
  readonly limit?: number; readonly accountCurrency?: string; readonly accountTimezone?: string;
  readonly lookbackDays?: number; readonly syncWindowDays?: number; readonly sinceDate?: string; readonly untilDate?: string;
  readonly leaseOwner?: string; readonly leaseTtlMs?: number;
}
export interface TikTokAdsConnectionResult {
  readonly connectionId: string; readonly provider: 'tiktok-ads'; readonly connectorId: typeof TIKTOK_ADS_CONNECTOR_ID;
  readonly authStrategy: 'oauth2-bundle'; readonly advertiserId: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly liveBindingRecorded: boolean; readonly validatedAt: string;
}
export interface TikTokAdsCampaignSyncResult {
  readonly connectionId: string; readonly provider: 'tiktok-ads'; readonly connectorId: typeof TIKTOK_ADS_CONNECTOR_ID;
  readonly advertiserId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly campaignsCount: number;
  /** OPEN: MM-1 — Attribution remains explicitly UNKNOWN; never inferred from campaign reporting. */
  readonly attributionState: 'UNKNOWN';
  readonly adMutationsAttempted: 0; readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
  readonly persistence: AdsBridgePersistResult;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
  readonly truncated?: boolean;
  readonly continuationCursor?: string | null;
}
export interface TikTokAdsConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}
interface TikTokAdsStoredBundle extends OAuth2CredentialBundle {
  readonly advertiserId: string;
  readonly baseUrl: string;
}

const BROKER_ERROR_MAP = SHARED_ADS_BROKER_ERROR_MAP as Readonly<Record<string, [TikTokAdsConnectorErrorCode, number]>>;
const SOURCE_ERROR_MAP = SHARED_ADS_SOURCE_ERROR_MAP as Readonly<Record<string, [TikTokAdsConnectorErrorCode, number]>>;
const SYNC_ERROR_MAP = SHARED_ADS_SYNC_ERROR_MAP;

export const defaultTikTokAdsFetcher: TikTokAdsHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/** SSRF-safe TikTok Marketing API origin allowlist (live: https://business-api.tiktok.com; synthetic: loopback). */
export function resolveAllowedTikTokAdsBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new TikTokAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new TikTokAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new TikTokAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://business-api.tiktok.com');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new TikTokAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only TikTok Marketing API OAuth 2.0 Connector Service. */
export class TikTokAdsConnectorService {
  private readonly destinationBridge: AdsConnectorDestinationBridge;

  constructor(
    private readonly source: TikTokAdsConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: TikTokAdsHttpFetcher = defaultTikTokAdsFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly bindingRecorder: TikTokLiveAdsBindingRecorder | null = null,
    destinationBridge: AdsConnectorDestinationBridge | null = null,
  ) {
    this.destinationBridge = destinationBridge ?? new AdsConnectorDestinationBridge(null, null);
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectTikTokAdsInput): Promise<TikTokAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const advertiserId = this.validateAdvertiserId(input?.advertiserId);
    const token = this.validateToken(input?.accessToken);
    const baseUrl = resolveAllowedTikTokAdsBaseUrl(executionMode, input?.baseUrl);

    await this.probeCampaigns(baseUrl, advertiserId, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'tiktok-ads-live' : 'tiktok-ads-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'tiktok-ads', route, pageId: advertiserId }));
    const bundle: TikTokAdsStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer', scopes: TIKTOK_READ_SCOPES,
      expiresAt: null, advertiserId, baseUrl,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: TIKTOK_ADS_CONNECTOR_ID,
      resourceId: advertiserId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'tiktok-ads', connectorId: TIKTOK_ADS_CONNECTOR_ID,
        accountScope: advertiserId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, advertiserId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateTikTokAdsInput): Promise<TikTokAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.accessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedTikTokAdsBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    await this.probeCampaigns(baseUrl, connection.pageId, token);

    const nextBundle: TikTokAdsStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer', scopes: TIKTOK_READ_SCOPES,
      expiresAt: null, advertiserId: connection.pageId, baseUrl,
    };
    let metadata;
    try { metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion); }
    catch (error) { throw this.mapBrokerError(error); }
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'tiktok-ads', connectorId: TIKTOK_ADS_CONNECTOR_ID,
        accountScope: connection.pageId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<TikTokAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'tiktok-ads') {
      throw new TikTokAdsConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    if (this.bindingRecorder?.revokeBinding) {
      try { await this.bindingRecorder.revokeBinding(actor, connection.id); }
      catch (error) { if ((error as { code?: string })?.code !== 'BINDING_NOT_FOUND') throw new TikTokAdsConnectorError('PROVIDER_UNAVAILABLE', 503); }
    }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, credentialVersion, 'revoked', executionMode, false, this.now().toISOString());
  }

  async syncCampaigns(ctx: AuthContext | null, connectionId: string, input: SyncTikTokAdsInput = {}): Promise<TikTokAdsCampaignSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? DEFAULT_SYNC_LIMIT;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CAMPAIGNS_PER_SYNC) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CAMPAIGNS_PER_SYNC}`);
    }
    let lookbackDays: number;
    try { lookbackDays = normalizeLookbackDays(input.lookbackDays); }
    catch (err) { throw new TikTokAdsConnectorError('INPUT_INVALID', 400, (err as Error).message); }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedTikTokAdsBaseUrl(executionMode, lease.bundle.baseUrl);
    const syncedAtDate = this.now();
    const syncedAt = syncedAtDate.toISOString();
    const cpKey = {
      workspaceId: actor.workspaceId, connectionId: connection.id,
      connectorId: TIKTOK_ADS_CONNECTOR_ID, resourceScope: connection.pageId,
    };
    const leaseOwner = buildSyncLeaseOwner(TIKTOK_ADS_CONNECTOR_ID, actor.userId, input.leaseOwner);
    const leaseTtlMs = input.leaseTtlMs ?? DEFAULT_CHECKPOINT_LEASE_TTL_MS;

    try {
      return await this.destinationBridge.withCheckpointLease(cpKey, leaseOwner, leaseTtlMs, async (checkpointLease) => {
        const inc = await this.destinationBridge.readIncrementalWindow(cpKey, { now: syncedAtDate, lookbackDays });
        let win;
        try {
          win = resolveAdsSyncWindow({
            explicit: { syncWindowDays: input.syncWindowDays, sinceDate: input.sinceDate, untilDate: input.untilDate },
            incrementalSince: inc.reportingSinceDate, incrementalUntil: inc.reportingUntilDate, nowDate: syncedAtDate, fallbackDays: 7,
          });
        } catch (err) { throw new TikTokAdsConnectorError('INPUT_INVALID', 400, (err as Error).message); }
        const report = await this.fetchIntegratedReport(baseUrl, connection.pageId, lease.bundle.accessToken, limit, win!);
        const hasReportRows = report.rows.length > 0;
        let rows: unknown[] = report.rows;
        if (hasReportRows && tiktokRowsNeedCampaignMetadata(report.rows)) {
          try { rows = enrichTikTokReportRowsWithCampaigns(report.rows, indexTikTokCampaignMetadata(await this.fetchCampaignList(baseUrl, connection.pageId, lease.bundle.accessToken, Math.max(limit, 100)))); } catch { /* non-fatal enrichment */ }
        } else if (!hasReportRows) {
          rows = (await this.fetchCampaignList(baseUrl, connection.pageId, lease.bundle.accessToken, limit)).slice(0, limit);
        }
        const queryShape = hasReportRows ? 'tiktok_ads.oauth.report_integrated.daily' : 'tiktok_ads.oauth.campaigns';
        const persistence = await this.destinationBridge.persistBatch({
          workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: TIKTOK_ADS_CONNECTOR_ID,
          provider: 'tiktok-ads', advertiserScope: connection.pageId, credentialVersion: lease.metadata.credentialVersion,
          executionMode, rows, accountCurrency: report.currency ?? input.accountCurrency ?? null,
          accountTimezone: report.timezone ?? input.accountTimezone ?? null, queryShape, syncedAt, truncated: report.truncated, checkpointLease,
        });
        return {
          connectionId: connection.id, provider: 'tiktok-ads', connectorId: TIKTOK_ADS_CONNECTOR_ID,
          advertiserId: connection.pageId, executionMode, campaignsCount: rows.length,
          attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN', syncedAt,
          persistence, syncOutcome: persistence.syncOutcome, cursorWatermark: persistence.cursorWatermark,
          truncated: report.truncated, continuationCursor: report.continuationCursor,
        };
      });
    } catch (error) {
      if (isCheckpointLeaseConflict(error)) {
        throw new TikTokAdsConnectorError('CHECKPOINT_LEASE_CONFLICT', 409, 'CHECKPOINT_LEASE_CONFLICT: Checkpoint lease held by another active sync');
      }
      throw error;
    }
  }

  private async fetchIntegratedReport(
    baseUrl: string, advertiserId: string, token: string, pageSize: number,
    win: NonNullable<ReturnType<typeof resolveAdsSyncWindow>>,
  ): Promise<{ readonly rows: unknown[]; readonly currency: string | null; readonly timezone: string | null; readonly truncated: boolean; readonly continuationCursor: string | null }> {
    const collected: unknown[] = [];
    let currency: string | null = null;
    let timezone: string | null = null;
    let truncated = win.chunkCapReached;
    let continuationCursor: string | null = truncated && win.chunks[0] ? `chunk:${win.chunks[0].startDate}` : null;
    for (let ci = 0; ci < win.chunks.length; ci += 1) {
      const chunk = win.chunks[ci];
      for (let page = 1; page <= 10 && collected.length < pageSize; page += 1) {
        const url = new URL('/open_api/v1.3/report/integrated/get/', baseUrl);
        url.searchParams.set('advertiser_id', advertiserId);
        url.searchParams.set('report_type', 'BASIC');
        url.searchParams.set('data_level', 'AUCTION_CAMPAIGN');
        url.searchParams.set('dimensions', JSON.stringify(['campaign_id', 'stat_time_day']));
        url.searchParams.set('metrics', JSON.stringify(TIKTOK_REPORT_METRICS));
        url.searchParams.set('start_date', chunk.startDate);
        url.searchParams.set('end_date', chunk.endDate);
        url.searchParams.set('page_size', String(pageSize));
        if (page > 1) url.searchParams.set('page', String(page));
        const payload = await this.executeBoundedGet(url.toString(), token);
        const data = this.unwrapTikTokData(payload, 'TikTok integrated report response missing data.list array');
        if (!currency) { const raw = data.currency ?? data.advertiser_currency; if (typeof raw === 'string' && raw.trim()) currency = raw.trim(); }
        if (!timezone) { const raw = data.timezone ?? data.advertiser_timezone; if (typeof raw === 'string' && raw.trim()) timezone = raw.trim(); }
        collected.push(...data.list);
        const pageInfo = isRecord(data.page_info) ? data.page_info : null;
        const totalPage = typeof pageInfo?.total_page === 'number' && Number.isSafeInteger(pageInfo.total_page) ? pageInfo.total_page : 1;
        const hasMorePages = page < totalPage && data.list.length > 0;
        if (collected.length > pageSize || (collected.length >= pageSize && (hasMorePages || ci < win.chunks.length - 1)) || (page === 10 && hasMorePages)) {
          truncated = true;
          continuationCursor = hasMorePages ? `page:${page + 1}/${totalPage}` : (ci < win.chunks.length - 1 ? `chunk:${win.chunks[ci + 1]?.startDate ?? ''}` : `limit:${pageSize}`);
          break;
        }
        if (!hasMorePages) break;
      }
      if (collected.length >= pageSize) break;
    }
    return { rows: collected.slice(0, pageSize), currency, timezone, truncated, continuationCursor };
  }

  private async probeCampaigns(baseUrl: string, advertiserId: string, token: string): Promise<void> {
    await this.fetchCampaignList(baseUrl, advertiserId, token, 1);
  }

  private async fetchCampaignList(baseUrl: string, advertiserId: string, token: string, pageSize: number): Promise<unknown[]> {
    const url = new URL('/open_api/v1.3/campaign/get/', baseUrl);
    url.searchParams.set('advertiser_id', advertiserId);
    url.searchParams.set('page_size', String(pageSize));
    const payload = await this.executeBoundedGet(url.toString(), token);
    return this.unwrapTikTokData(payload, 'TikTok campaign response missing data.list array').list;
  }

  private unwrapTikTokData(payload: unknown, missingListMsg: string): Record<string, unknown> & { readonly list: unknown[] } {
    if (!isRecord(payload)) throw new TikTokAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid TikTok API payload');
    if (typeof payload.code === 'number' && payload.code !== 0) {
      if (isTikTokRateLimitErrorCode(payload.code)) {
        throw new TikTokAdsConnectorError('RATE_LIMITED', 429, 'TikTok Marketing API rate limit exceeded; retry later');
      }
      if (isTikTokAuthErrorCode(payload.code)) {
        throw new TikTokAdsConnectorError('TOKEN_VALIDATION_FAILED', 422, 'TikTok Marketing API rejected the access token');
      }
      throw new TikTokAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'TikTok Marketing API returned an error response');
    }
    const data = isRecord(payload.data) ? payload.data : null;
    const list = data && Array.isArray(data.list) ? data.list : null;
    if (!data || !list) throw new TikTokAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, missingListMsg);
    return { ...data, list };
  }

  private async executeBoundedGet(url: string, token: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: TikTokAdsHttpResponse;
    try {
      response = await this.fetcher(url, {
        method: 'GET', headers: { accept: 'application/json', 'Access-Token': token },
        redirect: 'error', signal: controller.signal,
      });
    } catch { throw new TikTokAdsConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach TikTok Marketing API endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 429) throw new TikTokAdsConnectorError('RATE_LIMITED', 429, 'TikTok Marketing API rate limit exceeded; retry later');
    if (response.status === 401 || response.status === 403) throw new TikTokAdsConnectorError('TOKEN_VALIDATION_FAILED', 422, 'TikTok Marketing API rejected the access token');
    if (!response.ok) throw new TikTokAdsConnectorError('PROVIDER_UNAVAILABLE', 502, `TikTok Marketing API returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new TikTokAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from TikTok Marketing API'); }
    if (JSON.stringify(payload).includes(token)) throw new TikTokAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new TikTokAdsConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new TikTokAdsConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: TIKTOK_ADS_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new TikTokAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof TikTokAdsConnectorError) throw error;
      throw new TikTokAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateAdvertiserId(advertiserId: unknown): string {
    if (typeof advertiserId !== 'string' || !ADVERTISER_ID_RE.test(advertiserId.trim())) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'advertiserId must be a valid identifier');
    }
    return advertiserId.trim();
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 4096 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'accessToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new TikTokAdsConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'tiktok-ads-live' : 'tiktok-ads-synthetic';
    if (connection.route !== expectedRoute) throw new TikTokAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'tiktok-ads') throw new TikTokAdsConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new TikTokAdsConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<TikTokAdsStoredBundle>> {
    try {
      return await this.broker.resolve<TikTokAdsStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: TIKTOK_ADS_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new TikTokAdsConnectorError(mapped[0], mapped[1]);
      throw new TikTokAdsConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): TikTokAdsConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new TikTokAdsConnectorError(mapped[0], mapped[1]) : new TikTokAdsConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, advertiserId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, liveBindingRecorded: boolean, validatedAt: string): TikTokAdsConnectionResult {
    return { connectionId, provider: 'tiktok-ads', connectorId: TIKTOK_ADS_CONNECTOR_ID, authStrategy: 'oauth2-bundle', advertiserId, credentialVersion, status, executionMode, liveBindingRecorded, validatedAt };
  }
}

export class TikTokAdsSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = TIKTOK_ADS_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<TikTokAdsConnectorService, 'syncCampaigns'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'tiktok-ads') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'oauth2-bundle';
  }

  async execute(
    ctx: AuthContext,
    connection: SourceConnection,
    request?: { readonly mode?: IntegrationSyncMode; readonly executionMode?: IntegrationSyncExecutionMode; readonly syncWindowDays?: number; readonly sinceDate?: string; readonly untilDate?: string },
  ): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncCampaigns(ctx, connection.id, {
        ...(request?.syncWindowDays !== undefined ? { syncWindowDays: request.syncWindowDays } : {}),
        ...(request?.sinceDate !== undefined ? { sinceDate: request.sinceDate } : {}),
        ...(request?.untilDate !== undefined ? { untilDate: request.untilDate } : {}),
      });
      return buildAdsSyncDispatchOutcome({
        connectorId: this.connectorId, label: 'TikTok Ads', campaignsCount: synced.campaignsCount,
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        persistence: synced.persistence, truncated: synced.truncated,
        continuationCursor: synced.continuationCursor, cursorWatermark: synced.cursorWatermark,
      });
    } catch (error) {
      const mapped = error instanceof TikTokAdsConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
