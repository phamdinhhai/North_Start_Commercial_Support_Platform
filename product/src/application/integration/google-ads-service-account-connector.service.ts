import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type ResolvedCredentialLease, type ServiceAccountBundle,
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
  AdsConnectorDestinationBridge, formatAdsSyncNextAction, type AdsBridgePersistResult,
} from './ads-connector-destination.bridge';
import { buildGoogleAdsReportingGaql, resolveGoogleAdsApiVersion } from './ads-protocol-helpers';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import {
  defaultGoogleAdsFetcher, normalizeGoogleAdsCustomerId, type GoogleAdsConnectorSourcePort,
  type GoogleAdsHttpFetcher, type GoogleAdsHttpResponse, type GoogleAdsLiveBindingRecorder,
} from './google-ads-oauth-connector.service';
import {
  exchangeGoogleAdsSaAccessToken, GoogleAdsSaProtocolError, resolveGoogleAdsSaTokenEndpoint,
  validateGoogleAdsSaPrivateKey, validateOptionalGoogleAdsSaDeveloperToken,
} from './google-ads-sa-auth';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export const GOOGLE_ADS_SA_CONNECTOR_SERVICE = Symbol('GOOGLE_ADS_SA_CONNECTOR_SERVICE');
export const GOOGLE_ADS_SA_CONNECTOR_ID = 'google-ads-service-account';

const DEFAULT_LIVE_BASE_URL = 'https://googleads.googleapis.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const GOOGLE_ADS_READ_SCOPES: readonly string[] = ['https://www.googleapis.com/auth/adwords'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/;
const MAX_CAMPAIGNS_PER_SYNC = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type GoogleAdsServiceAccountConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class GoogleAdsServiceAccountConnectorError extends Error {
  constructor(readonly code: GoogleAdsServiceAccountConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'GoogleAdsServiceAccountConnectorError';
  }
}

export interface ConnectGoogleAdsServiceAccountInput {
  readonly customerId: string; readonly clientEmail: string; readonly projectId: string;
  readonly privateKeyPem: string; readonly developerToken?: string;
  readonly loginCustomerId?: string; readonly baseUrl?: string;
}
export interface RotateGoogleAdsServiceAccountInput {
  readonly privateKeyPem: string; readonly clientEmail?: string; readonly projectId?: string;
  readonly developerToken?: string; readonly loginCustomerId?: string;
  readonly baseUrl?: string; readonly expectedVersion?: number;
}
export interface SyncGoogleAdsServiceAccountInput { readonly limit?: number; }
export interface GoogleAdsServiceAccountConnectionResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_SA_CONNECTOR_ID;
  readonly authStrategy: 'service-account'; readonly customerId: string; readonly clientEmail: string;
  readonly projectId: string; readonly credentialVersion: number; readonly status: 'active' | 'revoked';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly liveBindingRecorded: boolean; readonly validatedAt: string;
}
export interface GoogleAdsServiceAccountSyncResult {
  readonly connectionId: string; readonly provider: 'google-ads'; readonly connectorId: typeof GOOGLE_ADS_SA_CONNECTOR_ID;
  readonly customerId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly campaignsCount: number;
  /** OPEN: MM-1 — Attribution remains explicitly UNKNOWN; never inferred from ad reporting. */
  readonly attributionState: 'UNKNOWN';
  readonly adMutationsAttempted: 0; readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
  readonly persistence: AdsBridgePersistResult;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
}
interface GoogleAdsSaStoredBundle extends ServiceAccountBundle {
  readonly customerId: string;
  readonly developerToken: string | null;
  readonly loginCustomerId: string | null;
  readonly baseUrl: string;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [GoogleAdsServiceAccountConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [GoogleAdsServiceAccountConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400], SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

/** Validates PEM structure & cryptographic key parsing without echoing private key material. */
export function validateServiceAccountPem(raw: unknown): string {
  try {
    return validateGoogleAdsSaPrivateKey(raw);
  } catch (error) {
    if (error instanceof GoogleAdsSaProtocolError) {
      throw new GoogleAdsServiceAccountConnectorError(error.code, error.status, error.message);
    }
    throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'privateKeyPem format is invalid');
  }
}

/** SSRF-safe Google Ads Service Account origin allowlist (live: https://googleads.googleapis.com; synthetic: loopback). */
export function resolveAllowedGoogleAdsSaBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new GoogleAdsServiceAccountConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new GoogleAdsServiceAccountConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new GoogleAdsServiceAccountConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://googleads.googleapis.com');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new GoogleAdsServiceAccountConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only Google Ads Service Account Connector Service with OAuth2 JWT-bearer exchange (Developer Token optional post-Sept 9, 2026). */
export class GoogleAdsServiceAccountConnectorService {
  private readonly destinationBridge: AdsConnectorDestinationBridge;

  constructor(
    private readonly source: GoogleAdsConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: GoogleAdsHttpFetcher = defaultGoogleAdsFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly bindingRecorder: GoogleAdsLiveBindingRecorder | null = null,
    destinationBridge: AdsConnectorDestinationBridge | null = null,
    private readonly resolveDeveloperToken: () => string | undefined = () => process.env.GOOGLE_ADS_DEVELOPER_TOKEN,
  ) {
    this.destinationBridge = destinationBridge ?? new AdsConnectorDestinationBridge(null, null);
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectGoogleAdsServiceAccountInput): Promise<GoogleAdsServiceAccountConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const customerId = this.validateCustomerId(input?.customerId);
    const clientEmail = this.validateEmail(input?.clientEmail);
    const projectId = this.validateProjectId(input?.projectId);
    const privateKeyPem = validateServiceAccountPem(input?.privateKeyPem);
    const developerToken = this.validateDeveloperToken(input?.developerToken ?? this.resolveDeveloperToken());
    const loginCustomerId = this.validateOptionalLoginCustomerId(input?.loginCustomerId);
    const baseUrl = resolveAllowedGoogleAdsSaBaseUrl(executionMode, input?.baseUrl);

    const route: SourceConnection['route'] = executionMode === 'live' ? 'google-ads-live' : 'google-ads-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'google-ads', route, pageId: customerId }));
    const bundle: GoogleAdsSaStoredBundle = {
      strategy: 'service-account', clientEmail, privateKeyPem, projectId,
      scopes: GOOGLE_ADS_READ_SCOPES, customerId, developerToken, loginCustomerId, baseUrl,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      resourceId: customerId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        accountScope: customerId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, customerId, clientEmail, projectId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async rotateCredential(ctx: AuthContext | null, connectionId: string, input: RotateGoogleAdsServiceAccountInput): Promise<GoogleAdsServiceAccountConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const privateKeyPem = validateServiceAccountPem(input?.privateKeyPem);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }

    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const clientEmail = input?.clientEmail !== undefined ? this.validateEmail(input.clientEmail) : lease.bundle.clientEmail;
    const projectId = input?.projectId !== undefined ? this.validateProjectId(input.projectId) : lease.bundle.projectId;
    const developerToken = this.validateDeveloperToken(
      input?.developerToken ?? lease.bundle.developerToken ?? this.resolveDeveloperToken(),
    );
    const loginCustomerId = input?.loginCustomerId !== undefined
      ? this.validateOptionalLoginCustomerId(input.loginCustomerId)
      : lease.bundle.loginCustomerId ?? null;
    const baseUrl = resolveAllowedGoogleAdsSaBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);

    const nextBundle: GoogleAdsSaStoredBundle = {
      strategy: 'service-account', clientEmail, privateKeyPem, projectId,
      scopes: GOOGLE_ADS_READ_SCOPES, customerId: connection.pageId, developerToken, loginCustomerId, baseUrl,
    };
    let metadata;
    try { metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion); }
    catch (error) { throw this.mapBrokerError(error); }
    const recordLiveBinding = Boolean(this.bindingRecorder && executionMode === 'live');
    if (recordLiveBinding && this.bindingRecorder) {
      await this.bindingRecorder.bindReportingAccount(actor, {
        connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        accountScope: connection.pageId, credentialVersion: metadata.credentialVersion, executionMode,
      });
    }
    return this.connectionResult(connection.id, connection.pageId, clientEmail, projectId, metadata.credentialVersion, 'active', executionMode, recordLiveBinding, metadata.rotatedAt);
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<GoogleAdsServiceAccountConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'google-ads') {
      throw new GoogleAdsServiceAccountConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    if (this.bindingRecorder?.revokeBinding) {
      try { await this.bindingRecorder.revokeBinding(actor, connection.id); }
      catch (error) { if ((error as { code?: string })?.code !== 'BINDING_NOT_FOUND') throw new GoogleAdsServiceAccountConnectorError('PROVIDER_UNAVAILABLE', 503); }
    }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, '', '', credentialVersion, 'revoked', executionMode, false, this.now().toISOString());
  }

  async syncCampaigns(ctx: AuthContext | null, connectionId: string, input: SyncGoogleAdsServiceAccountInput = {}): Promise<GoogleAdsServiceAccountSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CAMPAIGNS_PER_SYNC) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CAMPAIGNS_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedGoogleAdsSaBaseUrl(executionMode, lease.bundle.baseUrl);
    const rows = (await this.executeBoundedSearch(baseUrl, connection.pageId, lease.bundle, executionMode, limit)).slice(0, limit);
    const syncedAt = this.now().toISOString();
    const persistence = await this.destinationBridge.persistBatch({
      workspaceId: actor.workspaceId,
      connectionId: connection.id,
      connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      provider: 'google-ads',
      advertiserScope: connection.pageId,
      credentialVersion: lease.metadata.credentialVersion,
      executionMode,
      rows,
      queryShape: 'google_ads.service_account.campaign_search',
      syncedAt,
    });

    return {
      connectionId: connection.id, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
      customerId: connection.pageId, executionMode, campaignsCount: rows.length,
      attributionState: 'UNKNOWN', adMutationsAttempted: 0, completeness: 'UNKNOWN', syncedAt,
      persistence, syncOutcome: persistence.syncOutcome, cursorWatermark: persistence.cursorWatermark,
    };
  }

  private async executeBoundedSearch(
    baseUrl: string, customerId: string, bundle: GoogleAdsSaStoredBundle,
    executionMode: Exclude<ProviderExecutionMode, 'disabled'>, limit: number,
  ): Promise<unknown[]> {
    const developerToken = this.validateDeveloperToken(bundle.developerToken ?? this.resolveDeveloperToken());
    validateServiceAccountPem(bundle.privateKeyPem);
    const tokenEndpoint = resolveGoogleAdsSaTokenEndpoint(executionMode, baseUrl);
    let accessToken: string;
    try {
      accessToken = await exchangeGoogleAdsSaAccessToken({
        fetcher: this.fetcher,
        clientEmail: bundle.clientEmail,
        privateKeyPem: bundle.privateKeyPem,
        scopes: bundle.scopes,
        tokenEndpoint,
        now: this.now,
        timeoutMs: DEFAULT_TIMEOUT_MS,
      });
    } catch (error) {
      if (error instanceof GoogleAdsSaProtocolError) {
        throw new GoogleAdsServiceAccountConnectorError(error.code, error.status, error.message);
      }
      throw new GoogleAdsServiceAccountConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Service account OAuth2 token exchange failed');
    }

    const apiVersion = resolveGoogleAdsApiVersion();
    const url = new URL(`/${apiVersion}/customers/${encodeURIComponent(customerId)}/googleAds:search`, baseUrl);
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${accessToken}`,
      'x-goog-user-project': bundle.projectId,
    };
    if (developerToken) headers['developer-token'] = developerToken;
    if (bundle.loginCustomerId) headers['login-customer-id'] = bundle.loginCustomerId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: GoogleAdsHttpResponse;
    try {
      response = await this.fetcher(url.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: buildGoogleAdsReportingGaql({ limit, asOf: this.now() }),
        }),
        redirect: 'error',
        signal: controller.signal,
      });
    } catch { throw new GoogleAdsServiceAccountConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Google Ads API endpoint'); }
    finally { clearTimeout(timer); }

    if (response.status === 401 || response.status === 403) {
      throw new GoogleAdsServiceAccountConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Google Ads API rejected the exchanged access token or developer token');
    }
    if (!response.ok) throw new GoogleAdsServiceAccountConnectorError('PROVIDER_UNAVAILABLE', 502, `Google Ads API returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new GoogleAdsServiceAccountConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Google Ads API'); }
    const serialized = JSON.stringify(payload);
    if (
      serialized.includes(bundle.privateKeyPem) ||
      (developerToken !== null && serialized.includes(developerToken)) ||
      serialized.includes(accessToken) ||
      serialized.includes('BEGIN PRIVATE KEY') ||
      serialized.includes('BEGIN RSA PRIVATE KEY')
    ) {
      throw new GoogleAdsServiceAccountConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    }
    if (!isRecord(payload)) throw new GoogleAdsServiceAccountConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads search response must be a JSON object');
    if (isRecord(payload.error)) {
      const status = payload.error.status;
      if (status === 'UNAUTHENTICATED' || status === 'PERMISSION_DENIED') {
        throw new GoogleAdsServiceAccountConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Google Ads API authentication/permission error');
      }
      throw new GoogleAdsServiceAccountConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads API returned an error payload');
    }
    if (payload.results === undefined) return [];
    if (!Array.isArray(payload.results)) throw new GoogleAdsServiceAccountConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Google Ads search results must be an array');
    return payload.results;
  }

  private validateDeveloperToken(raw: unknown): string | null {
    try {
      return validateOptionalGoogleAdsSaDeveloperToken(raw);
    } catch (error) {
      if (error instanceof GoogleAdsSaProtocolError) {
        throw new GoogleAdsServiceAccountConnectorError(error.code, error.status, error.message);
      }
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'developerToken format is invalid');
    }
  }
  private validateOptionalLoginCustomerId(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    try { return normalizeGoogleAdsCustomerId(raw, 'loginCustomerId'); }
    catch { throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'loginCustomerId must contain exactly 10 digits'); }
  }
  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new GoogleAdsServiceAccountConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new GoogleAdsServiceAccountConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new GoogleAdsServiceAccountConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof GoogleAdsServiceAccountConnectorError) throw error;
      throw new GoogleAdsServiceAccountConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateCustomerId(raw: unknown): string {
    try { return normalizeGoogleAdsCustomerId(raw, 'customerId'); }
    catch { throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'customerId must contain exactly 10 digits'); }
  }
  private validateEmail(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim().length > 256 || !EMAIL_RE.test(raw.trim())) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'clientEmail must be a valid email address');
    }
    return raw.trim();
  }
  private validateProjectId(raw: unknown): string {
    if (typeof raw !== 'string' || !PROJECT_ID_RE.test(raw.trim())) {
      throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'projectId must be a valid GCP project identifier');
    }
    return raw.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new GoogleAdsServiceAccountConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'google-ads-live' : 'google-ads-synthetic';
    if (connection.route !== expectedRoute) throw new GoogleAdsServiceAccountConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'google-ads') throw new GoogleAdsServiceAccountConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new GoogleAdsServiceAccountConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<GoogleAdsSaStoredBundle>> {
    try {
      return await this.broker.resolve<GoogleAdsSaStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: GOOGLE_ADS_SA_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new GoogleAdsServiceAccountConnectorError(mapped[0], mapped[1]);
      throw new GoogleAdsServiceAccountConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): GoogleAdsServiceAccountConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new GoogleAdsServiceAccountConnectorError(mapped[0], mapped[1]) : new GoogleAdsServiceAccountConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, customerId: string, clientEmail: string, projectId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, liveBindingRecorded: boolean, validatedAt: string): GoogleAdsServiceAccountConnectionResult {
    return { connectionId, provider: 'google-ads', connectorId: GOOGLE_ADS_SA_CONNECTOR_ID, authStrategy: 'service-account', customerId, clientEmail, projectId, credentialVersion, status, executionMode, liveBindingRecorded, validatedAt };
  }
}

export class GoogleAdsServiceAccountSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = GOOGLE_ADS_SA_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<GoogleAdsServiceAccountConnectorService, 'syncCampaigns'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'google-ads') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'service-account';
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
          newlyAdmitted: p.newlyAdmitted, duplicates: p.duplicates, failedRecords: p.failedRecords,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        syncOutcome: synced.syncOutcome, cursorWatermark: synced.cursorWatermark,
        nextAction: formatAdsSyncNextAction('Google Ads Service Account', p),
      };
    } catch (error) {
      const mapped = error instanceof GoogleAdsServiceAccountConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
