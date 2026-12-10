import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ApiKeyBundle, type ConnectorCapability,
  type CredentialBrokerPort, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import {
  IntegrationSyncError, type ConnectorSyncDispatchOutcome,
  type ConnectorSyncHandler, type ConnectorSyncOutcome,
} from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection, type SourceReceipt } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import {
  PANCAKE_POS_AUTH_ERROR_CODE,
  PANCAKE_POS_MAX_WINDOW_SECONDS,
  parsePancakePosTimestampMs,
  splitUnixSecondWindow,
} from './ads-protocol-helpers';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import {
  buildSyncLeaseOwner,
  DEFAULT_CHECKPOINT_LEASE_TTL_MS,
  isCheckpointLeaseConflict,
} from './connector-checkpoint-window';
import {
  formatPancakePosSyncNextAction,
  PANCAKE_POS_ORDER_REVENUE_STATUS,
  PancakePosDestinationBridge,
  type PancakePosBridgePersistResult,
} from './pancake-pos-destination.bridge';
import { redactSensitiveUrlTokens } from './pancake-token-http';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export const PANCAKE_POS_CONNECTOR_SERVICE = Symbol('PANCAKE_POS_CONNECTOR_SERVICE');
export const PANCAKE_POS_CONNECTOR_ID = 'pancake-pos-api';

const DEFAULT_LIVE_BASE_URL = 'https://pos.pages.fm';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SHOP_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_RECORDS_PER_SYNC = 100;
const DEFAULT_TIMEOUT_MS = 10_000;

export type PancakePosConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'CHECKPOINT_LEASE_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class PancakePosConnectorError extends Error {
  constructor(readonly code: PancakePosConnectorErrorCode, readonly status: number, message?: string) {
    super(redactSensitiveUrlTokens(message ?? code));
    this.name = 'PancakePosConnectorError';
  }
}

export interface PancakePosHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type PancakePosHttpFetcher = (url: string, init: { readonly method: 'GET'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<PancakePosHttpResponse>;
export interface ConnectPancakePosInput { readonly shopId: string; readonly posApiKey: string; readonly baseUrl?: string; }
export interface RotatePancakePosInput { readonly posApiKey: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncPancakePosInput { readonly limit?: number; readonly leaseOwner?: string; readonly leaseTtlMs?: number; }
export interface PancakePosConnectionResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly connectorId: typeof PANCAKE_POS_CONNECTOR_ID;
  readonly authStrategy: 'api-key'; readonly shopId: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface PancakePosSyncResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly connectorId: typeof PANCAKE_POS_CONNECTOR_ID;
  readonly shopId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly ordersCount: number; readonly customersCount: number; readonly totalRecordsAcquired: number;
  /** I-03/I-04/I-08/ADR-008 — POS orders/drafts are NEVER auto-converted to verified revenue. */
  readonly revenueAutoVerified: false;
  readonly revenueStatus: typeof PANCAKE_POS_ORDER_REVENUE_STATUS;
  readonly verifiedRevenueMutated: false;
  readonly posWritesAttempted: 0; readonly completeness: 'UNKNOWN'; readonly syncedAt: string;
  readonly recordsPersisted: number;
  readonly newlyAdmitted: number;
  readonly duplicateReceipts: number;
  readonly persistence: PancakePosBridgePersistResult;
  readonly syncOutcome: ConnectorSyncOutcome;
  readonly cursorWatermark: string | null;
}
export interface PancakePosConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake?(ctx: AuthContext, connectionId: string, value: unknown, options?: { readonly claimResponsibility: boolean }): Promise<SourceReceipt>;
}
interface PancakePosStoredBundle extends ApiKeyBundle { readonly shopId: string; readonly baseUrl: string; }

const BROKER_ERROR_MAP: Readonly<Record<string, [PancakePosConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [PancakePosConnectorErrorCode, number]>> = {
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

export const defaultPancakePosFetcher: PancakePosHttpFetcher = async (url, init) => {
  try {
    const res = await fetch(url, init);
    return { status: res.status, ok: res.ok, json: () => res.json() };
  } catch (error) {
    const detail = error instanceof Error ? redactSensitiveUrlTokens(error.message) : 'Network error';
    throw new Error(`Pancake POS HTTP fetch failed: ${detail}`);
  }
};

/** SSRF-safe Pancake POS API origin allowlist (live: https://pos.pages.fm; synthetic: loopback). */
export function resolveAllowedPancakePosBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new PancakePosConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new PancakePosConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new PancakePosConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://pos.pages.fm');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new PancakePosConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only Pancake POS Shop API Key Connector Service (§7). */
export class PancakePosConnectorService {
  private readonly destinationBridge: PancakePosDestinationBridge;

  constructor(
    private readonly source: PancakePosConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: PancakePosHttpFetcher = defaultPancakePosFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    destinationBridge: PancakePosDestinationBridge | null = null,
  ) {
    this.destinationBridge = destinationBridge ?? new PancakePosDestinationBridge(null, null);
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectPancakePosInput): Promise<PancakePosConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const shopId = this.validateShopId(input?.shopId);
    const apiKey = this.validateApiKey(input?.posApiKey);
    const baseUrl = resolveAllowedPancakePosBaseUrl(executionMode, input?.baseUrl);

    await this.probeShopOrders(baseUrl, shopId, apiKey);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'pancake-pos-api' : 'pancake-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'pancake', route, pageId: shopId }));
    const bundle: PancakePosStoredBundle = { strategy: 'api-key', apiKey, accountId: shopId, shopId, baseUrl };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: PANCAKE_POS_CONNECTOR_ID,
      resourceId: shopId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return this.connectionResult(connection.id, shopId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
  }

  async rotateApiKey(ctx: AuthContext | null, connectionId: string, input: RotatePancakePosInput): Promise<PancakePosConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const apiKey = this.validateApiKey(input?.posApiKey);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new PancakePosConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedPancakePosBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    await this.probeShopOrders(baseUrl, connection.pageId, apiKey);

    const nextBundle: PancakePosStoredBundle = { strategy: 'api-key', apiKey, accountId: connection.pageId, shopId: connection.pageId, baseUrl };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<PancakePosConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') {
      throw new PancakePosConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, credentialVersion, 'revoked', executionMode, this.now().toISOString());
  }

  async syncShopContext(ctx: AuthContext | null, connectionId: string, input: SyncPancakePosInput = {}): Promise<PancakePosSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync', 'read']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RECORDS_PER_SYNC) {
      throw new PancakePosConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_RECORDS_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedPancakePosBaseUrl(executionMode, lease.bundle.baseUrl);
    const apiKey = lease.bundle.apiKey;
    const syncedAtDate = this.now();
    const syncedAt = syncedAtDate.toISOString();
    const cpKey = {
      workspaceId: actor.workspaceId, connectionId: connection.id,
      connectorId: PANCAKE_POS_CONNECTOR_ID, resourceScope: connection.pageId,
    };
    const leaseOwner = buildSyncLeaseOwner(PANCAKE_POS_CONNECTOR_ID, actor.userId, input.leaseOwner);
    const leaseTtlMs = input.leaseTtlMs ?? DEFAULT_CHECKPOINT_LEASE_TTL_MS;

    try {
      return await this.destinationBridge.withCheckpointLease(cpKey, leaseOwner, leaseTtlMs, async (checkpointLease) => {
        const inc = await this.destinationBridge.readIncrementalWindow(cpKey, { now: syncedAtDate });
        const [rawOrders, customers] = await Promise.all([
          this.fetchResourceItems(baseUrl, connection.pageId, apiKey, 'orders', limit, inc.updatedSince, syncedAtDate),
          this.fetchResourceItems(baseUrl, connection.pageId, apiKey, 'customers', limit, null, syncedAtDate),
        ]);
        const orders = inc.updatedSince ? filterIncrementalPosOrders(rawOrders, inc.updatedSince) : rawOrders;
        const persistence = await this.destinationBridge.persistOrderBatch({
          actor, connection, connectorId: PANCAKE_POS_CONNECTOR_ID, shopId: connection.pageId,
          executionMode, orders, customersCount: customers.length, syncedAt, checkpointLease,
        });
        return {
          connectionId: connection.id, provider: 'pancake', connectorId: PANCAKE_POS_CONNECTOR_ID,
          shopId: connection.pageId, executionMode, ordersCount: orders.length, customersCount: customers.length,
          totalRecordsAcquired: orders.length + customers.length, revenueAutoVerified: false,
          revenueStatus: persistence.revenueStatus, verifiedRevenueMutated: false,
          posWritesAttempted: 0, completeness: 'UNKNOWN', syncedAt,
          recordsPersisted: persistence.recordsPersisted, newlyAdmitted: persistence.newlyAdmitted,
          duplicateReceipts: persistence.duplicates, persistence,
          syncOutcome: persistence.syncOutcome, cursorWatermark: persistence.cursorWatermark,
        };
      });
    } catch (error) {
      if (isCheckpointLeaseConflict(error)) {
        throw new PancakePosConnectorError('CHECKPOINT_LEASE_CONFLICT', 409, 'CHECKPOINT_LEASE_CONFLICT: Checkpoint lease held by another active sync');
      }
      throw error;
    }
  }

  private async probeShopOrders(baseUrl: string, shopId: string, apiKey: string): Promise<void> {
    const url = new URL(`/api/v1/shops/${encodeURIComponent(shopId)}/orders`, baseUrl);
    url.searchParams.set('page_size', '1');
    url.searchParams.set('api_key', apiKey);
    const payload = await this.executeBoundedGet(url.toString(), apiKey);
    if (!isRecord(payload)) throw new PancakePosConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid Pancake POS probe response');
    if (payload.success === false) throw new PancakePosConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake POS rejected the shop API key');
  }

  private async fetchResourceItems(
    baseUrl: string,
    shopId: string,
    apiKey: string,
    resource: 'orders' | 'customers',
    limit: number,
    updatedAfter: string | null,
    asOf: Date = this.now(),
  ): Promise<unknown[]> {
    const sinceMs = resource === 'orders' && updatedAfter ? parsePancakePosTimestampMs(updatedAfter) : null;
    const windows = sinceMs !== null
      ? splitUnixSecondWindow(Math.floor(sinceMs / 1000), Math.max(Math.floor(sinceMs / 1000), Math.floor(asOf.getTime() / 1000)), PANCAKE_POS_MAX_WINDOW_SECONDS, 12)
      : [null];
    const collected: unknown[] = [];
    for (const win of windows) {
      for (let pageNumber = 1; pageNumber <= 10 && collected.length < limit; pageNumber += 1) {
        const url = new URL(`/api/v1/shops/${encodeURIComponent(shopId)}/${resource}`, baseUrl);
        url.searchParams.set('page_size', String(limit));
        if (pageNumber > 1) url.searchParams.set('page_number', String(pageNumber));
        if (win !== null) {
          url.searchParams.set('updateStatus', 'updated_at');
          url.searchParams.set('startDateTime', String(win.startSec));
          url.searchParams.set('endDateTime', String(win.endSec));
        }
        url.searchParams.set('api_key', apiKey);
        const payload = await this.executeBoundedGet(url.toString(), apiKey);
        if (!isRecord(payload)) throw new PancakePosConnectorError('PROVIDER_RESPONSE_INVALID', 502, `Invalid Pancake POS ${resource} payload`);
        if (payload.success === false) throw new PancakePosConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake POS rejected the stored API key');
        const items = Array.isArray(payload.data) ? payload.data : Array.isArray(payload[resource]) ? (payload[resource] as unknown[]) : null;
        if (!items) throw new PancakePosConnectorError('PROVIDER_RESPONSE_INVALID', 502, `Pancake POS ${resource} response missing array`);
        collected.push(...items);
        const totalPages = typeof payload.total_pages === 'number' && Number.isSafeInteger(payload.total_pages) ? payload.total_pages : 1;
        if (pageNumber >= totalPages || items.length === 0) break;
      }
      if (collected.length >= limit) break;
    }
    return collected.slice(0, limit);
  }

  private async executeBoundedGet(url: string, apiKey: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: PancakePosHttpResponse;
    try {
      response = await this.fetcher(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal });
    } catch { throw new PancakePosConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake POS endpoint'); }
    finally { clearTimeout(timer); }
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      if (isRecord(errBody) && errBody.error_code === PANCAKE_POS_AUTH_ERROR_CODE) {
        throw new PancakePosConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake POS rejected the shop API key (error_code 105)');
      }
      if (response.status === 401 || response.status === 403) throw new PancakePosConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake POS rejected the shop API key');
      throw new PancakePosConnectorError('PROVIDER_UNAVAILABLE', 502, `Pancake POS returned HTTP ${response.status}`);
    }
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new PancakePosConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Pancake POS'); }
    const serialized = JSON.stringify(payload);
    if (serialized.includes(apiKey) || serialized.includes(encodeURIComponent(apiKey))) throw new PancakePosConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (isRecord(payload) && payload.error_code === PANCAKE_POS_AUTH_ERROR_CODE) {
      throw new PancakePosConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake POS rejected the shop API key (error_code 105)');
    }
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new PancakePosConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new PancakePosConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), {
        workspaceId: actor.workspaceId, connectorId: PANCAKE_POS_CONNECTOR_ID, operations, now: this.now(),
      });
      if (!resolved) throw new PancakePosConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof PancakePosConnectorError) throw error;
      throw new PancakePosConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateShopId(shopId: unknown): string {
    if (typeof shopId !== 'string' || !SHOP_ID_RE.test(shopId.trim())) throw new PancakePosConnectorError('INPUT_INVALID', 400, 'shopId must be a valid identifier');
    return shopId.trim();
  }
  private validateApiKey(apiKey: unknown): string {
    if (typeof apiKey !== 'string' || apiKey.trim().length < 8 || apiKey.trim().length > 2048 || /[\s\x00-\x1f\x7f]/.test(apiKey.trim())) {
      throw new PancakePosConnectorError('INPUT_INVALID', 400, 'posApiKey format is invalid');
    }
    return apiKey.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new PancakePosConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): void {
    const expectedRoute = executionMode === 'live' ? 'pancake-pos-api' : 'pancake-synthetic';
    if (connection.route !== expectedRoute) throw new PancakePosConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') throw new PancakePosConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new PancakePosConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<PancakePosStoredBundle>> {
    try {
      return await this.broker.resolve<PancakePosStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: PANCAKE_POS_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new PancakePosConnectorError(mapped[0], mapped[1]);
      throw new PancakePosConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): PancakePosConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new PancakePosConnectorError(mapped[0], mapped[1]) : new PancakePosConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, shopId: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, validatedAt: string): PancakePosConnectionResult {
    return { connectionId, provider: 'pancake', connectorId: PANCAKE_POS_CONNECTOR_ID, authStrategy: 'api-key', shopId, credentialVersion, status, executionMode, validatedAt };
  }
}

export class PancakePosSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = PANCAKE_POS_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<PancakePosConnectorService, 'syncShopContext'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'pancake') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'api-key';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncShopContext(ctx, connection.id);
      const p = synced.persistence;
      const state = p.syncOutcome === 'partial_persistence' ? 'PARTIAL' : 'COMPLETED';
      return {
        connectorId: this.connectorId, state, recordsAcquired: synced.totalRecordsAcquired,
        counts: {
          pagesProcessed: 2, recordsAcquired: synced.totalRecordsAcquired, recordsPersisted: p.recordsPersisted,
          newlyAdmitted: p.newlyAdmitted, duplicates: p.duplicates, failedRecords: p.failedRecords,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        syncOutcome: synced.syncOutcome, cursorWatermark: synced.cursorWatermark,
        nextAction: formatPancakePosSyncNextAction(p),
      };
    } catch (error) {
      const mapped = error instanceof PancakePosConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

export function filterIncrementalPosOrders(orders: readonly unknown[], updatedSinceIso: string): unknown[] {
  const sinceMs = parsePancakePosTimestampMs(updatedSinceIso);
  if (sinceMs === null) return [...orders];
  return orders.filter((item) => {
    if (!isRecord(item)) return true;
    const rawTs = item.updated_at ?? item.updatedAt ?? item.inserted_at ?? item.created_at;
    const parsedMs = parsePancakePosTimestampMs(rawTs);
    return parsedMs === null ? true : parsedMs >= sinceMs;
  });
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
