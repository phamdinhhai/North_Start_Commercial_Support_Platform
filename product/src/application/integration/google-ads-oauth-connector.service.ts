import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type OAuth2CredentialBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import {
  IntegrationSyncError, type ConnectorSyncDispatchOutcome,
  type ConnectorSyncHandler, type ConnectorSyncOutcome,
} from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import {
  AdsConnectorDestinationBridge,
  formatAdsSyncNextAction,
  type AdsBridgePersistResult,
} from './ads-connector-destination.bridge';
import {
  buildSyncLeaseOwner,
  DEFAULT_CHECKPOINT_LEASE_TTL_MS,
  isCheckpointLeaseConflict,
  normalizeLookbackDays,
} from './connector-checkpoint-window';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { buildGoogleAdsReportingGaql, resolveGoogleAdsApiVersion } from './ads-protocol-helpers';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export const GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE = Symbol('GOOGLE_ADS_OAUTH_CONNECTOR_SERVICE');
export const GOOGLE_ADS_OAUTH_CONNECTOR_ID = 'google-ads-oauth';

const DEFAULT_LIVE_BASE_URL = 'https://googleads.googleapis.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const GOOGLE_ADS_READ_SCOPES: readonly string[] = ['https://www.googleapis.com/auth/adwords'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CUSTOMER_ID_10_RE = /^\d{10}$/;
const MAX_CAMPAIGNS_PER_SYNC = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type GoogleAdsOAuthConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'CHECKPOINT_LEASE_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class GoogleAdsOAuthConnectorError extends Error {
  constructor(readonly code: GoogleAdsOAuthConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'GoogleAdsOAuthConnectorError';
  }
}

export interface GoogleAdsHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type GoogleAdsHttpFetcher = (url: string, init: { readonly method: 'POST'; readonly headers: Record<string, string>; readonly body: string; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<GoogleAdsHttpResponse>;
export interface GoogleAdsLiveBindingRecorder {
  bindReportingAccount(ctx: AuthContext, input: {
    readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: string;
    readonly accountScope: string; readonly credentialVersion: number;
    readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  }): Promise<unknown>;
  revokeBinding?(ctx: AuthContext, connectionId: string): Promise<unknown>;
}
export interface GoogleAdsConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}
export interface ConnectGoogleAdsOAuthInput {
  readonly customerId: string; readonly loginCustomerId?: string; readonly developerToken: string;
  readonly accessToken: string; readonly baseUrl?: string;
}
export interface RotateGoogleAdsOAuthInput {
  readonly accessToken: string; readonly developerToken?: string; readonly loginCustomerId?: string;
  readonly baseUrl?: string; readonly expectedVersion?: number;
}
export interface SyncGoogleAdsOAuthInput {
  readonly limit?: number; readonly lookbackDays?: number; readonly leaseOwner?: string; readonly leaseTtlMs?: number;
}
export interface GoogleAdsOAuthConnectionResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_OAUTH_CONNECTOR_ID;
  readonly authStrategy: 'oauth2-bundle'; readonly customerId: string; readonly loginCustomerId: string | null;
  readonly credentialVersion: number; readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly liveBindingRecorded: boolean; readonly validatedAt: string;
}
export interface GoogleAdsOAuthCampaignSyncResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_OAUTH_CONNECTOR_ID;
  readonly customerId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly campaignsCount: number;
  /** OPEN: MM-1 — Attribution remains explicitly UNKNOWN; never inferred from ad reporting. */
  readonly attributionState: 'UNKNOWN';
  readonly adMutationsAttempted: 0; readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
  readonly persistence: AdsBridgePersistResult;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
}
interface GoogleAdsOAuthStoredBundle extends OAuth2CredentialBundle {
  readonly customerId: string;
  readonly loginCustomerId: string | null;
  readonly developerToken: string;
  readonly baseUrl: string;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [GoogleAdsOAuthConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [GoogleAdsOAuthConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400], SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  CHECKPOINT_LEASE_CONFLICT: ['SYNC_LEASE_CONFLICT', 409],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

export const defaultGoogleAdsFetcher: GoogleAdsHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/** Normalizes a Google Ads 10-digit Customer ID (`123-456-7890` or `1234567890`) to 10 digits. */
export function normalizeGoogleAdsCustomerId(raw: unknown, fieldName = 'customerId'): string {
  if (typeof raw !== 'string') throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, `${fieldName} must be a 10-digit string`);
  const normalized = raw.trim().replace(/-/g, '');
  if (!CUSTOMER_ID_10_RE.test(normalized)) {
    throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, `${fieldName} must contain exactly 10 digits`);
  }
  return normalized;
}

/** SSRF-safe Google Ads API origin allowlist (live: https://googleads.googleapis.com; synthetic: loopback). */
export function resolveAllowedGoogleAdsBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new GoogleAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new GoogleAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new GoogleAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://googleads.googleapis.com');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new GoogleAdsOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only Google Ads OAuth 2.0 + Developer Token Connector Service. */
export class GoogleAdsOAuthConnectorService {
  private readonly destinationBridge: AdsConnectorDestinationBridge;

  constructor(
    private readonly source: GoogleAdsConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: GoogleAdsHttpFetcher = defaultGoogleAdsFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly bindingRecorder: GoogleAdsLiveBindingRecorder | null = null,
    destinationBridge: AdsConnectorDestinationBridge | null = null,
  ) {
    this.destinationBridge = destinationBridge ?? new AdsConnectorDestinationBridge(null, null);
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectGoogleAdsOAuthInput): Promise<GoogleAdsOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const customerId = normalizeGoogleAdsCustomerId(input?.customerId, 'customerId');
    const loginCustomerId = this.validateOptionalLoginCustomerId(input?.loginCustomerId);
    const developerToken = this.validateSecret(input?.developerToken, 'developerToken', 512);
    const accessToken = this.validateSecret(input?.accessToken, 'accessToken', 4096);
    const baseUrl = resolveAllowedGoogleAdsBaseUrl(executionMode, input?.baseUrl);

    await this.executeGaqlSearch(baseUrl, customerId, accessToken, developerToken, loginCustomerId, 1, 'discovery');
    const route: SourceConnection['route'] = executionMode === 'live' ? 'google-ads-live' : 'google-ads-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'google-ads', route, pageId: customerId }));
    const bundle: GoogleAdsOAuthStoredBundle = {
      strategy: 'oauth2-bundle', accessToken, tokenType: 'Bearer', scopes: GOOGLE_ADS_READ_SCOPES,
      expiresAt: null, customerId, loginCustomerId, developerToken, baseUrl,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
      resourceId: customerId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
        accountScope: customerId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, customerId, loginCustomerId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateGoogleAdsOAuthInput): Promise<GoogleAdsOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const accessToken = this.validateSecret(input?.accessToken, 'accessToken', 4096);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedGoogleAdsBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    const developerToken = input?.developerToken !== undefined
      ? this.validateSecret(input.developerToken, 'developerToken', 512)
      : lease.bundle.developerToken;
    const loginCustomerId = input?.loginCustomerId !== undefined
      ? this.validateOptionalLoginCustomerId(input.loginCustomerId)
      : lease.bundle.loginCustomerId;
    await this.executeGaqlSearch(baseUrl, connection.pageId, accessToken, developerToken, loginCustomerId, 1, 'discovery');

    const nextBundle: GoogleAdsOAuthStoredBundle = {
      strategy: 'oauth2-bundle', accessToken, tokenType: 'Bearer', scopes: GOOGLE_ADS_READ_SCOPES,
      expiresAt: null, customerId: connection.pageId, loginCustomerId, developerToken, baseUrl,
    };
    let metadata;
    try { metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion); }
    catch (error) { throw this.mapBrokerError(error); }
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
        accountScope: connection.pageId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, connection.pageId, loginCustomerId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<GoogleAdsOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'google-ads') {
      throw new GoogleAdsOAuthConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    if (this.bindingRecorder?.revokeBinding) {
      try { await this.bindingRecorder.revokeBinding(actor, connection.id); }
      catch (error) { if ((error as { code?: string })?.code !== 'BINDING_NOT_FOUND') throw new GoogleAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 503); }
    }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, null, credentialVersion, 'revoked', executionMode, false, this.now().toISOString());
  }

  async syncCampaigns(ctx: AuthContext | null, connectionId: string, input: SyncGoogleAdsOAuthInput = {}): Promise<GoogleAdsOAuthCampaignSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync', 'read']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CAMPAIGNS_PER_SYNC) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CAMPAIGNS_PER_SYNC}`);
    }
    let lookbackDays: number;
    try { lookbackDays = normalizeLookbackDays(input.lookbackDays); }
    catch (err) { throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, (err as Error).message); }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedGoogleAdsBaseUrl(executionMode, lease.bundle.baseUrl);
    const syncedAtDate = this.now();
    const syncedAt = syncedAtDate.toISOString();
    const cpKey = {
      workspaceId: actor.workspaceId, connectionId: connection.id,
      connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, resourceScope: connection.pageId,
    };
    const leaseOwner = buildSyncLeaseOwner(GOOGLE_ADS_OAUTH_CONNECTOR_ID, actor.userId, input.leaseOwner);
    const leaseTtlMs = input.leaseTtlMs ?? DEFAULT_CHECKPOINT_LEASE_TTL_MS;

    try {
      return await this.destinationBridge.withCheckpointLease(cpKey, leaseOwner, leaseTtlMs, async (checkpointLease) => {
        const inc = await this.destinationBridge.readIncrementalWindow(cpKey, { now: syncedAtDate, lookbackDays });
        const rows = (await this.executeGaqlSearch(
          baseUrl, connection.pageId, lease.bundle.accessToken, lease.bundle.developerToken,
          lease.bundle.loginCustomerId, limit, 'reporting', inc.reportingSinceDate, inc.reportingUntilDate, syncedAtDate,
        )).slice(0, limit);
        const persistence = await this.destinationBridge.persistBatch({
          workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
          provider: 'google-ads', advertiserScope: connection.pageId, credentialVersion: lease.metadata.credentialVersion,
          executionMode, rows, queryShape: 'google_ads.oauth.campaign_search', syncedAt, checkpointLease,
        });
        return {
          connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
          customerId: connection.pageId, executionMode, campaignsCount: rows.length,
          attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN', syncedAt,
          persistence, syncOutcome: persistence.syncOutcome, cursorWatermark: persistence.cursorWatermark,
        };
      });
    } catch (error) {
      if (isCheckpointLeaseConflict(error)) {
        throw new GoogleAdsOAuthConnectorError('CHECKPOINT_LEASE_CONFLICT', 409, 'CHECKPOINT_LEASE_CONFLICT: Checkpoint lease held by another active sync');
      }
      throw error;
    }
  }

  private async executeGaqlSearch(
    baseUrl: string, customerId: string, accessToken: string, developerToken: string, loginCustomerId: string | null, limit: number,
    queryMode: 'discovery' | 'reporting' = 'reporting', reportingSinceDate: string | null = null,
    reportingUntilDate: string | null = null, asOf: Date = this.now(),
  ): Promise<unknown[]> {
    const apiVersion = resolveGoogleAdsApiVersion();
    const url = new URL(`/${apiVersion}/customers/${encodeURIComponent(customerId)}/googleAds:search`, baseUrl);
    const headers: Record<string, string> = {
      accept: 'application/json', 'content-type': 'application/json',
      authorization: `Bearer ${accessToken}`, 'developer-token': developerToken,
    };
    if (loginCustomerId) headers['login-customer-id'] = loginCustomerId;
    const query = queryMode === 'discovery'
      ? `SELECT campaign.id, campaign.name, campaign.status FROM campaign LIMIT ${limit}`
      : buildGoogleAdsReportingGaql({ limit, reportingSinceDate, reportingUntilDate, asOf });

    const collected: unknown[] = [];
    const seenTokens = new Set<string>();
    const maxPages = queryMode === 'reporting' ? 10 : 1;
    let pageToken: string | null = null;
    for (let page = 0; page < maxPages && collected.length < limit; page += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
      let response: GoogleAdsHttpResponse;
      try {
        response = await this.fetcher(url.toString(), {
          method: 'POST', headers,
          body: JSON.stringify(pageToken ? { query, pageToken } : { query }),
          redirect: 'error', signal: controller.signal,
        });
      } catch { throw new GoogleAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Google Ads API endpoint'); }
      finally { clearTimeout(timer); }
      if (response.status === 401 || response.status === 403) throw new GoogleAdsOAuthConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Google Ads API rejected the OAuth or developer token');
      if (!response.ok) throw new GoogleAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 502, `Google Ads API returned HTTP ${response.status}`);
      let payload: unknown;
      try { payload = await response.json(); } catch { throw new GoogleAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Google Ads API'); }
      const serialized = JSON.stringify(payload);
      if (serialized.includes(accessToken) || serialized.includes(developerToken)) throw new GoogleAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
      if (!isRecord(payload)) throw new GoogleAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads search response must be a JSON object');
      if (isRecord(payload.error)) {
        const status = payload.error.status;
        if (status === 'UNAUTHENTICATED' || status === 'PERMISSION_DENIED') throw new GoogleAdsOAuthConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Google Ads API authentication/permission error');
        throw new GoogleAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads API returned an error payload');
      }
      if (payload.results !== undefined) {
        if (!Array.isArray(payload.results)) throw new GoogleAdsOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads search results must be an array');
        collected.push(...payload.results);
      }
      const nextToken = typeof payload.nextPageToken === 'string' ? payload.nextPageToken.trim() : '';
      if (!nextToken || seenTokens.has(nextToken)) break;
      seenTokens.add(nextToken);
      pageToken = nextToken;
    }
    return collected.slice(0, limit);
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new GoogleAdsOAuthConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new GoogleAdsOAuthConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new GoogleAdsOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof GoogleAdsOAuthConnectorError) throw error;
      throw new GoogleAdsOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateOptionalLoginCustomerId(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    return normalizeGoogleAdsCustomerId(raw, 'loginCustomerId');
  }
  private validateSecret(value: unknown, fieldName: string, maxLen: number): string {
    if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > maxLen || /[\s\x00-\x1f\x7f]/.test(value.trim())) {
      throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, `${fieldName} format is invalid`);
    }
    return value.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new GoogleAdsOAuthConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'google-ads-live' : 'google-ads-synthetic';
    if (connection.route !== expectedRoute) throw new GoogleAdsOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'google-ads') throw new GoogleAdsOAuthConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new GoogleAdsOAuthConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<GoogleAdsOAuthStoredBundle>> {
    try {
      return await this.broker.resolve<GoogleAdsOAuthStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new GoogleAdsOAuthConnectorError(mapped[0], mapped[1]);
      throw new GoogleAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): GoogleAdsOAuthConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new GoogleAdsOAuthConnectorError(mapped[0], mapped[1]) : new GoogleAdsOAuthConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, customerId: string, loginCustomerId: string | null, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, liveBindingRecorded: boolean, validatedAt: string): GoogleAdsOAuthConnectionResult {
    return { connectionId, provider: 'google-ads', connectorId: GOOGLE_ADS_OAUTH_CONNECTOR_ID, authStrategy: 'oauth2-bundle', customerId, loginCustomerId, credentialVersion, status, executionMode, liveBindingRecorded, validatedAt };
  }
}

export class GoogleAdsOAuthSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = GOOGLE_ADS_OAUTH_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<GoogleAdsOAuthConnectorService, 'syncCampaigns'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'google-ads') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'oauth2-bundle';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncCampaigns(ctx, connection.id);
      const p = synced.persistence;
      const state = p.syncOutcome === 'partial_persistence'
        ? 'PARTIAL'
        : p.syncOutcome === 'reauthorization_required'
          ? 'REAUTHORIZATION_REQUIRED'
          : 'COMPLETED';
      return {
        connectorId: this.connectorId, state, recordsAcquired: synced.campaignsCount,
        counts: {
          pagesProcessed: 1, recordsAcquired: synced.campaignsCount, recordsPersisted: p.recordsPersisted,
          newlyAdmitted: p.newlyAdmitted, duplicates: p.duplicates, failedRecords: p.failedRecords + p.invalidReportingRows,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        syncOutcome: synced.syncOutcome, cursorWatermark: synced.cursorWatermark,
        nextAction: formatAdsSyncNextAction('Google Ads OAuth', p),
      };
    } catch (error) {
      const mapped = error instanceof GoogleAdsOAuthConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
