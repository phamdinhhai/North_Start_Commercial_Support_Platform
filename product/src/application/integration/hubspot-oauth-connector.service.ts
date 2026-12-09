import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type OAuth2CredentialBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncHandler } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import {
  ExternalCrmObservationNormalizer,
  type CrmObservationDiagnostic,
  type NormalizedHubSpotCrmObservation,
} from './external-crm-observation-normalizer';
import {
  defaultHubSpotFetcher,
  type HubSpotConnectorSourcePort,
  type HubSpotHttpFetcher,
  type HubSpotHttpResponse,
} from './hubspot-private-app-connector.service';

export const HUBSPOT_OAUTH_CONNECTOR_SERVICE = Symbol('HUBSPOT_OAUTH_CONNECTOR_SERVICE');
export const HUBSPOT_OAUTH_CONNECTOR_ID = 'hubspot-oauth';

const DEFAULT_LIVE_BASE_URL = 'https://api.hubapi.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const HUBSPOT_OAUTH_READ_SCOPES: readonly string[] = [
  'crm.objects.contacts.read',
  'crm.objects.companies.read',
  'crm.objects.deals.read',
];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PORTAL_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_OBJECTS_PER_SYNC = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type HubSpotOAuthConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class HubSpotOAuthConnectorError extends Error {
  constructor(readonly code: HubSpotOAuthConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'HubSpotOAuthConnectorError';
  }
}

export interface ConnectHubSpotOAuthInput { readonly portalId: string; readonly accessToken: string; readonly baseUrl?: string; }
export interface RotateHubSpotOAuthInput { readonly accessToken: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncHubSpotOAuthCrmInput { readonly limit?: number; }
export interface HubSpotOAuthConnectionResult {
  readonly connectionId: string; readonly provider: 'hubspot'; readonly connectorId: typeof HUBSPOT_OAUTH_CONNECTOR_ID;
  readonly authStrategy: 'oauth2-bundle'; readonly portalId: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface HubSpotOAuthCrmSyncResult {
  readonly connectionId: string; readonly provider: 'hubspot'; readonly connectorId: typeof HUBSPOT_OAUTH_CONNECTOR_ID;
  readonly portalId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly contactsCount: number; readonly companiesCount: number; readonly dealsCount: number; readonly totalRecordsAcquired: number;
  /** ADR-013 (ID-2) — External CRM fields remain explicitly observed-only, never authoritative over native CRM. */
  readonly fieldAuthority: 'external_observed';
  /** I-10 / ADR-013 (ID-2) — CRM contacts are never treated as canonical Lead equivalents. */
  readonly contactLeadEquivalent: false;
  /** I-06 / ADR-013 (ID-2) — No automatic canonical merge or CRM overwrite is ever performed. */
  readonly canonicalMergeApplied: false;
  /** I-05 / ADR-013 Part D — External deletions are quarantined, never delete canonical records. */
  readonly canonicalDeletionApplied: false;
  readonly crmWritesAttempted: 0;
  readonly normalizedObservations: readonly NormalizedHubSpotCrmObservation[];
  readonly normalizationDiagnostics: readonly CrmObservationDiagnostic[];
  readonly invalidRecords: number;
  readonly duplicateRecords: number;
  readonly recordsPersisted: 0;
  readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
}
interface HubSpotOAuthStoredBundle extends OAuth2CredentialBundle {
  readonly portalId: string;
  readonly baseUrl: string;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [HubSpotOAuthConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [HubSpotOAuthConnectorErrorCode, number]>> = {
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

/** SSRF-safe HubSpot API origin allowlist (live: https://api.hubapi.com; synthetic: loopback). */
export function resolveAllowedHubSpotOAuthBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new HubSpotOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new HubSpotOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new HubSpotOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://api.hubapi.com');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new HubSpotOAuthConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only HubSpot OAuth 2.0 Connector Service (ADR-013, I-10 / ADR-013 (ID-2)). */
export class HubSpotOAuthConnectorService {
  constructor(
    private readonly source: HubSpotConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: HubSpotHttpFetcher = defaultHubSpotFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly normalizer: ExternalCrmObservationNormalizer = new ExternalCrmObservationNormalizer(),
  ) {}

  async validateAndConnect(ctx: AuthContext | null, input: ConnectHubSpotOAuthInput): Promise<HubSpotOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    const portalId = this.validatePortalId(input?.portalId);
    const token = this.validateToken(input?.accessToken);
    const baseUrl = resolveAllowedHubSpotOAuthBaseUrl(executionMode, input?.baseUrl);

    await this.probeReadOnlyContacts(baseUrl, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'hubspot-oauth' : 'hubspot-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'hubspot', route, pageId: portalId }));
    const bundle: HubSpotOAuthStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer',
      scopes: HUBSPOT_OAUTH_READ_SCOPES, expiresAt: null, portalId, baseUrl,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
      resourceId: portalId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return this.connectionResult(connection.id, portalId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateHubSpotOAuthInput): Promise<HubSpotOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.accessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new HubSpotOAuthConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedHubSpotOAuthBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    await this.probeReadOnlyContacts(baseUrl, token);

    const nextBundle: HubSpotOAuthStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer',
      scopes: HUBSPOT_OAUTH_READ_SCOPES, expiresAt: null, portalId: connection.pageId, baseUrl,
    };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<HubSpotOAuthConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'hubspot') {
      throw new HubSpotOAuthConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, credentialVersion, 'revoked', executionMode, this.now().toISOString());
  }

  async syncCrmContext(ctx: AuthContext | null, connectionId: string, input: SyncHubSpotOAuthCrmInput = {}): Promise<HubSpotOAuthCrmSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_OBJECTS_PER_SYNC) {
      throw new HubSpotOAuthConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_OBJECTS_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedHubSpotOAuthBaseUrl(executionMode, lease.bundle.baseUrl);
    const token = lease.bundle.accessToken;

    const [contacts, companies, deals] = await Promise.all([
      this.fetchObjectRows(baseUrl, token, 'contacts', limit),
      this.fetchObjectRows(baseUrl, token, 'companies', limit),
      this.fetchObjectRows(baseUrl, token, 'deals', limit),
    ]);
    const syncedAt = this.now().toISOString();
    const normalized = this.normalizer.normalizeHubSpotBatch({
      workspaceId: actor.workspaceId,
      connectionId: connection.id,
      portalId: connection.pageId,
      connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
      observedAt: syncedAt,
      contacts,
      companies,
      deals,
    });
    const contactsCount = contacts.length;
    const companiesCount = companies.length;
    const dealsCount = deals.length;
    return {
      connectionId: connection.id, provider: 'hubspot', connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
      portalId: connection.pageId, executionMode, contactsCount, companiesCount, dealsCount,
      totalRecordsAcquired: contactsCount + companiesCount + dealsCount,
      fieldAuthority: 'external_observed', contactLeadEquivalent: false, canonicalMergeApplied: false,
      canonicalDeletionApplied: false, crmWritesAttempted: 0,
      normalizedObservations: normalized.observations,
      normalizationDiagnostics: normalized.diagnostics,
      invalidRecords: normalized.invalidCount,
      duplicateRecords: normalized.duplicateCount,
      recordsPersisted: 0,
      completeness: 'UNKNOWN', syncedAt,
    };
  }

  private async probeReadOnlyContacts(baseUrl: string, token: string): Promise<void> {
    const url = new URL('/crm/v3/objects/contacts', baseUrl);
    url.searchParams.set('limit', '1');
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.results)) {
      throw new HubSpotOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'HubSpot contacts probe missing results array');
    }
  }

  private async fetchObjectRows(baseUrl: string, token: string, objectType: 'contacts' | 'companies' | 'deals', limit: number): Promise<unknown[]> {
    const url = new URL(`/crm/v3/objects/${objectType}`, baseUrl);
    url.searchParams.set('limit', String(limit));
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.results)) {
      throw new HubSpotOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, `HubSpot ${objectType} response missing results array`);
    }
    return payload.results.slice(0, limit);
  }

  private async executeBoundedGet(url: string, token: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: HubSpotHttpResponse;
    try {
      response = await this.fetcher(url, {
        method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${token}` },
        redirect: 'error', signal: controller.signal,
      });
    } catch { throw new HubSpotOAuthConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach HubSpot API endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 401 || response.status === 403) {
      throw new HubSpotOAuthConnectorError('TOKEN_VALIDATION_FAILED', 401, 'HubSpot rejected the OAuth access token');
    }
    if (!response.ok) throw new HubSpotOAuthConnectorError('PROVIDER_UNAVAILABLE', 502, `HubSpot API returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new HubSpotOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from HubSpot API'); }
    if (JSON.stringify(payload).includes(token)) throw new HubSpotOAuthConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new HubSpotOAuthConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new HubSpotOAuthConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const runtime = this.resolveRuntime();
      if (runtime.providerExecutionMode === 'disabled') throw new HubSpotOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return runtime.providerExecutionMode;
    } catch (error) {
      if (error instanceof HubSpotOAuthConnectorError) throw error;
      throw new HubSpotOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validatePortalId(portalId: unknown): string {
    if (typeof portalId !== 'string' || !PORTAL_ID_RE.test(portalId.trim())) throw new HubSpotOAuthConnectorError('INPUT_INVALID', 400, 'portalId must be a valid identifier');
    return portalId.trim();
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 4096 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new HubSpotOAuthConnectorError('INPUT_INVALID', 400, 'accessToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new HubSpotOAuthConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'hubspot-oauth' : 'hubspot-synthetic';
    if (connection.route !== expectedRoute) throw new HubSpotOAuthConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'hubspot') throw new HubSpotOAuthConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new HubSpotOAuthConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<HubSpotOAuthStoredBundle>> {
    try {
      return await this.broker.resolve<HubSpotOAuthStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: HUBSPOT_OAUTH_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new HubSpotOAuthConnectorError(mapped[0], mapped[1]);
      throw new HubSpotOAuthConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): HubSpotOAuthConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new HubSpotOAuthConnectorError(mapped[0], mapped[1]) : new HubSpotOAuthConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, portalId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, validatedAt: string): HubSpotOAuthConnectionResult {
    return { connectionId, provider: 'hubspot', connectorId: HUBSPOT_OAUTH_CONNECTOR_ID, authStrategy: 'oauth2-bundle', portalId, credentialVersion, status, executionMode, validatedAt };
  }
}

export class HubSpotOAuthSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = HUBSPOT_OAUTH_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<HubSpotOAuthConnectorService, 'syncCrmContext'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'hubspot') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'oauth2-bundle';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncCrmContext(ctx, connection.id);
      return {
        connectorId: this.connectorId, state: 'COMPLETED', recordsAcquired: synced.totalRecordsAcquired,
        counts: {
          pagesProcessed: 3,
          recordsAcquired: synced.totalRecordsAcquired,
          recordsPersisted: synced.recordsPersisted,
          newlyAdmitted: 0,
          duplicates: synced.duplicateRecords,
          failedRecords: synced.invalidRecords,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        nextAction: `Chỉ đọc/đếm & chuẩn hóa ADR-013 (chưa lưu DB đích, recordsPersisted=0/${synced.totalRecordsAcquired}): đã đọc ${synced.contactsCount} danh bạ, ${synced.companiesCount} công ty, ${synced.dealsCount} cơ hội qua HubSpot OAuth (fieldAuthority=external_observed, không tự hợp nhất theo ADR-013/ID-2); độ đầy đủ là UNKNOWN.`,
      };
    } catch (error) {
      const mapped = error instanceof HubSpotOAuthConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
