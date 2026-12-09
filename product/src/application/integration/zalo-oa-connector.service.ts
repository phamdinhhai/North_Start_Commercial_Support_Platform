import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type OAuth2CredentialBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncHandler } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import {
  SourceIntegrationError, type SourceConnection, type SourceObservation, type SourceReceipt,
} from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { isZaloAuthErrorCode, isZaloRateLimitErrorCode } from './ads-protocol-helpers';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';

export const ZALO_OA_CONNECTOR_SERVICE = Symbol('ZALO_OA_CONNECTOR_SERVICE');
export const ZALO_OA_CONNECTOR_ID = 'zalo-oa-oauth';

const DEFAULT_LIVE_BASE_URL = 'https://openapi.zalo.me';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const ZALO_OA_READ_SCOPES: readonly string[] = ['oa.read', 'chat.read'];
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OA_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_MESSAGES_PER_SYNC = 50;
const MAX_UTTERANCE_LENGTH = 4096;
const DEFAULT_TIMEOUT_MS = 10_000;

export type ZaloOaConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'RATE_LIMITED' | 'CONNECTION_NOT_FOUND'
  | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED' | 'CREDENTIAL_VERSION_CONFLICT'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class ZaloOaConnectorError extends Error {
  constructor(readonly code: ZaloOaConnectorErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'ZaloOaConnectorError';
  }
}

export interface ZaloOaHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type ZaloOaHttpFetcher = (url: string, init: { readonly method: 'GET'; readonly headers: Record<string, string>; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<ZaloOaHttpResponse>;
export interface ConnectZaloOaInput { readonly oaId: string; readonly accessToken: string; readonly baseUrl?: string; }
export interface RotateZaloOaInput { readonly accessToken: string; readonly baseUrl?: string; readonly expectedVersion?: number; }
export interface SyncZaloOaInput { readonly limit?: number; }
export interface ZaloOaConnectionResult {
  readonly connectionId: string; readonly provider: 'zalo-oa'; readonly connectorId: typeof ZALO_OA_CONNECTOR_ID;
  readonly authStrategy: 'oauth2-bundle'; readonly oaId: string; readonly oaName: string | null; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface ZaloOaSyncResult {
  readonly connectionId: string; readonly provider: 'zalo-oa'; readonly connectorId: typeof ZALO_OA_CONNECTOR_ID;
  readonly oaId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fetchedConversations: number; readonly acquiredReceipts: number; readonly duplicateReceipts: number;
  readonly completeness: 'UNKNOWN'; readonly syncedAt: string; readonly receipts: readonly SourceReceipt[];
}
export interface ZaloOaConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake(ctx: AuthContext, connectionId: string, value: unknown, options?: { claimResponsibility: boolean }): Promise<SourceReceipt>;
}
interface ZaloOaStoredBundle extends OAuth2CredentialBundle {
  readonly oaId: string;
  readonly baseUrl: string;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [ZaloOaConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [ZaloOaConnectorErrorCode, number]>> = {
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

export const defaultZaloOaFetcher: ZaloOaHttpFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/** SSRF-safe Zalo OA OpenAPI origin allowlist (live: https://openapi.zalo.me; synthetic: loopback). */
export function resolveAllowedZaloOaBaseUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawBaseUrl?: string): string {
  const candidate = rawBaseUrl?.trim();
  if (executionMode === 'synthetic') {
    if (!candidate) throw new ZaloOaConnectorError('BASE_URL_NOT_ALLOWED', 400, 'baseUrl must be loopback http://127.0.0.1 in synthetic mode');
    const parsed = parseSafeUrl(candidate);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') ||
      parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
      throw new ZaloOaConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    }
    return parsed.origin;
  }
  const parsed = parseSafeUrl(candidate || DEFAULT_LIVE_BASE_URL);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    (parsed.pathname !== '/' && parsed.pathname !== '') || !ALLOWED_LIVE_ORIGINS.has(parsed.origin)) {
    throw new ZaloOaConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Live mode only allows https://openapi.zalo.me');
  }
  return parsed.origin;
}

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new ZaloOaConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only Zalo Official Account OAuth 2.0 Connector Service syncing recent chats into SourceIntegrationService. */
export class ZaloOaConnectorService {
  constructor(
    private readonly source: ZaloOaConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: ZaloOaHttpFetcher = defaultZaloOaFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async validateAndConnect(ctx: AuthContext | null, input: ConnectZaloOaInput): Promise<ZaloOaConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    const oaId = this.validateOaId(input?.oaId);
    const token = this.validateToken(input?.accessToken);
    const baseUrl = resolveAllowedZaloOaBaseUrl(executionMode, input?.baseUrl);

    const oaName = await this.probeOfficialAccount(baseUrl, oaId, token);
    const route: SourceConnection['route'] = executionMode === 'live' ? 'zalo-oa-api' : 'zalo-oa-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'zalo-oa', route, pageId: oaId }));
    const bundle: ZaloOaStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer',
      scopes: ZALO_OA_READ_SCOPES, expiresAt: null, oaId, baseUrl,
    };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: ZALO_OA_CONNECTOR_ID,
      resourceId: oaId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return this.connectionResult(connection.id, oaId, oaName, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotateZaloOaInput): Promise<ZaloOaConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.accessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new ZaloOaConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedZaloOaBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    const oaName = await this.probeOfficialAccount(baseUrl, connection.pageId, token);

    const nextBundle: ZaloOaStoredBundle = {
      strategy: 'oauth2-bundle', accessToken: token, tokenType: 'Bearer',
      scopes: ZALO_OA_READ_SCOPES, expiresAt: null, oaId: connection.pageId, baseUrl,
    };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, oaName, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<ZaloOaConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'zalo-oa') {
      throw new ZaloOaConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, null, credentialVersion, 'revoked', executionMode, this.now().toISOString());
  }

  async syncConversations(ctx: AuthContext | null, connectionId: string, input: SyncZaloOaInput = {}): Promise<ZaloOaSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 10;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_MESSAGES_PER_SYNC) {
      throw new ZaloOaConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_MESSAGES_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    const route = this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedZaloOaBaseUrl(executionMode, lease.bundle.baseUrl);

    const url = new URL('/v2.0/oa/listrecentchat', baseUrl);
    url.searchParams.set('data', JSON.stringify({ offset: 0, count: limit }));
    const payload = await this.executeBoundedGet(url.toString(), lease.bundle.accessToken);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new ZaloOaConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Zalo OA listrecentchat response missing data array');
    }

    const bounded = payload.data.slice(0, limit);
    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let duplicateReceipts = 0;

    for (const item of bounded) {
      if (!isRecord(item)) continue;
      const msgId = extractSafeId(item.message_id ?? item.msg_id ?? item.id);
      if (!msgId) continue;
      const convId = extractConversationId(item, connection.pageId, msgId);
      const displayName = extractDisplayName(item, convId);
      const observation: SourceObservation = {
        schemaVersion: 1,
        provider: 'zalo-oa',
        route,
        accountId: connection.pageId,
        synthetic: executionMode !== 'live',
        sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
        completeness: 'UNKNOWN',
        verification: 'UNVERIFIED',
        receiptId: deterministicZaloOaReceiptId(connection.pageId, convId, msgId),
        native: {
          system: 'zalo-oa',
          pageId: connection.pageId,
          conversationId: convId,
          messageId: msgId,
          eventId: null,
          revision: null,
        },
        observedAt,
        occurredAt: normalizeTimestamp(item.time ?? item.timestamp),
        lifecycle: 'upsert-observed',
        displayName,
        rawPayload: {
          utterance: extractUtterance(item.message ?? item.text ?? item.snippet),
          speaker: extractSpeaker(item),
          original: {
            connector: ZALO_OA_CONNECTOR_ID,
            authStrategy: 'oauth2-bundle',
            executionMode,
            conversationId: convId,
            messageId: msgId,
          },
        },
      };
      const receipt = await this.callSource(() =>
        this.source.intake(actor, connection.id, observation, { claimResponsibility: false }),
      );
      receipts.push(receipt);
      if (receipt.disposition === 'receipt_duplicate') duplicateReceipts += 1;
    }

    return {
      connectionId: connection.id, provider: 'zalo-oa', connectorId: ZALO_OA_CONNECTOR_ID,
      oaId: connection.pageId, executionMode, fetchedConversations: bounded.length,
      acquiredReceipts: receipts.length - duplicateReceipts, duplicateReceipts,
      completeness: 'UNKNOWN', syncedAt: observedAt, receipts,
    };
  }

  private async probeOfficialAccount(baseUrl: string, oaId: string, token: string): Promise<string | null> {
    const url = new URL('/v2.0/oa/getoa', baseUrl);
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !isRecord(payload.data)) {
      throw new ZaloOaConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Zalo OA getoa probe missing data object');
    }
    const returnedOaId = payload.data.oa_id !== undefined ? String(payload.data.oa_id).trim() : null;
    if (returnedOaId && returnedOaId !== oaId) {
      throw new ZaloOaConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Zalo OA oa_id mismatch');
    }
    return typeof payload.data.name === 'string'
      ? payload.data.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128) || null
      : null;
  }

  private async executeBoundedGet(url: string, token: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: ZaloOaHttpResponse;
    try {
      response = await this.fetcher(url, {
        method: 'GET',
        headers: { accept: 'application/json', access_token: token },
        redirect: 'error',
        signal: controller.signal,
      });
    } catch { throw new ZaloOaConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Zalo OA API endpoint'); }
    finally { clearTimeout(timer); }
    if (response.status === 429) {
      throw new ZaloOaConnectorError('RATE_LIMITED', 429, 'Zalo OA API rate limit exceeded; retry later');
    }
    if (response.status === 401 || response.status === 403) {
      throw new ZaloOaConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Zalo OA API rejected the access token');
    }
    if (!response.ok) throw new ZaloOaConnectorError('PROVIDER_UNAVAILABLE', 502, `Zalo OA API returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new ZaloOaConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Zalo OA API'); }
    if (JSON.stringify(payload).includes(token)) throw new ZaloOaConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (isRecord(payload) && typeof payload.error === 'number' && payload.error !== 0) {
      if (isZaloRateLimitErrorCode(payload.error)) {
        throw new ZaloOaConnectorError('RATE_LIMITED', 429, 'Zalo OA API rate limit exceeded; retry later');
      }
      if (isZaloAuthErrorCode(payload.error)) {
        throw new ZaloOaConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Zalo OA API rejected the access token');
      }
      throw new ZaloOaConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Zalo OA API returned an error payload');
    }
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new ZaloOaConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new ZaloOaConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const runtime = this.resolveRuntime();
      if (runtime.providerExecutionMode === 'disabled') throw new ZaloOaConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return runtime.providerExecutionMode;
    } catch (error) {
      if (error instanceof ZaloOaConnectorError) throw error;
      throw new ZaloOaConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validateOaId(oaId: unknown): string {
    if (typeof oaId !== 'string' || !OA_ID_RE.test(oaId.trim())) throw new ZaloOaConnectorError('INPUT_INVALID', 400, 'oaId must be a valid identifier');
    return oaId.trim();
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 4096 || /[\s\x00-\x1f\x7f]/.test(token.trim())) {
      throw new ZaloOaConnectorError('INPUT_INVALID', 400, 'accessToken format is invalid');
    }
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void {
    if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new ZaloOaConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID');
  }
  private assertConnectionExecutionMode(connection: SourceConnection, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): 'zalo-oa-api' | 'zalo-oa-synthetic' {
    const expectedRoute = executionMode === 'live' ? 'zalo-oa-api' : 'zalo-oa-synthetic';
    if (connection.route !== expectedRoute) throw new ZaloOaConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection route does not match active execution mode');
    return expectedRoute;
  }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'zalo-oa') throw new ZaloOaConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new ZaloOaConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<ZaloOaStoredBundle>> {
    try {
      return await this.broker.resolve<ZaloOaStoredBundle>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: ZALO_OA_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new ZaloOaConnectorError(mapped[0], mapped[1]);
      throw new ZaloOaConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private mapBrokerError(error: unknown): ZaloOaConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new ZaloOaConnectorError(mapped[0], mapped[1]) : new ZaloOaConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
  private connectionResult(connectionId: string, oaId: string, oaName: string | null, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, validatedAt: string): ZaloOaConnectionResult {
    return { connectionId, provider: 'zalo-oa', connectorId: ZALO_OA_CONNECTOR_ID, authStrategy: 'oauth2-bundle', oaId, oaName, credentialVersion, status, executionMode, validatedAt };
  }
}

export class ZaloOaSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = ZALO_OA_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<ZaloOaConnectorService, 'syncConversations'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'zalo-oa') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'oauth2-bundle';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const meta = await this.broker.inspect(ctx, connection.id);
      const synced = await this.connector.syncConversations(ctx, connection.id);
      return {
        connectorId: this.connectorId, state: 'COMPLETED', recordsAcquired: synced.fetchedConversations,
        counts: {
          pagesProcessed: 1, recordsAcquired: synced.fetchedConversations, recordsPersisted: synced.receipts.length,
          newlyAdmitted: synced.acquiredReceipts, duplicates: synced.duplicateReceipts, failedRecords: 0,
        },
        completeness: synced.completeness, credentialVersion: meta?.credentialVersion ?? null,
        nextAction: `Đã đồng bộ ${synced.acquiredReceipts} bản ghi hội thoại mới (${synced.duplicateReceipts} trùng) từ Zalo OA; độ đầy đủ vẫn là UNKNOWN.`,
      };
    } catch (error) {
      const mapped = error instanceof ZaloOaConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

function deterministicZaloOaReceiptId(oaId: string, conversationId: string, messageId: string): string {
  return `zalo-oa-${createHash('sha256').update(`${oaId}\0${conversationId}\0${messageId}`, 'utf8').digest('hex').slice(0, 32)}`;
}
function extractSafeId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}
function extractConversationId(item: Record<string, unknown>, oaId: string, msgId: string): string {
  const direct = extractSafeId(item.conversation_id);
  if (direct) return direct;
  const fromId = extractSafeId(item.from_id);
  const toId = extractSafeId(item.to_id);
  if (fromId && fromId !== oaId) return `zalo-user:${fromId}`;
  if (toId && toId !== oaId) return `zalo-user:${toId}`;
  return `zalo-chat:${msgId}`;
}
function extractDisplayName(item: Record<string, unknown>, convId: string): string {
  const candidate = typeof item.from_display_name === 'string' && item.from_display_name.trim()
    ? item.from_display_name
    : typeof item.to_display_name === 'string' && item.to_display_name.trim()
      ? item.to_display_name
      : `Zalo OA ${convId}`;
  return candidate.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128) || `Zalo OA ${convId}`;
}
function extractUtterance(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, MAX_UTTERANCE_LENGTH) : '';
}
function extractSpeaker(item: Record<string, unknown>): 'customer' | 'staff' | 'unknown' {
  if (item.src === 0 || item.src === '0') return 'customer';
  if (item.src === 1 || item.src === '1') return 'staff';
  return 'unknown';
}
function normalizeTimestamp(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value > 1e12 ? value : value * 1000).toISOString();
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return null;
}
const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
