import { createHash } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import {
  CredentialBrokerError, type ConnectorCapability, type CredentialBrokerPort,
  type PageAccessTokenBundle, type ResolvedCredentialLease,
} from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncHandler } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import {
  SourceIntegrationError, type SourceConnection, type SourceObservation, type SourceReceipt,
} from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import type { MetaGraphHttpFetcher, MetaGraphHttpResponse } from './meta-system-user-connector.service';

export const META_LEAD_ADS_CONNECTOR_SERVICE = Symbol('META_LEAD_ADS_CONNECTOR_SERVICE');
export const META_LEAD_ADS_CONNECTOR_ID = 'meta-lead-ads-oauth';

const DEFAULT_LIVE_BASE_URL = 'https://graph.facebook.com';
const ALLOWED_LIVE_ORIGINS: ReadonlySet<string> = new Set([DEFAULT_LIVE_BASE_URL]);
const META_GRAPH_VERSION = 'v21.0';
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_CONVERSATIONS_PER_SYNC = 100;
const MAX_MESSAGES_PER_CONVERSATION = 50;
const MAX_UTTERANCE_LENGTH = 4096;
const DEFAULT_TIMEOUT_MS = 10_000;

export type MetaLeadAdsConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'CONNECTION_NOT_FOUND'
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
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface MetaLeadAdsSyncResult {
  readonly connectionId: string; readonly provider: 'meta-page'; readonly connectorId: typeof META_LEAD_ADS_CONNECTOR_ID;
  readonly pageId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fetchedConversations: number; readonly acquiredReceipts: number; readonly duplicateReceipts: number;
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
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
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

function parseSafeUrl(raw: string): URL {
  try { return new URL(raw); } catch { throw new MetaLeadAdsConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid baseUrl format'); }
}

/** Read-only Meta Page & Lead Ads Connector Service syncing conversations into SourceIntegrationService. */
export class MetaLeadAdsConnectorService {
  constructor(
    private readonly source: MetaLeadAdsConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true })),
    private readonly fetcher: MetaGraphHttpFetcher = defaultFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async validateAndConnect(ctx: AuthContext | null, input: ConnectMetaLeadAdsInput): Promise<MetaLeadAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    const pageId = this.validatePageId(input?.pageId);
    const token = this.validateToken(input?.pageAccessToken);
    const baseUrl = resolveAllowedMetaLeadAdsBaseUrl(executionMode, input?.baseUrl);

    await this.probePageConversations(baseUrl, pageId, token);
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
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const token = this.validateToken(input?.pageAccessToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const baseUrl = resolveAllowedMetaLeadAdsBaseUrl(executionMode, input?.baseUrl ?? lease.bundle.baseUrl);
    await this.probePageConversations(baseUrl, connection.pageId, token);

    const nextBundle: PageAccessTokenBundle = { strategy: 'page-access-token', pageId: connection.pageId, pageAccessToken: token, baseUrl };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<MetaLeadAdsConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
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

  async syncConversations(ctx: AuthContext | null, connectionId: string, input: SyncMetaLeadAdsInput = {}): Promise<MetaLeadAdsSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode();
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CONVERSATIONS_PER_SYNC) {
      throw new MetaLeadAdsConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CONVERSATIONS_PER_SYNC}`);
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    const route = this.assertConnectionExecutionMode(connection, executionMode);
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const baseUrl = resolveAllowedMetaLeadAdsBaseUrl(executionMode, lease.bundle.baseUrl);

    const url = new URL(`/${META_GRAPH_VERSION}/${encodeURIComponent(connection.pageId)}/conversations`, baseUrl);
    url.searchParams.set('fields', 'id,updated_time,snippet,senders,messages.limit(20){id,message,from,created_time}');
    url.searchParams.set('limit', String(limit));
    const payload = await this.executeBoundedGet(url.toString(), lease.bundle.pageAccessToken);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta conversations response missing data array');
    }

    const bounded = payload.data.slice(0, limit);
    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let duplicateReceipts = 0;

    for (const item of bounded) {
      if (!isRecord(item)) continue;
      const convId = extractSafeId(item.id);
      if (!convId) continue;
      const displayName = extractDisplayName(item, convId);
      const rawMessages = extractConversationMessages(item);
      const normalized = rawMessages.length > 0
        ? rawMessages
        : [{
            id: `conv-head:${convId}`,
            message: item.snippet ?? '',
            from: null,
            created_time: item.updated_time ?? null,
          }];

      for (const rawMsg of normalized) {
        const msgId = extractSafeId(rawMsg.id);
        if (!msgId) continue;
        const observation: SourceObservation = {
          schemaVersion: 1,
          provider: 'meta-page',
          route,
          accountId: connection.pageId,
          synthetic: executionMode !== 'live',
          sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
          completeness: 'UNKNOWN',
          verification: 'UNVERIFIED',
          receiptId: deterministicMetaPageReceiptId(connection.pageId, convId, msgId),
          native: {
            system: 'meta',
            pageId: connection.pageId,
            conversationId: convId,
            messageId: msgId,
            eventId: null,
            revision: null,
          },
          observedAt,
          occurredAt: normalizeTimestamp(rawMsg.created_time ?? item.updated_time),
          lifecycle: 'upsert-observed',
          displayName,
          rawPayload: {
            utterance: extractUtterance(rawMsg.message),
            speaker: extractSpeaker(rawMsg.from, connection.pageId),
            original: {
              connector: META_LEAD_ADS_CONNECTOR_ID,
              authStrategy: 'page-access-token',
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
    }

    return {
      connectionId: connection.id, provider: 'meta-page', connectorId: META_LEAD_ADS_CONNECTOR_ID,
      pageId: connection.pageId, executionMode, fetchedConversations: bounded.length,
      acquiredReceipts: receipts.length - duplicateReceipts, duplicateReceipts,
      completeness: 'UNKNOWN', syncedAt: observedAt, receipts,
    };
  }

  private async probePageConversations(baseUrl: string, pageId: string, token: string): Promise<void> {
    const url = new URL(`/${META_GRAPH_VERSION}/${encodeURIComponent(pageId)}/conversations`, baseUrl);
    url.searchParams.set('fields', 'id,updated_time,snippet');
    url.searchParams.set('limit', '1');
    const payload = await this.executeBoundedGet(url.toString(), token);
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta page conversations probe missing data array');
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
    if (response.status === 401 || response.status === 403) throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Meta Graph API rejected the page access token');
    if (!response.ok) throw new MetaLeadAdsConnectorError('PROVIDER_UNAVAILABLE', 502, `Meta Graph API returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Meta Graph API'); }
    if (JSON.stringify(payload).includes(token)) throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (isRecord(payload) && isRecord(payload.error)) {
      const code = payload.error.code;
      if (code === 190 || code === 10 || code === 200) throw new MetaLeadAdsConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Meta Graph API authentication/permission error');
      throw new MetaLeadAdsConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Meta Graph API returned an error payload');
    }
    return payload;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new MetaLeadAdsConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new MetaLeadAdsConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const runtime = this.resolveRuntime();
      if (runtime.providerExecutionMode === 'disabled') throw new MetaLeadAdsConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return runtime.providerExecutionMode;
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
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): Promise<ResolvedCredentialLease<PageAccessTokenBundle>> {
    try {
      return await this.broker.resolve<PageAccessTokenBundle>({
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
    return { connectionId, provider: 'meta-page', connectorId: META_LEAD_ADS_CONNECTOR_ID, authStrategy: 'page-access-token', pageId, credentialVersion, status, executionMode, validatedAt };
  }
}

export class MetaLeadAdsSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = META_LEAD_ADS_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<MetaLeadAdsConnectorService, 'syncConversations'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'meta-page') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'page-access-token';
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
        nextAction: `Đã đồng bộ ${synced.acquiredReceipts} bản ghi hội thoại mới (${synced.duplicateReceipts} bản ghi trùng) từ Meta Page; độ đầy đủ vẫn là UNKNOWN.`,
      };
    } catch (error) {
      const mapped = error instanceof MetaLeadAdsConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

function deterministicMetaPageReceiptId(pageId: string, conversationId: string, messageId: string): string {
  return `meta-pg-${createHash('sha256').update(`${pageId}\0${conversationId}\0${messageId}`, 'utf8').digest('hex').slice(0, 32)}`;
}
function extractConversationMessages(conv: Record<string, unknown>): Record<string, unknown>[] {
  const container = isRecord(conv.messages) && Array.isArray(conv.messages.data)
    ? conv.messages.data
    : Array.isArray(conv.messages) ? conv.messages : [];
  return container.slice(0, MAX_MESSAGES_PER_CONVERSATION).filter(isRecord);
}
function extractSafeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}
function extractDisplayName(conv: Record<string, unknown>, convId: string): string {
  const senders = isRecord(conv.senders) && Array.isArray(conv.senders.data) ? conv.senders.data : [];
  const firstSender = senders.find(isRecord);
  const candidate = firstSender && typeof firstSender.name === 'string'
    ? firstSender.name
    : isRecord(conv.from) && typeof conv.from.name === 'string'
      ? conv.from.name
      : `Meta ${convId}`;
  return candidate.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128) || `Meta ${convId}`;
}
function extractUtterance(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, MAX_UTTERANCE_LENGTH) : '';
}
function extractSpeaker(from: unknown, pageId: string): 'customer' | 'staff' | 'unknown' {
  if (isRecord(from) && typeof from.id === 'string') return from.id === pageId ? 'staff' : 'customer';
  return 'customer';
}
function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
