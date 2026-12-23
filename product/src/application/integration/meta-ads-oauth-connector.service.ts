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
import {
  isMetaAuthErrorCode, isMetaRateLimitErrorCode, META_INSIGHTS_FIELDS, resolveMetaGraphApiVersion,
} from './ads-protocol-helpers';
import {
  buildAdsSyncDispatchOutcome, metaRowsNeedCampaignMetadata, resolveAdsSyncWindow,
  SHARED_ADS_BROKER_ERROR_MAP, SHARED_ADS_SOURCE_ERROR_MAP, SHARED_ADS_SYNC_ERROR_MAP,
} from './ads-oauth-window.helper';
import { enrichMetaInsightsWithCampaigns, indexMetaCampaignMetadata } from './meta-insights-enrichment';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import type { LiveAdsBindingRecorder, MetaGraphHttpFetcher, MetaGraphHttpResponse } from './meta-system-user-connector.service';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export const META_ADS_OAUTH_CONNECTOR_SERVICE = Symbol('META_ADS_OAUTH_CONNECTOR_SERVICE');
export const META_ADS_OAUTH_CONNECTOR_ID = 'meta-ads-oauth';

const DEFAULT_LIVE_BASE_URL = 'https://graph.facebook.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const META_ADS_READ_SCOPES: readonly string[] = ['ads_read'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const AD_ACCOUNT_NUMERIC_RE = /^\d{1,32}$/;
const BUSINESS_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_CAMPAIGNS_PER_SYNC = 500;
const DEFAULT_SYNC_LIMIT = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type MetaAdsOAuthConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'RATE_LIMITED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'CHECKPOINT_LEASE_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class MetaAdsOAuthConnectorError extends Error {
  constructor(readonly code: MetaAdsOAuthConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'MetaAdsOAuthConnectorError';
  }
}

export interface ConnectMetaAdsOAuthInput { readonly adAccountId: string; readonly accessToken: string; readonly businessId?: string; readonly baseUrl?: string; }
export interface RotateMetaAdsOAuthInput { readonly accessToken: string; readonly businessId?: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncMetaAdsCampaignsInput {
  readonly limit?: number;
  readonly lookbackDays?: number;
  readonly syncWindowDays?: number;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly leaseOwner?: string;
  readonly leaseTtlMs?: number;
}
export interface MetaAdsOAuthConnectionResult {
  readonly connectionId: string; readonly provider: 'meta-ads'; readonly connectorId: typeof META_ADS_OAUTH_CONNECTOR_ID;
  readonly authStrategy: 'oauth2-bundle'; readonly adAccountId: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly liveBindingRecorded: boolean; readonly validatedAt: string;
}
export interface MetaAdsCampaignSyncResult {
  readonly connectionId: string; readonly provider: 'meta-ads'; readonly connectorId: typeof META_ADS_OAUTH_CONNECTOR_ID;
  readonly adAccountId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly campaignsCount: number;
  /** OPEN: MM-1 — Attribution remains explicitly UNKNOWN; never inferred from ad reporting. */
  readonly attributionState: 'UNKNOWN';
  readonly adMutationsAttempted: 0; readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
  readonly persistence: AdsBridgePersistResult;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
  readonly truncated?: boolean;
  readonly continuationCursor?: string | null;
}
export interface MetaAdsOAuthConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}
interface MetaAdsOAuthStoredBundle extends OAuth2CredentialBundle {
  readonly adAccountId: string;
  readonly businessId: string;
  readonly baseUrl: string;
}

const BROKER_ERROR_MAP = SHARED_ADS_BROKER_ERROR_MAP as Readonly<Record<string, [MetaAdsOAuthConnectorErrorCode, number]>>;
const SOURCE_ERROR_MAP = SHARED_ADS_SOURCE_ERROR_MAP as Readonly<Record<string, [MetaAdsOAuthConnectorErrorCode, number]>>;
const SYNC_ERROR_MAP = SHARED_ADS_SYNC_ERROR_MAP;

const defaultFetcher: MetaGraphHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

export function normalizeMetaAdsAccountId(raw: unknown): string {
  if (typeof raw !== 'string') throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, 'adAccountId must be a string');
  const trimmed = raw.trim();
  const numeric = trimmed.startsWith('act_') ? trimmed.slice(4) : trimmed;
  if (!AD_ACCOUNT_NUMERIC_RE.test(numeric)) throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, 'adAccountId must be numeric or act_<digits>');
  return `act_${numeric}`;
}

export function resolveAllowedMetaAdsBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new MetaAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new MetaAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new MetaAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://graph.facebook.com');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new MetaAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only Meta Ads OAuth 2.0 Connector Service. */
export class MetaAdsOAuthConnectorService {
  private readonly destinationBridge: AdsConnectorDestinationBridge;

  constructor(
    private readonly source: MetaAdsOAuthConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: MetaGraphHttpFetcher = defaultFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly bindingRecorder: LiveAdsBindingRecorder | null = null,
    destinationBridge: AdsConnectorDestinationBridge | null = null,
  ) {
    this.destinationBridge = destinationBridge ?? new AdsConnectorDestinationBridge(null, null);
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectMetaAdsOAuthInput): Promise<MetaAdsOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const adAccountId = normalizeMetaAdsAccountId(input?.adAccountId);
    const token = this.validateToken(input?.accessToken);
    const businessId = this.validateOptionalBusinessId(input?.businessId);
    const baseUrl = resolveAllowedMetaAdsBaseUrl(executionMode, input?.baseUrl);

    await this.probeCampaigns(baseUrl, adAccountId, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'meta-ads-live' : 'meta-ads-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'meta-ads', route, pageId: adAccountId }));
    const bundle: MetaAdsOAuthStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer', scopes: META_ADS_READ_SCOPES,
      expiresAt: null, adAccountId, businessId, baseUrl,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_ADS_OAUTH_CONNECTOR_ID,
      resourceId: adAccountId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'meta-ads', connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        accountScope: adAccountId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, adAccountId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateMetaAdsOAuthInput): Promise<MetaAdsOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.accessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedMetaAdsBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    const businessId = input?.businessId !== undefined ? this.validateOptionalBusinessId(input.businessId) : lease.bundle.businessId;
    await this.probeCampaigns(baseUrl, connection.pageId, token);

    const nextBundle: MetaAdsOAuthStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer', scopes: META_ADS_READ_SCOPES,
      expiresAt: null, adAccountId: connection.pageId, businessId, baseUrl,
    };
    let metadata;
    try { metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion); }
    catch (error) { throw this.mapBrokerError(error); }
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'meta-ads', connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        accountScope: connection.pageId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<MetaAdsOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'meta-ads') {
      throw new MetaAdsOAuthConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    if (this.bindingRecorder?.revokeBinding) {
      try { await this.bindingRecorder.revokeBinding(actor, connection.id); }
      catch (error) { if ((error as { code?: string })?.code !== 'BINDING_NOT_FOUND') throw new MetaAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 503); }
    }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, credentialVersion, 'revoked', executionMode, false, this.now().toISOString());
  }

  async syncCampaigns(ctx: AuthContext | null, connectionId: string, input: SyncMetaAdsCampaignsInput = {}): Promise<MetaAdsCampaignSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? DEFAULT_SYNC_LIMIT;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CAMPAIGNS_PER_SYNC) {
      throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CAMPAIGNS_PER_SYNC}`);
    }
    let lookbackDays: number;
    try { lookbackDays = normalizeLookbackDays(input.lookbackDays); }
    catch (err) { throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, (err as Error).message); }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedMetaAdsBaseUrl(executionMode, lease.bundle.baseUrl);
    const syncedAtDate = this.now();
    const syncedAt = syncedAtDate.toISOString();
    const cpKey = {
      workspaceId: actor.workspaceId, connectionId: connection.id,
      connectorId: META_ADS_OAUTH_CONNECTOR_ID, resourceScope: connection.pageId,
    };
    const leaseOwner = buildSyncLeaseOwner(META_ADS_OAUTH_CONNECTOR_ID, actor.userId, input.leaseOwner);
    const leaseTtlMs = input.leaseTtlMs ?? DEFAULT_CHECKPOINT_LEASE_TTL_MS;

    try {
      return await this.destinationBridge.withCheckpointLease(cpKey, leaseOwner, leaseTtlMs, async (checkpointLease) => {
        const inc = await this.destinationBridge.readIncrementalWindow(cpKey, { now: syncedAtDate, lookbackDays });
        let win;
        try {
          win = resolveAdsSyncWindow({
            explicit: { syncWindowDays: input.syncWindowDays, sinceDate: input.sinceDate, untilDate: input.untilDate },
            incrementalSince: inc.reportingSinceDate, incrementalUntil: inc.reportingUntilDate, nowDate: syncedAtDate,
          });
        } catch (err) { throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, (err as Error).message); }
        const fetched = await this.fetchCampaignInsights(baseUrl, connection.pageId, lease.bundle.accessToken, limit, win);
        let rows: unknown[] = fetched.rows;
        if (rows.length > 0 && metaRowsNeedCampaignMetadata(rows)) {
          try {
            const discovery = await this.fetchCampaignDiscovery(baseUrl, connection.pageId, lease.bundle.accessToken, Math.max(limit, 100));
            rows = enrichMetaInsightsWithCampaigns(rows as Record<string, unknown>[], indexMetaCampaignMetadata(discovery));
          } catch { /* non-fatal enrichment */ }
        } else if (rows.length === 0) {
          rows = await this.fetchCampaignDiscovery(baseUrl, connection.pageId, lease.bundle.accessToken, limit);
        }
        const queryShape = fetched.rows.length > 0 ? 'meta_ads.oauth.insights.daily' : 'meta_ads.oauth.campaigns';
        const persistence = await this.destinationBridge.persistBatch({
          workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_ADS_OAUTH_CONNECTOR_ID,
          provider: 'meta-ads', advertiserScope: connection.pageId, credentialVersion: lease.metadata.credentialVersion,
          executionMode, rows, queryShape, syncedAt, truncated: fetched.truncated, checkpointLease,
        });
        return {
          connectionId: connection.id, provider: 'meta-ads', connectorId: META_ADS_OAUTH_CONNECTOR_ID,
          adAccountId: connection.pageId, executionMode, campaignsCount: rows.length,
          attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN', syncedAt,
          persistence, syncOutcome: persistence.syncOutcome, cursorWatermark: persistence.cursorWatermark,
          truncated: fetched.truncated, continuationCursor: fetched.continuationCursor,
        };
      });
    } catch (error) {
      if (isCheckpointLeaseConflict(error)) {
        throw new MetaAdsOAuthConnectorError('CHECKPOINT_LEASE_CONFLICT', 409, 'CHECKPOINT_LEASE_CONFLICT: Checkpoint lease held by another active sync');
      }
      throw error;
    }
  }

  private async fetchCampaignInsights(
    baseUrl: string, adAccountId: string, token: string, limit: number,
    win: ReturnType<typeof resolveAdsSyncWindow> = null,
  ): Promise<{ readonly rows: unknown[]; readonly truncated: boolean; readonly continuationCursor: string | null }> {
    const collected: unknown[] = [];
    const chunks = win ? win.chunks : [null];
    let truncated = Boolean(win?.chunkCapReached);
    let continuationCursor: string | null = truncated && win?.chunks[0] ? `chunk:${win.chunks[0].startDate}` : null;
    for (let ci = 0; ci < chunks.length && collected.length < limit; ci += 1) {
      const chunk = chunks[ci];
      const seenCursors = new Set<string>();
      let afterCursor: string | null = null;
      for (let page = 0; page < 10 && collected.length < limit; page += 1) {
        const url = new URL(`/${resolveMetaGraphApiVersion()}/${encodeURIComponent(adAccountId)}/insights`, baseUrl);
        url.searchParams.set('level', 'campaign');
        url.searchParams.set('time_increment', '1');
        url.searchParams.set('fields', META_INSIGHTS_FIELDS);
        if (chunk) url.searchParams.set('time_range', JSON.stringify({ since: chunk.startDate, until: chunk.endDate }));
        url.searchParams.set('limit', String(limit));
        if (afterCursor) url.searchParams.set('after', afterCursor);
        const payload = await this.executeBoundedGet(url.toString(), token);
        if (!isRecord(payload) || !Array.isArray(payload.data)) {
          throw new MetaAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta insights response missing data array');
        }
        collected.push(...payload.data);
        const paging = isRecord(payload.paging) ? payload.paging : null;
        const cursors = paging && isRecord(paging.cursors) ? paging.cursors : null;
        const nextAfter = typeof cursors?.after === 'string' ? cursors.after.trim() : '';
        const hasPagingNext = typeof paging?.next === 'string' && paging.next.trim().length > 0 && Boolean(nextAfter) && payload.data.length > 0;
        const repeatedCursor = hasPagingNext && seenCursors.has(nextAfter);
        const hasNext = hasPagingNext && !repeatedCursor;
        if (repeatedCursor || collected.length > limit || (collected.length >= limit && (hasNext || ci < chunks.length - 1)) || (page === 9 && hasNext)) {
          truncated = true;
          continuationCursor = hasPagingNext ? nextAfter : (ci < chunks.length - 1 ? `chunk:${chunks[ci + 1]?.startDate ?? ''}` : `limit:${limit}`);
          break;
        }
        if (!hasNext) break;
        seenCursors.add(nextAfter);
        afterCursor = nextAfter;
      }
    }
    return { rows: collected.slice(0, limit), truncated, continuationCursor };
  }

  private async fetchCampaignDiscovery(baseUrl: string, adAccountId: string, token: string, limit: number): Promise<unknown[]> {
    const url = new URL(`/${resolveMetaGraphApiVersion()}/${encodeURIComponent(adAccountId)}/campaigns`, baseUrl);
    url.searchParams.set('fields', 'id,name,status,effective_status,objective');
    url.searchParams.set('limit', String(limit));
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new MetaAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta campaigns response missing data array');
    }
    return payload.data.slice(0, limit);
  }

  private async probeCampaigns(baseUrl: string, adAccountId: string, token: string): Promise<void> {
    const url = new URL(`/${resolveMetaGraphApiVersion()}/${encodeURIComponent(adAccountId)}/campaigns`, baseUrl);
    url.searchParams.set('fields', 'id,name,status');
    url.searchParams.set('limit', '1');
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new MetaAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta campaigns probe missing data array');
    }
  }

  private async executeBoundedGet(url: string, token: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: MetaGraphHttpResponse;
    try {
      response = await this.fetcher(url, {
        method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${token}` },
        redirect: 'error', signal: controller.signal,
      });
    } catch { throw new MetaAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Meta Graph endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 429) throw new MetaAdsOAuthConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      const errCode = isRecord(errBody) && isRecord(errBody.error) ? errBody.error.code : undefined;
      if (isMetaRateLimitErrorCode(errCode)) throw new MetaAdsOAuthConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
      if (response.status === 401 || response.status === 403 || isMetaAuthErrorCode(errCode)) {
        throw new MetaAdsOAuthConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Meta Graph API rejected the OAuth access token');
      }
      throw new MetaAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 502, `Meta Graph API returned HTTP ${response.status}`);
    }
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new MetaAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Meta Graph API'); }
    if (JSON.stringify(payload).includes(token)) throw new MetaAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (isRecord(payload) && isRecord(payload.error)) {
      const code = payload.error.code;
      if (isMetaRateLimitErrorCode(code)) throw new MetaAdsOAuthConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
      if (isMetaAuthErrorCode(code)) throw new MetaAdsOAuthConnectorError('TOKEN_VALIDATION_FAILED', 422, 'Meta Graph API authentication/permission error');
      throw new MetaAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph API returned an error payload');
    }
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new MetaAdsOAuthConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new MetaAdsOAuthConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: META_ADS_OAUTH_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new MetaAdsOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof MetaAdsOAuthConnectorError) throw error;
      throw new MetaAdsOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 4096 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, 'accessToken format is invalid');
    }
    return token.trim();
  }
  private validateOptionalBusinessId(businessId: unknown): string {
    if (businessId === undefined || businessId === null || businessId === '') return 'unspecified';
    if (typeof businessId !== 'string' || !BUSINESS_ID_RE.test(businessId.trim())) throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, 'businessId must be a valid identifier');
    return businessId.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new MetaAdsOAuthConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'meta-ads-live' : 'meta-ads-synthetic';
    if (connection.route !== expectedRoute) throw new MetaAdsOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'meta-ads') throw new MetaAdsOAuthConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new MetaAdsOAuthConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<MetaAdsOAuthStoredBundle>> {
    try {
      return await this.broker.resolve<MetaAdsOAuthStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_ADS_OAUTH_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new MetaAdsOAuthConnectorError(mapped[0], mapped[1]);
      throw new MetaAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): MetaAdsOAuthConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new MetaAdsOAuthConnectorError(mapped[0], mapped[1]) : new MetaAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, adAccountId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, liveBindingRecorded: boolean, validatedAt: string): MetaAdsOAuthConnectionResult {
    return { connectionId, provider: 'meta-ads', connectorId: META_ADS_OAUTH_CONNECTOR_ID, authStrategy: 'oauth2-bundle', adAccountId, credentialVersion, status, executionMode, liveBindingRecorded, validatedAt };
  }
}

export class MetaAdsOAuthSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = META_ADS_OAUTH_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<MetaAdsOAuthConnectorService, 'syncCampaigns'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'meta-ads') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'oauth2-bundle';
  }

  async execute(ctx: AuthContext, connection: SourceConnection, request?: { readonly mode?: IntegrationSyncMode; readonly executionMode?: IntegrationSyncExecutionMode; readonly syncWindowDays?: number; readonly sinceDate?: string; readonly untilDate?: string }): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncCampaigns(ctx, connection.id, {
        ...(request?.syncWindowDays !== undefined ? { syncWindowDays: request.syncWindowDays } : {}),
        ...(request?.sinceDate !== undefined ? { sinceDate: request.sinceDate } : {}),
        ...(request?.untilDate !== undefined ? { untilDate: request.untilDate } : {}),
      });
      return buildAdsSyncDispatchOutcome({ connectorId: this.connectorId, label: 'Meta Ads OAuth', campaignsCount: synced.campaignsCount, completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null, persistence: synced.persistence, truncated: synced.truncated, continuationCursor: synced.continuationCursor, cursorWatermark: synced.cursorWatermark });
    } catch (error) {
      const mapped = error instanceof MetaAdsOAuthConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
