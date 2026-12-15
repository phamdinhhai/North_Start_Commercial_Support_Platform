import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type OAuth2CredentialBundle, type PageAccessTokenBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import type { ConnectorCheckpointStorePort } from '../../ports/connector-destination';
import {
  IntegrationSyncError, type ConnectorSyncDispatchOutcome,
  type ConnectorSyncHandler, type ConnectorSyncOutcome,
} from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import {
  SourceIntegrationError, type SourceConnection, type SourceReceipt,
} from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { isMetaAuthErrorCode, isMetaRateLimitErrorCode, resolveMetaGraphApiVersion } from './ads-protocol-helpers';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { canAdvanceSyncCheckpoint, classifyConnectorSyncOutcome } from './connector-sync-outcome';
import {
  buildMetaLeadgenObservation,
  extractSafeId,
  extractSafeText,
  isRecord,
  META_LEAD_ADS_CONNECTOR_ID,
  META_LEAD_ADS_REQUIRED_SCOPES,
  META_MESSENGER_EXCLUDED_SCOPE,
} from './meta-lead-ads-normalizer';
import type { MetaGraphHttpFetcher, MetaGraphHttpResponse } from './meta-system-user-connector.service';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export { META_LEAD_ADS_CONNECTOR_ID, META_LEAD_ADS_REQUIRED_SCOPES, META_MESSENGER_EXCLUDED_SCOPE };
export const META_LEAD_ADS_CONNECTOR_SERVICE = Symbol('META_LEAD_ADS_CONNECTOR_SERVICE');

const DEFAULT_LIVE_BASE_URL = 'https://graph.facebook.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_FORMS_PER_SYNC = 100;
const MAX_LEADS_PER_FORM = 50;
const DEFAULT_TIMEOUT_MS = 10_000;

export type MetaLeadAdsConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'RATE_LIMITED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class MetaLeadAdsConnectorError extends Error {
  constructor(readonly code: MetaLeadAdsConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'MetaLeadAdsConnectorError';
  }
}

export interface ConnectMetaLeadAdsInput { readonly pageId: string; readonly pageAccessToken: string; readonly baseUrl?: string; }
export interface RotateMetaLeadAdsInput { readonly pageAccessToken: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncMetaLeadAdsInput { readonly limit?: number; }
export interface MetaLeadAdsConnectionResult {
  readonly connectionId: string; readonly provider: 'meta-page'; readonly connectorId: typeof META_LEAD_ADS_CONNECTOR_ID;
  readonly authStrategy: 'page-access-token'; readonly pageId: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly requiredScopes: readonly string[]; readonly validatedAt: string;
}
export interface MetaLeadAdsSyncResult {
  readonly connectionId: string; readonly provider: 'meta-page'; readonly connectorId: typeof META_LEAD_ADS_CONNECTOR_ID;
  readonly pageId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fetchedForms: number;
  readonly fetchedLeads: number;
  readonly fetchedConversations: number;
  readonly acquiredReceipts: number; readonly duplicateReceipts: number;
  readonly requiredScopes: readonly string[];
  readonly excludedScopes: readonly [typeof META_MESSENGER_EXCLUDED_SCOPE];
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
  readonly completeness: 'UNKNOWN'; readonly syncedAt: string; readonly receipts: readonly SourceReceipt[];
}
export interface MetaLeadAdsConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake(ctx: AuthContext, connectionId: string, value: unknown, options?: { claimResponsibility: boolean }): Promise<SourceReceipt>;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [MetaLeadAdsConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [MetaLeadAdsConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400],
  SOURCE_TRUST_INVALID: ['INPUT_INVALID', 400], SOURCE_NATIVE_INVALID: ['INPUT_INVALID', 400],
  SOURCE_SCOPE_MISMATCH: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], RATE_LIMITED: ['SYNC_UNAVAILABLE', 429],
  PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404],
};

const defaultFetcher: MetaGraphHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

export function resolveAllowedMetaLeadAdsBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new MetaLeadAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new MetaLeadAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new MetaLeadAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://graph.facebook.com');
  }
  return parsed.origin;
}

type MetaLeadAdsStoredOAuthBundle = OAuth2CredentialBundle & {
  readonly pageId?: string;
  readonly baseUrl?: string;
};
type MetaLeadAdsCredentialBundle = PageAccessTokenBundle | MetaLeadAdsStoredOAuthBundle;

function extractMetaLeadAdsCredentials(bundle: MetaLeadAdsCredentialBundle): { readonly token: string; readonly baseUrl?: string } {
  if (bundle.strategy === 'page-access-token') {
    const token = typeof bundle.pageAccessToken === 'string' ? bundle.pageAccessToken.trim() : '';
    if (!token) throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Stored Meta Lead Ads page access token is empty');
    return { token, baseUrl: bundle.baseUrl };
  }
  if (bundle.strategy === 'oauth2-bundle') {
    const token = typeof bundle.accessToken === 'string' ? bundle.accessToken.trim() : '';
    if (!token) throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Stored Meta Lead Ads OAuth access token is empty');
    return { token, baseUrl: typeof bundle.baseUrl === 'string' ? bundle.baseUrl : undefined };
  }
  throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Unsupported Meta Lead Ads credential bundle strategy');
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new MetaLeadAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/**
 * Read-only Meta Lead Ads Connector Service (§13 / W8-E).
 * Routes acquisition strictly to `/{pageId}/leadgen_forms` and `/{formId}/leads`
 * under `leads_retrieval` scope — never Messenger `/conversations` (`pages_messaging`).
 */
export class MetaLeadAdsConnectorService {
  constructor(
    private readonly source: MetaLeadAdsConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: MetaGraphHttpFetcher = defaultFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly checkpoints: ConnectorCheckpointStorePort | null = null,
  ) {}

  async validateAndConnect(ctx: AuthContext | null, input: ConnectMetaLeadAdsInput): Promise<MetaLeadAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const pageId = this.validatePageId(input?.pageId);
    const token = this.validateToken(input?.pageAccessToken);
    const baseUrl = resolveAllowedMetaLeadAdsBaseUrl(executionMode, input?.baseUrl);

    await this.probePageLeadgenForms(baseUrl, pageId, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'meta-page-api' : 'meta-page-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'meta-page', route, pageId }));
    const bundle: PageAccessTokenBundle = { strategy: 'page-access-token', pageId, pageAccessToken: token, baseUrl };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_LEAD_ADS_CONNECTOR_ID,
      resourceId: pageId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return this.connectionResult(connection.id, pageId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateMetaLeadAdsInput): Promise<MetaLeadAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.pageAccessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const { baseUrl: existingBaseUrl } = extractMetaLeadAdsCredentials(lease.bundle);
    const baseUrl = resolveAllowedMetaLeadAdsBaseUrl(executionMode, input?.baseUrl ?? existingBaseUrl);
    await this.probePageLeadgenForms(baseUrl, connection.pageId, token);

    const nextBundle: PageAccessTokenBundle = { strategy: 'page-access-token', pageId: connection.pageId, pageAccessToken: token, baseUrl };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<MetaLeadAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'meta-page') {
      throw new MetaLeadAdsConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, credentialVersion, 'revoked', executionMode, this.now().toISOString());
  }

  /** Backward-compatible entry point delegating to Leadgen Forms acquisition (`/{pageId}/leadgen_forms`). */
  async syncConversations(ctx: AuthContext | null, connectionId: string, input: SyncMetaLeadAdsInput = {}): Promise<MetaLeadAdsSyncResult> {
    return this.syncLeadgenForms(ctx, connectionId, input);
  }

  /** Acquires Lead Ads submissions from `/{pageId}/leadgen_forms` and `/{formId}/leads` (`leads_retrieval` scope). */
  async syncLeadgenForms(ctx: AuthContext | null, connectionId: string, input: SyncMetaLeadAdsInput = {}): Promise<MetaLeadAdsSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_FORMS_PER_SYNC) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_FORMS_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    const route = this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const { token: accessToken, baseUrl: bundleBaseUrl } = extractMetaLeadAdsCredentials(lease.bundle);
    const baseUrl = resolveAllowedMetaLeadAdsBaseUrl(executionMode, bundleBaseUrl);

    const graphVersion = resolveMetaGraphApiVersion();
    const formsUrl = new URL(`/${graphVersion}/${encodeURIComponent(connection.pageId)}/leadgen_forms`, baseUrl);
    formsUrl.searchParams.set('fields', 'id,name,status,leads_count');
    formsUrl.searchParams.set('limit', String(limit));
    const formsPayload = await this.executeBoundedGet(formsUrl.toString(), accessToken);
    if (!isRecord(formsPayload) || !Array.isArray(formsPayload.data)) {
      throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta leadgen_forms response missing data array');
    }

    const boundedForms = formsPayload.data.slice(0, limit);
    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let fetchedLeads = 0;
    let duplicateReceipts = 0;
    let maxCreatedTime: string | null = null;

    for (const formItem of boundedForms) {
      if (!isRecord(formItem)) continue;
      const formId = extractSafeId(formItem.id);
      if (!formId) continue;
      const formName = extractSafeText(formItem.name, `Form ${formId}`);

      const leadsUrl = new URL(`/${graphVersion}/${encodeURIComponent(formId)}/leads`, baseUrl);
      leadsUrl.searchParams.set('fields', 'id,created_time,field_data,ad_id,ad_name,adset_id,campaign_id,campaign_name,form_id,is_organic');
      leadsUrl.searchParams.set('limit', String(MAX_LEADS_PER_FORM));
      const leadsPayload = await this.executeBoundedGet(leadsUrl.toString(), accessToken);
      if (!isRecord(leadsPayload) || !Array.isArray(leadsPayload.data)) {
        throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta leadgen form leads response missing data array');
      }

      for (const rawLead of leadsPayload.data.slice(0, MAX_LEADS_PER_FORM)) {
        if (!isRecord(rawLead)) continue;
        const built = buildMetaLeadgenObservation({
          pageId: connection.pageId, route, executionMode, formId, formName, rawLead, observedAt,
        });
        if (!built) continue;
        fetchedLeads += 1;
        const receipt = await this.callSource(() =>
          this.source.intake(actor, connection.id, built.observation, { claimResponsibility: false }),
        );
        receipts.push(receipt);
        if (receipt.disposition === 'receipt_duplicate') duplicateReceipts += 1;
        if (built.createdTime && (maxCreatedTime === null || built.createdTime > maxCreatedTime)) {
          maxCreatedTime = built.createdTime;
        }
      }
    }

    const acquiredReceipts = receipts.length - duplicateReceipts;
    const syncOutcome = classifyConnectorSyncOutcome({
      state: 'COMPLETED', destinationConfigured: true, recordsFetched: fetchedLeads,
      recordsPersisted: receipts.length, newlyAdmitted: acquiredReceipts, duplicates: duplicateReceipts, failedRecords: 0,
    });

    let cursorWatermark: string | null = null;
    if (canAdvanceSyncCheckpoint(syncOutcome) && maxCreatedTime !== null) {
      cursorWatermark = maxCreatedTime;
      if (this.checkpoints) {
        await this.checkpoints.advanceCheckpoint(
          { workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_LEAD_ADS_CONNECTOR_ID, resourceScope: connection.pageId },
          { cursorWatermark, recordsPersistedDelta: acquiredReceipts, syncOutcome, updatedAt: observedAt },
        );
      }
    }

    return {
      connectionId: connection.id, provider: 'meta-page', connectorId: META_LEAD_ADS_CONNECTOR_ID,
      pageId: connection.pageId, executionMode,
      fetchedForms: boundedForms.length, fetchedLeads, fetchedConversations: boundedForms.length,
      acquiredReceipts, duplicateReceipts,
      requiredScopes: META_LEAD_ADS_REQUIRED_SCOPES, excludedScopes: [META_MESSENGER_EXCLUDED_SCOPE],
      syncOutcome, cursorWatermark, completeness: 'UNKNOWN', syncedAt: observedAt, receipts,
    };
  }

  private async probePageLeadgenForms(baseUrl: string, pageId: string, token: string): Promise<void> {
    const url = new URL(`/${resolveMetaGraphApiVersion()}/${encodeURIComponent(pageId)}/leadgen_forms`, baseUrl);
    url.searchParams.set('fields', 'id,name,status');
    url.searchParams.set('limit', '1');
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta leadgen_forms probe missing data array');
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
    } catch { throw new MetaLeadAdsConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Meta Graph endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 429) throw new MetaLeadAdsConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      const errCode = isRecord(errBody) && isRecord(errBody.error) ? errBody.error.code : undefined;
      if (isMetaRateLimitErrorCode(errCode)) throw new MetaLeadAdsConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
      if (response.status === 401 || response.status === 403 || isMetaAuthErrorCode(errCode)) {
        throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Meta Graph API rejected the Lead Ads token (leads_retrieval required)');
      }
      throw new MetaLeadAdsConnectorError('PROVIDER_UNAVAILABLE', 502, `Meta Graph API returned HTTP ${response.status}`);
    }
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Meta Graph API'); }
    if (JSON.stringify(payload).includes(token)) throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (isRecord(payload) && isRecord(payload.error)) {
      const code = payload.error.code;
      if (isMetaRateLimitErrorCode(code)) throw new MetaLeadAdsConnectorError('RATE_LIMITED', 429, 'Meta Graph API rate limit exceeded; retry later');
      if (isMetaAuthErrorCode(code)) throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Meta Graph API authentication/permission error');
      throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph API returned an error payload');
    }
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new MetaLeadAdsConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new MetaLeadAdsConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: META_LEAD_ADS_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new MetaLeadAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof MetaLeadAdsConnectorError) throw error;
      throw new MetaLeadAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validatePageId(pageId: unknown): string {
    if (typeof pageId !== 'string' || !PAGE_ID_RE.test(pageId.trim())) throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'pageId must be a valid identifier');
    return pageId.trim();
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 4096 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'pageAccessToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): 'meta-page-api' | 'meta-page-synthetic' {
    const expectedRoute = executionMode === 'live' ? 'meta-page-api' : 'meta-page-synthetic';
    if (connection.route !== expectedRoute) throw new MetaLeadAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
    return expectedRoute;
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'meta-page') throw new MetaLeadAdsConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new MetaLeadAdsConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<MetaLeadAdsCredentialBundle>> {
    try {
      return await this.broker.resolve<MetaLeadAdsCredentialBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: META_LEAD_ADS_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new MetaLeadAdsConnectorError(mapped[0], mapped[1]);
      throw new MetaLeadAdsConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): MetaLeadAdsConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new MetaLeadAdsConnectorError(mapped[0], mapped[1]) : new MetaLeadAdsConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, pageId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, validatedAt: string): MetaLeadAdsConnectionResult {
    return {
      connectionId, provider: 'meta-page', connectorId: META_LEAD_ADS_CONNECTOR_ID,
      authStrategy: 'page-access-token', pageId, credentialVersion, status, executionMode,
      requiredScopes: META_LEAD_ADS_REQUIRED_SCOPES, validatedAt,
    };
  }
}

export { MetaLeadAdsConnectorService as MetaLeadAdsOAuthConnectorService };

export class MetaLeadAdsSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = META_LEAD_ADS_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<MetaLeadAdsConnectorService, 'syncConversations'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'meta-page') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null
      && meta.connectorId === this.connectorId
      && (meta.authStrategy === 'page-access-token' || meta.authStrategy === 'oauth2-bundle');
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncConversations(ctx, connection.id);
      return {
        connectorId: this.connectorId, state: 'COMPLETED', recordsAcquired: synced.fetchedLeads,
        counts: {
          pagesProcessed: synced.fetchedForms, recordsAcquired: synced.fetchedLeads, recordsPersisted: synced.receipts.length,
          newlyAdmitted: synced.acquiredReceipts, duplicates: synced.duplicateReceipts, failedRecords: 0,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        syncOutcome: synced.syncOutcome, cursorWatermark: synced.cursorWatermark,
        nextAction: `Đã đồng bộ ${synced.acquiredReceipts} bản ghi Lead Ads mới (${synced.duplicateReceipts} trùng) từ ${synced.fetchedForms} biểu mẫu Meta Leadgen (scope leads_retrieval, outcome=${synced.syncOutcome}); độ đầy đủ vẫn là UNKNOWN.`,
      };
    } catch (error) {
      const mapped = error instanceof MetaLeadAdsConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}
