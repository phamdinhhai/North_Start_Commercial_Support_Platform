import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type PrivateAppTokenBundle, type ResolvedCredentialLease,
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

export const HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE = Symbol('HUBSPOT_PRIVATE_APP_CONNECTOR_SERVICE');
export const HUBSPOT_PRIVATE_APP_CONNECTOR_ID = 'hubspot-private-app';

const DEFAULT_LIVE_BASE_URL = 'https://api.hubapi.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const HUBSPOT_READ_SCOPES: readonly string[] = ['crm.objects.contacts.read', 'crm.objects.companies.read', 'crm.objects.deals.read'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PORTAL_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_OBJECTS_PER_SYNC = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type HubSpotPrivateAppConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class HubSpotPrivateAppConnectorError extends Error {
  constructor(readonly code: HubSpotPrivateAppConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'HubSpotPrivateAppConnectorError';
  }
}

export interface HubSpotHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type HubSpotHttpFetcher = (url: string, init: { readonly method: 'GET'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<HubSpotHttpResponse>;
export interface ConnectHubSpotPrivateAppInput { readonly portalId: string; readonly privateAppToken: string; readonly baseUrl?: string; }
export interface RotateHubSpotPrivateAppInput { readonly privateAppToken: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncHubSpotCrmContextInput { readonly limit?: number; }
export interface HubSpotConnectionResult {
  readonly connectionId: string; readonly provider: 'hubspot'; readonly connectorId: typeof HUBSPOT_PRIVATE_APP_CONNECTOR_ID;
  readonly authStrategy: 'private-app-token'; readonly portalId: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface HubSpotCrmSyncResult {
  readonly connectionId: string; readonly provider: 'hubspot'; readonly connectorId: typeof HUBSPOT_PRIVATE_APP_CONNECTOR_ID;
  readonly portalId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly contactsCount: number; readonly companiesCount: number; readonly dealsCount: number; readonly totalRecordsAcquired: number;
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
export interface HubSpotConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}
interface HubSpotStoredBundle extends PrivateAppTokenBundle { readonly baseUrl: string; }

const BROKER_ERROR_MAP: Readonly<Record<string, [HubSpotPrivateAppConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [HubSpotPrivateAppConnectorErrorCode, number]>> = {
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

export const defaultHubSpotFetcher: HubSpotHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/** SSRF-safe HubSpot API origin allowlist (live: https://api.hubapi.com; synthetic: loopback). */
export function resolveAllowedHubSpotBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new HubSpotPrivateAppConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new HubSpotPrivateAppConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new HubSpotPrivateAppConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://api.hubapi.com');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new HubSpotPrivateAppConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only HubSpot Private App Connector Service (§7, I-10 / ADR-013 (ID-2)). */
export class HubSpotPrivateAppConnectorService {
  constructor(
    private readonly source: HubSpotConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: HubSpotHttpFetcher = defaultHubSpotFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly normalizer: ExternalCrmObservationNormalizer = new ExternalCrmObservationNormalizer(),
  ) {}

  async validateAndConnect(ctx: AuthContext | null, input: ConnectHubSpotPrivateAppInput): Promise<HubSpotConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    const portalId = this.validatePortalId(input?.portalId);
    const token = this.validateToken(input?.privateAppToken);
    const baseUrl = resolveAllowedHubSpotBaseUrl(executionMode, input?.baseUrl);

    await this.probeReadOnlyContacts(baseUrl, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'hubspot-private-app' : 'hubspot-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'hubspot', route, pageId: portalId }));
    const bundle: HubSpotStoredBundle = { strategy: 'private-app-token', privateAppToken: token, portalId, scopes: HUBSPOT_READ_SCOPES, baseUrl };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
      resourceId: portalId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return this.connectionResult(connection.id, portalId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateHubSpotPrivateAppInput): Promise<HubSpotConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.privateAppToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedHubSpotBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    await this.probeReadOnlyContacts(baseUrl, token);

    const nextBundle: HubSpotStoredBundle = { strategy: 'private-app-token', privateAppToken: token, portalId: connection.pageId, scopes: HUBSPOT_READ_SCOPES, baseUrl };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<HubSpotConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'hubspot') {
      throw new HubSpotPrivateAppConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, credentialVersion, 'revoked', executionMode, this.now().toISOString());
  }

  async syncCrmContext(ctx: AuthContext | null, connectionId: string, input: SyncHubSpotCrmContextInput = {}): Promise<HubSpotCrmSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_OBJECTS_PER_SYNC) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_OBJECTS_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedHubSpotBaseUrl(executionMode, lease.bundle.baseUrl);
    const token = lease.bundle.privateAppToken;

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
      connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
      observedAt: syncedAt,
      contacts,
      companies,
      deals,
    });
    const contactsCount = contacts.length;
    const companiesCount = companies.length;
    const dealsCount = deals.length;
    return {
      connectionId: connection.id, provider: 'hubspot', connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
      portalId: connection.pageId, executionMode, contactsCount, companiesCount, dealsCount,
      totalRecordsAcquired: contactsCount + companiesCount + dealsCount,
      fieldAuthority: 'external_observed',
      contactLeadEquivalent: false, canonicalMergeApplied: false, canonicalDeletionApplied: false, crmWritesAttempted: 0,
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
      throw new HubSpotPrivateAppConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'HubSpot contacts probe missing results array');
    }
  }

  private async fetchObjectRows(baseUrl: string, token: string, objectType: 'contacts' | 'companies' | 'deals', limit: number): Promise<unknown[]> {
    const url = new URL(`/crm/v3/objects/${objectType}`, baseUrl);
    url.searchParams.set('limit', String(limit));
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.results)) {
      throw new HubSpotPrivateAppConnectorError('PROVIDER_RESPONSE_INVALID', 502, `HubSpot ${objectType} response missing results array`);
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
    } catch { throw new HubSpotPrivateAppConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach HubSpot API endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 401 || response.status === 403) throw new HubSpotPrivateAppConnectorError('TOKEN_VALIDATION_FAILED', 401, 'HubSpot rejected the private app token');
    if (!response.ok) throw new HubSpotPrivateAppConnectorError('PROVIDER_UNAVAILABLE', 502, `HubSpot API returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new HubSpotPrivateAppConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from HubSpot API'); }
    if (JSON.stringify(payload).includes(token)) throw new HubSpotPrivateAppConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new HubSpotPrivateAppConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new HubSpotPrivateAppConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const runtime = this.resolveRuntime();
      if (runtime.providerExecutionMode === 'disabled') throw new HubSpotPrivateAppConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return runtime.providerExecutionMode;
    } catch (error) {
      if (error instanceof HubSpotPrivateAppConnectorError) throw error;
      throw new HubSpotPrivateAppConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validatePortalId(portalId: unknown): string {
    if (typeof portalId !== 'string' || !PORTAL_ID_RE.test(portalId.trim())) throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'portalId must be a valid identifier');
    return portalId.trim();
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 2048 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'privateAppToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new HubSpotPrivateAppConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'hubspot-private-app' : 'hubspot-synthetic';
    if (connection.route !== expectedRoute) throw new HubSpotPrivateAppConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'hubspot') throw new HubSpotPrivateAppConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new HubSpotPrivateAppConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<HubSpotStoredBundle>> {
    try {
      return await this.broker.resolve<HubSpotStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new HubSpotPrivateAppConnectorError(mapped[0], mapped[1]);
      throw new HubSpotPrivateAppConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): HubSpotPrivateAppConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new HubSpotPrivateAppConnectorError(mapped[0], mapped[1]) : new HubSpotPrivateAppConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, portalId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, validatedAt: string): HubSpotConnectionResult {
    return { connectionId, provider: 'hubspot', connectorId: HUBSPOT_PRIVATE_APP_CONNECTOR_ID, authStrategy: 'private-app-token', portalId, credentialVersion, status, executionMode, validatedAt };
  }
}

export class HubSpotPrivateAppSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = HUBSPOT_PRIVATE_APP_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<HubSpotPrivateAppConnectorService, 'syncCrmContext'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'hubspot') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'private-app-token';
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
        nextAction: `Chỉ đọc/đếm & chuẩn hóa ADR-013 (chưa lưu DB đích, recordsPersisted=0/${synced.totalRecordsAcquired}): đã đọc ${synced.contactsCount} danh bạ, ${synced.companiesCount} công ty, ${synced.dealsCount} cơ hội từ HubSpot (fieldAuthority=external_observed, không tự đồng nhất Contact=Lead theo I-10/ID-2); độ đầy đủ là UNKNOWN.`,
      };
    } catch (error) {
      const mapped = error instanceof HubSpotPrivateAppConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
