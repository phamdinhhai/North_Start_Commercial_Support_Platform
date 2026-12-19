import { createHash } from 'node:crypto';
import type { GovernedMcpRead } from '../../ports/governed-mcp-read';
import type { AuthContext } from '../../ports/auth';
import { CredentialBrokerError, type ApiKeyBundle, type ConnectorCapability, type CredentialBrokerPort, type McpTokenBundle } from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncDispatchRequest, type ConnectorSyncHandler } from '../../ports/integration-sync';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { SourceIntegrationError, type SourceConnection, type SourceObservation, type SourceReceipt } from '../../ports/source-observation';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import type { SourceIntegrationService } from '../source-integration/source-integration.service';
import { AesGcmCredentialBroker, deriveCustodyKeyFromEnv } from './aes-gcm-credential-broker';
import { MUTATING_MCP_TOOL_VERB_RE, OFFICIAL_MCP_PROFILES, PANCAKE_CHAT_MCP_ENDPOINT, PANCAKE_CHAT_MCP_HEADERS, PANCAKE_CHAT_MCP_READ_ONLY_TOOLS } from './official-mcp-profiles';
import { redactSensitiveUrlTokens } from './pancake-token-http';
import { normalizeTimestamp } from './pancake-token-normalize';
import { resolveScopedConnectorExecutionMode, type ScopedPilotReadOperation } from './provider-scoped-activation';

export const PANCAKE_MCP_CONNECTOR_SERVICE = Symbol('PANCAKE_MCP_CONNECTOR_SERVICE');
export const PANCAKE_REMOTE_MCP_CONNECTOR_ID = 'pancake-remote-mcp';
/** Fail-closed denial pattern for any write/send/delete/mutation tool name. */
export const PANCAKE_MCP_DENIED_MUTATION_RE = /(create|update|delete|remove|mutate|write|send|reply|publish|pause|resume|assign|archive|close|ban|block|set_|add_|edit_|tag_|post_|put_|patch_|mark_)/i;
/** Unified read-only Pancake Chat MCP tools (re-exported from official-mcp-profiles). */
export const ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = PANCAKE_CHAT_MCP_READ_ONLY_TOOLS;
export const PANCAKE_MCP_ORIGINS = OFFICIAL_MCP_PROFILES[PANCAKE_REMOTE_MCP_CONNECTOR_ID].allowedOrigins;
export type PancakeMcpAuthHeaderMode = 'authorization-bearer' | 'x-api-key' | 'x-pancake-page-access-token' | 'x-pancake-user-access-token';
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_CONVERSATIONS_PER_SYNC = 100;
const MAX_MESSAGES_PER_CONVERSATION = 50;
const MAX_UTTERANCE_LENGTH = 4096;
const DEFAULT_TIMEOUT_MS = 10_000;

export type PancakeMcpConnectorErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'TOOL_NOT_ALLOWED'
  | 'CONNECTION_NOT_FOUND' | 'CONNECTION_REVOKED' | 'CREDENTIAL_REVOKED'
  | 'CREDENTIAL_VERSION_CONFLICT' | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_RESPONSE_INVALID' | 'SOURCE_INTEGRATION_DISABLED';

export class PancakeMcpConnectorError extends Error {
  constructor(readonly code: PancakeMcpConnectorErrorCode, readonly status: number, message?: string) {
    super(redactSensitiveUrlTokens(message ?? code));
    this.name = 'PancakeMcpConnectorError';
  }
}

export interface PancakeMcpHttpResponse { readonly status: number; readonly ok: boolean; readonly json: () => Promise<unknown>; }
export type PancakeMcpHttpFetcher = (url: string, init: { readonly method: 'POST'; readonly headers: Record<string, string>; readonly body: string; readonly redirect: 'error'; readonly signal?: AbortSignal }) => Promise<PancakeMcpHttpResponse>;
export interface ConnectPancakeMcpInput { readonly pageId: string; readonly mcpServerUrl: string; readonly mcpToken: string; readonly authHeaderMode?: PancakeMcpAuthHeaderMode; }
export interface RotatePancakeMcpInput { readonly mcpToken: string; readonly mcpServerUrl?: string; readonly expectedVersion?: number; readonly authHeaderMode?: PancakeMcpAuthHeaderMode; }
export interface SyncPancakeMcpConversationsInput {
  readonly limit?: number; readonly toolName?: string; readonly sinceDate?: string; readonly untilDate?: string; readonly continuationCursor?: string | null;
}
export interface PancakeMcpDiscoveredTool { readonly name: string; readonly description: string | null; readonly readOnly: true; }
export interface PancakeMcpConnectionResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly connectorId: typeof PANCAKE_REMOTE_MCP_CONNECTOR_ID;
  readonly authStrategy: 'mcp-token'; readonly pageId: string; readonly mcpServerUrl: string; readonly credentialVersion: number;
  readonly status: 'active' | 'revoked'; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>; readonly validatedAt: string;
}
export interface PancakeMcpToolDiscoveryResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly connectorId: typeof PANCAKE_REMOTE_MCP_CONNECTOR_ID;
  readonly pageId: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly allowedTools: readonly PancakeMcpDiscoveredTool[]; readonly blockedToolNames: readonly string[]; readonly discoveredAt: string;
}
export interface PancakeMcpConversationSyncResult {
  readonly connectionId: string; readonly provider: 'pancake'; readonly connectorId: typeof PANCAKE_REMOTE_MCP_CONNECTOR_ID;
  readonly pageId: string; readonly toolName: string; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fetchedConversations: number; readonly acquiredReceipts: number; readonly duplicateReceipts: number;
  readonly truncated?: boolean; readonly continuationCursor?: string | null;
  readonly completeness: 'UNKNOWN' | 'PARTIAL'; readonly syncedAt: string; readonly receipts: readonly SourceReceipt[];
}
export interface PancakeMcpConnectorSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  intake(ctx: AuthContext, connectionId: string, value: unknown, options?: { claimResponsibility: boolean }): Promise<SourceReceipt>;
}
interface PancakeMcpCredentialBundle extends ApiKeyBundle {
  readonly strategy: 'api-key'; readonly apiKey: string; readonly accountId: string; readonly resourceId: string; readonly baseUrl: string;
}

const BROKER_ERROR_MAP: Readonly<Record<string, [PancakeMcpConnectorErrorCode, number]>> = {
  CREDENTIAL_REVOKED: ['CREDENTIAL_REVOKED', 403], CREDENTIAL_CONNECTION_INACTIVE: ['CREDENTIAL_REVOKED', 403],
  CREDENTIAL_VERSION_CONFLICT: ['CREDENTIAL_VERSION_CONFLICT', 409], CREDENTIAL_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
  FORBIDDEN: ['FORBIDDEN', 403], CREDENTIAL_SCOPE_MISMATCH: ['FORBIDDEN', 403],
  CREDENTIAL_CAPABILITY_DENIED: ['FORBIDDEN', 403], CREDENTIAL_EXECUTION_MODE_DENIED: ['PROVIDER_EXECUTION_DISABLED', 403],
};
const SOURCE_ERROR_MAP: Readonly<Record<string, [PancakeMcpConnectorErrorCode, number]>> = {
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404], CONNECTION_REVOKED: ['CONNECTION_REVOKED', 409],
  SOURCE_INTEGRATION_DISABLED: ['SOURCE_INTEGRATION_DISABLED', 404], UNAUTHORIZED: ['UNAUTHORIZED', 401],
  FORBIDDEN: ['FORBIDDEN', 403], INPUT_INVALID: ['INPUT_INVALID', 400],
};
const SYNC_ERROR_MAP: Readonly<Record<string, [IntegrationSyncError['code'], number]>> = {
  CREDENTIAL_REVOKED: ['REAUTHORIZATION_REQUIRED', 409], CONNECTION_REVOKED: ['REAUTHORIZATION_REQUIRED', 409],
  TOKEN_VALIDATION_FAILED: ['REAUTHORIZATION_REQUIRED', 409], PROVIDER_EXECUTION_DISABLED: ['PROVIDER_EXECUTION_DISABLED', 403],
  UNAUTHORIZED: ['UNAUTHORIZED', 401], FORBIDDEN: ['FORBIDDEN', 403], TOOL_NOT_ALLOWED: ['FORBIDDEN', 403],
  CONNECTION_NOT_FOUND: ['CONNECTION_NOT_FOUND', 404],
};

export const defaultPancakeMcpFetcher: PancakeMcpHttpFetcher = async (url, init) => {
  try { const res = await fetch(url, init); return { status: res.status, ok: res.ok, json: () => res.json() }; }
  catch (error) { throw new Error(`Pancake MCP HTTP fetch failed: ${error instanceof Error ? redactSensitiveUrlTokens(error.message) : 'Network error'}`); }
};

/** SSRF-safe Pancake Remote MCP URL validator (synthetic: loopback; live: official Pancake HTTPS origins). */
export function resolveAllowedPancakeMcpUrl(executionMode: Exclude<ProviderExecutionMode, 'disabled'>, rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') throw new PancakeMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'mcpServerUrl must be a string');
  const candidate = rawUrl.trim();
  if (!candidate || candidate.length > 512 || /[\x00-\x1f\x7f\\]/.test(candidate) || /\.\.|%2e%2e/i.test(candidate)) throw new PancakeMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'mcpServerUrl contains invalid characters or traversal');
  let parsed: URL;
  try { parsed = new URL(candidate); } catch { throw new PancakeMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid mcpServerUrl format'); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname.includes('..')) throw new PancakeMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'mcpServerUrl must not contain credentials, query, hash, or traversal');
  if (executionMode === 'synthetic') {
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')) throw new PancakeMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Synthetic mode only allows loopback http://127.0.0.1 or http://localhost');
    return parsed.toString();
  }
  if (parsed.toString().replace(/\/+$/, '') !== PANCAKE_CHAT_MCP_ENDPOINT) throw new PancakeMcpConnectorError('BASE_URL_NOT_ALLOWED', 400, 'Invalid Pancake Chat MCP endpoint');
  return PANCAKE_CHAT_MCP_ENDPOINT;
}

export function assertAllowedPancakeMcpTool(toolName: unknown, annotations?: { readonly readOnlyHint?: boolean; readonly destructiveHint?: boolean }): string {
  if (typeof toolName !== 'string' || !ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS.has(toolName) || MUTATING_MCP_TOOL_VERB_RE.test(toolName) || PANCAKE_MCP_DENIED_MUTATION_RE.test(toolName) || annotations?.destructiveHint === true || annotations?.readOnlyHint === false) {
    throw new PancakeMcpConnectorError('TOOL_NOT_ALLOWED', 403, 'Requested MCP tool is not in the read-only allowlist');
  }
  return toolName;
}

/** Governed read-only Pancake Official Remote MCP connector (§10). */
export class PancakeMcpConnectorService {
  constructor(
    private readonly source: PancakeMcpConnectorSourcePort | SourceIntegrationService,
    private readonly broker: CredentialBrokerPort = new AesGcmCredentialBroker(
      deriveCustodyKeyFromEnv(process.env, { allowEphemeralTestFallback: true }),
    ),
    private readonly fetcher: PancakeMcpHttpFetcher = defaultPancakeMcpFetcher,
    private readonly resolveRuntime: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'> = () => resolveRuntimeClassification(),
    private readonly now: () => Date = () => new Date(),
    private readonly remoteReaders: Readonly<Partial<Record<PancakeMcpAuthHeaderMode, GovernedMcpRead>>> = {},
  ) {}

  async discoverPages(ctx: AuthContext | null, input: Omit<ConnectPancakeMcpInput, 'pageId'>) {
    const actor = this.requireAdmin(ctx);
    const mode = this.requireExecutionMode(actor, ['discover']);
    const url = resolveAllowedPancakeMcpUrl(mode, input.mcpServerUrl);
    const token = this.validateToken(input.mcpToken);
    const headerMode = this.validateAuthHeaderMode(input.authHeaderMode, mode);
    const discovered = await this.jsonRpcCall(url, token, 'tools/list', {}, headerMode);
    const name = 'list_pages';
    const matches = Array.isArray(discovered.tools)
      ? discovered.tools.filter((tool: unknown) => isRecord(tool) && tool.name === name) : [];
    const tool = matches[0] as Record<string, unknown> | undefined;
    if (matches.length !== 1 || !tool) throw new PancakeMcpConnectorError('TOOL_NOT_ALLOWED', 403);
    assertAllowedPancakeMcpTool(name, isRecord(tool.annotations) ? tool.annotations : undefined);
    const result = await this.jsonRpcCall(url, token, 'tools/call', { name, arguments: {} }, headerMode);
    if (result.isError === true) throw new PancakeMcpConnectorError('PROVIDER_UNAVAILABLE', 502);
    const pages = new Map<string, { pageId: string; name: string; platform: string }>();
    for (const row of extractMcpRows(result, 'pages').slice(0, 100)) {
      if (!isRecord(row)) continue;
      const pageId = safeId(row.page_id ?? row.id);
      if (!pageId || !PAGE_ID_RE.test(pageId)) continue;
      pages.set(pageId, { pageId, name: safeUtterance(row.name).trim().slice(0, 128) || pageId, platform: 'pancake' });
    }
    return { pages: [...pages.values()] };
  }

  async validateAndConnect(ctx: AuthContext | null, input: ConnectPancakeMcpInput): Promise<PancakeMcpConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    const pageId = this.validatePageId(input?.pageId);
    const mcpServerUrl = resolveAllowedPancakeMcpUrl(executionMode, input?.mcpServerUrl);
    const mcpToken = this.validateToken(input?.mcpToken);
    const headerMode = this.validateAuthHeaderMode(input?.authHeaderMode, executionMode);

    await this.verifyPage(actor, executionMode, pageId, mcpServerUrl, mcpToken, headerMode);
    const route = executionMode === 'live' ? 'pancake-page-api' : 'pancake-synthetic';
    const connection = await this.callSource(() => this.source.createConnection(actor, { provider: 'pancake', route, pageId }));
    const bundle: PancakeMcpCredentialBundle = { strategy: 'api-key', apiKey: mcpToken, accountId: pageId, resourceId: pageId, baseUrl: mcpServerUrl, ...(headerMode !== 'authorization-bearer' ? { keyHeader: headerMode } : {}) };
    const allowedCapabilities: readonly ConnectorCapability[] = ['read', 'validate', 'sync'];
    const metadata = await this.broker.store(actor, {
      workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID,
      resourceId: pageId, bundle, allowedCapabilities, allowedExecutionModes: [executionMode],
    });
    return this.connectionResult(connection.id, pageId, mcpServerUrl, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
  }

  async rotateToken(ctx: AuthContext | null, connectionId: string, input: RotatePancakeMcpInput): Promise<PancakeMcpConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const mcpToken = this.validateToken(input?.mcpToken);
    if (input?.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)) {
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    const connection = await this.loadActiveConnection(actor, connectionId);
    const lease = await this.resolveLease(actor, connection, 'validate', executionMode);
    const mcpServerUrl = resolveAllowedPancakeMcpUrl(executionMode, input?.mcpServerUrl ?? lease.url);
    const headerMode = this.validateAuthHeaderMode(input?.authHeaderMode ?? lease.headerMode, executionMode);
    await this.verifyPage(actor, executionMode, connection.pageId, mcpServerUrl, mcpToken, headerMode);

    const nextBundle = lease.strategy === 'mcp-token'
      ? { strategy: 'mcp-token' as const, mcpToken, mcpServerUrl, pageId: connection.pageId, authHeaderMode: headerMode }
      : { strategy: 'api-key' as const, apiKey: mcpToken, accountId: connection.pageId, resourceId: connection.pageId, baseUrl: mcpServerUrl, keyHeader: headerMode };
    try {
      const metadata = await this.broker.rotate(actor, connection.id, nextBundle, input?.expectedVersion);
      return this.connectionResult(connection.id, connection.pageId, mcpServerUrl, metadata.credentialVersion, 'active', executionMode, metadata.rotatedAt);
    } catch (error) { throw this.mapBrokerError(error); }
  }

  async revoke(ctx: AuthContext | null, connectionId: string): Promise<PancakeMcpConnectionResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['validate', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') {
      throw new PancakeMcpConnectorError('CONNECTION_NOT_FOUND', 404);
    }
    let credentialVersion = 0;
    try { credentialVersion = (await this.broker.revoke(actor, connection.id)).credentialVersion; }
    catch (error) { if (!(error instanceof CredentialBrokerError && error.code === 'CREDENTIAL_NOT_FOUND')) throw this.mapBrokerError(error); }
    await this.callSource(() => this.source.revokeConnection(actor, connection.id));
    return this.connectionResult(connection.id, connection.pageId, '', credentialVersion, 'revoked', executionMode, this.now().toISOString());
  }

  async discoverTools(ctx: AuthContext | null, connectionId: string): Promise<PancakeMcpToolDiscoveryResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['discover', 'read']);
    this.validateConnectionId(connectionId);
    const connection = await this.loadActiveConnection(actor, connectionId);
    const lease = await this.resolveLease(actor, connection, 'read', executionMode);
    const mcpServerUrl = resolveAllowedPancakeMcpUrl(executionMode, lease.url);
    const result = await this.jsonRpcCall(mcpServerUrl, lease.token, 'tools/list', {}, this.validateAuthHeaderMode(lease.headerMode, executionMode));
    const rawTools = Array.isArray(result.tools) ? result.tools : null;
    if (!rawTools) throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'MCP tools/list missing tools array');

    const allowedTools: PancakeMcpDiscoveredTool[] = [];
    const blockedToolNames: string[] = [];
    const nameCounts = new Map<string, number>();
    for (const item of rawTools) {
      const n = isRecord(item) && typeof item.name === 'string' ? item.name.trim() : '';
      if (n && !/[\x00-\x1f\x7f]/.test(n)) nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
    }
    const emitted = new Set<string>();
    for (const item of rawTools) {
      if (!isRecord(item)) continue;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!name || /[\x00-\x1f\x7f]/.test(name) || emitted.has(name)) continue;
      emitted.add(name);
      const ann = isRecord(item.annotations) ? item.annotations : undefined;
      const isSafe = nameCounts.get(name) === 1 && ALLOWED_PANCAKE_MCP_READ_ONLY_TOOLS.has(name) && !MUTATING_MCP_TOOL_VERB_RE.test(name) && !PANCAKE_MCP_DENIED_MUTATION_RE.test(name) && ann?.destructiveHint !== true && ann?.readOnlyHint !== false;
      if (isSafe) allowedTools.push({ name, description: typeof item.description === 'string' ? item.description.slice(0, 256) : null, readOnly: true });
      else blockedToolNames.push(name);
    }
    return { connectionId: connection.id, provider: 'pancake', connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, pageId: connection.pageId, executionMode, allowedTools, blockedToolNames, discoveredAt: this.now().toISOString() };
  }

  async syncConversations(ctx: AuthContext | null, connectionId: string, input: SyncPancakeMcpConversationsInput = {}): Promise<PancakeMcpConversationSyncResult> {
    const actor = this.requireAdmin(ctx);
    const executionMode = this.requireExecutionMode(actor, ['sync']);
    this.validateConnectionId(connectionId);
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CONVERSATIONS_PER_SYNC) throw new PancakeMcpConnectorError('INPUT_INVALID', 400, `limit must be between 1 and ${MAX_CONVERSATIONS_PER_SYNC}`);
    const toolName = assertAllowedPancakeMcpTool(input.toolName ?? 'list_conversations');
    const connection = await this.loadActiveConnection(actor, connectionId);
    const expectedRoute = executionMode === 'live' ? 'pancake-page-api' : 'pancake-synthetic';
    if (connection.route !== expectedRoute) throw new PancakeMcpConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Connection source authority does not match runtime execution mode');
    const lease = await this.resolveLease(actor, connection, 'sync', executionMode);
    const mcpServerUrl = resolveAllowedPancakeMcpUrl(executionMode, lease.url);
    const headerMode = this.validateAuthHeaderMode(lease.headerMode, executionMode);
    const toolArgs: Record<string, unknown> = {
      page_id: connection.pageId, limit,
      ...(input.sinceDate ? { since: Math.floor(Date.parse(`${input.sinceDate}T00:00:00.000Z`) / 1000) } : {}),
      ...(input.untilDate ? { until: Math.floor(Date.parse(`${input.untilDate}T23:59:59.999Z`) / 1000) } : {}),
      ...(input.continuationCursor ? { last_conversation_id: input.continuationCursor } : {}),
    };
    const result = await this.jsonRpcCall(mcpServerUrl, lease.token, 'tools/call', { name: toolName, arguments: toolArgs }, headerMode);
    if (result.isError === true) throw new PancakeMcpConnectorError('PROVIDER_UNAVAILABLE', 502, 'Pancake MCP tool returned an error');
    const allRawConversations = extractMcpRows(result, 'conversations');
    const rawConversations = allRawConversations.slice(0, limit);
    const hasExplicitMore = result.has_more === true || allRawConversations.length > limit;
    // Hydrate threads via get_messages when list_conversations returns conversation headers without inline messages
    const hydratedConversations: unknown[] = [];
    for (const rawConv of rawConversations) {
      if (isRecord(rawConv) && (!Array.isArray(rawConv.messages) || rawConv.messages.length === 0)) {
        const convId = safeId(rawConv.id ?? rawConv.conversation_id);
        if (convId) {
          try {
            const msgRes = await this.jsonRpcCall(
              mcpServerUrl,
              lease.token,
              'tools/call',
              { name: 'get_messages', arguments: { page_id: connection.pageId, conversation_id: convId } },
              headerMode,
            );
            if (msgRes.isError !== true) {
              const threadMsgs = extractMcpRows(msgRes, 'messages');
              hydratedConversations.push({ ...rawConv, messages: threadMsgs });
              continue;
            }
          } catch {
            /* keep conversation header as-is if get_messages is unavailable on synthetic mock */
          }
        }
      }
      hydratedConversations.push(rawConv);
    }
    const normalized = normalizeConversations(hydratedConversations, connection.pageId);
    const truncated = hasExplicitMore || normalized.truncated;
    const lastConv = rawConversations.at(-1);
    const continuationCursor = truncated && isRecord(lastConv) ? safeId(lastConv.id ?? lastConv.conversation_id) : null;
    const observedAt = this.now().toISOString();
    const receipts: SourceReceipt[] = [];
    let duplicateReceipts = 0;
    for (const msg of normalized.messages) {
      const observation: SourceObservation = {
        schemaVersion: 1, provider: 'pancake', route: expectedRoute, accountId: connection.pageId, synthetic: executionMode !== 'live',
        sourceAuthority: executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture', completeness: truncated ? 'partial' : 'UNKNOWN', verification: 'UNVERIFIED',
        receiptId: `pk-mcp-${createHash('sha256').update(`${connection.pageId}\0${msg.conversationId}\0${msg.messageId}`, 'utf8').digest('hex').slice(0, 32)}`,
        native: { system: 'pancake', pageId: connection.pageId, conversationId: msg.conversationId, messageId: msg.messageId, eventId: null, revision: null },
        observedAt, occurredAt: msg.occurredAt, lifecycle: 'upsert-observed', displayName: msg.displayName,
        rawPayload: { utterance: msg.utterance, speaker: msg.speaker, original: { connector: PANCAKE_REMOTE_MCP_CONNECTOR_ID, authStrategy: 'mcp-token', executionMode, toolName, conversationId: msg.conversationId, messageId: msg.messageId } },
      };
      const receipt = await this.callSource(() => this.source.intake(actor, connection.id, observation, { claimResponsibility: false }));
      receipts.push(receipt);
      if (receipt.disposition === 'receipt_duplicate') duplicateReceipts += 1;
    }
    return { connectionId: connection.id, provider: 'pancake', connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, pageId: connection.pageId, toolName, executionMode, fetchedConversations: rawConversations.length, acquiredReceipts: receipts.length - duplicateReceipts, duplicateReceipts, truncated, continuationCursor, completeness: truncated ? 'PARTIAL' : 'UNKNOWN', syncedAt: observedAt, receipts };
  }

  private async verifyPage(actor: AuthContext, mode: Exclude<ProviderExecutionMode, 'disabled'>, pageId: string, mcpServerUrl: string, token: string, headerMode: PancakeMcpAuthHeaderMode): Promise<void> {
    if (mode === 'live') {
      const { pages } = await this.discoverPages(actor, { mcpServerUrl, mcpToken: token, authHeaderMode: headerMode });
      if (!pages.some((page) => page.pageId === pageId)) {
        throw new PancakeMcpConnectorError('FORBIDDEN', 403, 'Page is outside the token authorization');
      }
      return;
    }
    await this.jsonRpcCall(mcpServerUrl, token, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'north-start-pancake-mcp', version: '1.0.0' } }, headerMode);
  }

  private async jsonRpcCall(
    url: string, token: string, method: 'initialize' | 'tools/list' | 'tools/call',
    params: Record<string, unknown>, headerMode: PancakeMcpAuthHeaderMode = 'authorization-bearer',
  ): Promise<Record<string, unknown>> {
    const reader = this.remoteReaders[headerMode];
    if (reader && url.startsWith('https:')) {
      try { return await reader(url, token, method, params); } catch (error) {
        const unauthorized = error instanceof Error && 'code' in error && error.code === 'MCP_BINDING_REVOKED';
        throw new PancakeMcpConnectorError(unauthorized ? 'TOKEN_VALIDATION_FAILED' : 'PROVIDER_UNAVAILABLE', unauthorized ? 401 : 502);
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    const authHeaders: Record<string, string> = headerMode === 'authorization-bearer' ? { authorization: `Bearer ${token}` } : { [headerMode]: token };
    let response: PancakeMcpHttpResponse;
    try {
      response = await this.fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...authHeaders, ...PANCAKE_CHAT_MCP_HEADERS },
        body: JSON.stringify({ jsonrpc: '2.0', id: `ns-${method}`, method, params }),
        redirect: 'error', signal: controller.signal,
      });
    } catch { throw new PancakeMcpConnectorError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake MCP endpoint'); }
    finally { clearTimeout(timer); }

    if (response.status === 401 || response.status === 403) throw new PancakeMcpConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake MCP server rejected the token');
    if (!response.ok) throw new PancakeMcpConnectorError('PROVIDER_UNAVAILABLE', 502, `Pancake MCP endpoint returned HTTP ${response.status}`);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Pancake MCP endpoint'); }
    if (JSON.stringify(payload).includes(token)) throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed safety check');
    if (!isRecord(payload) || payload.jsonrpc !== '2.0') throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON-RPC 2.0 envelope');
    if (isRecord(payload.error)) {
      const code = payload.error.code;
      if (code === -32001 || code === 401 || code === 403) throw new PancakeMcpConnectorError('TOKEN_VALIDATION_FAILED', 401, 'Pancake MCP RPC authentication failed');
      throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Pancake MCP JSON-RPC error');
    }
    if (!isRecord(payload.result)) throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Missing JSON-RPC result object');
    return payload.result;
  }

  private requireAdmin(ctx: AuthContext | null): AuthContext {
    if (!ctx?.workspaceId || !ctx.userId) throw new PancakeMcpConnectorError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new PancakeMcpConnectorError('FORBIDDEN', 403);
    return ctx;
  }
  private requireExecutionMode(actor: AuthContext, operations: readonly ScopedPilotReadOperation[]): Exclude<ProviderExecutionMode, 'disabled'> {
    try {
      const resolved = resolveScopedConnectorExecutionMode(this.resolveRuntime(), { workspaceId: actor.workspaceId, connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, operations, now: this.now() });
      if (!resolved) throw new PancakeMcpConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
      return resolved;
    } catch (error) {
      if (error instanceof PancakeMcpConnectorError) throw error;
      throw new PancakeMcpConnectorError('PROVIDER_EXECUTION_DISABLED', 403, 'Runtime classification failed closed');
    }
  }
  private validatePageId(pageId: unknown): string {
    if (typeof pageId !== 'string' || !PAGE_ID_RE.test(pageId.trim())) throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'pageId must be a valid identifier');
    return pageId.trim();
  }
  private validateAuthHeaderMode(mode: unknown, executionMode: Exclude<ProviderExecutionMode, 'disabled'>): PancakeMcpAuthHeaderMode {
    if (executionMode === 'live') {
      if (mode === undefined || mode === 'x-pancake-page-access-token') return 'x-pancake-page-access-token';
      if (mode === 'x-pancake-user-access-token' || mode === 'authorization-bearer') return mode;
      throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'Pancake Chat requires a Page Access Token, User Access Token, or OAuth Bearer token');
    }
    if (mode === undefined || mode === 'authorization-bearer') return 'authorization-bearer';
    if (mode === 'x-api-key' || mode === 'x-pancake-page-access-token' || mode === 'x-pancake-user-access-token') return mode;
    throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'authHeaderMode must be authorization-bearer, x-pancake-page-access-token, x-pancake-user-access-token, or x-api-key');
  }
  private validateToken(token: unknown): string {
    if (typeof token !== 'string' || token.trim().length < 8 || token.trim().length > 2048 || /[\s\x00-\x1f\x7f]/.test(token.trim())) throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'mcpToken format is invalid');
    return token.trim();
  }
  private validateConnectionId(connectionId: unknown): void { if (typeof connectionId !== 'string' || !UUID_RE.test(connectionId)) throw new PancakeMcpConnectorError('INPUT_INVALID', 400, 'connectionId must be a valid UUID'); }
  private async loadActiveConnection(actor: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.callSource(() => this.source.connection(actor, connectionId));
    if (connection.workspaceId !== actor.workspaceId || connection.provider !== 'pancake') throw new PancakeMcpConnectorError('CONNECTION_NOT_FOUND', 404);
    if (connection.status !== 'active') throw new PancakeMcpConnectorError('CONNECTION_REVOKED', 409, 'Connection has been revoked');
    return connection;
  }
  private async resolveLease(actor: AuthContext, connection: SourceConnection, capability: ConnectorCapability, executionMode: Exclude<ProviderExecutionMode, 'disabled'>) {
    try {
      const { bundle } = await this.broker.resolve<PancakeMcpCredentialBundle | (McpTokenBundle & { readonly authHeaderMode?: PancakeMcpAuthHeaderMode })>({
        workspaceId: actor.workspaceId, connectionId: connection.id, connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID,
        resourceId: connection.pageId, capability, executionMode, connectionStatus: connection.status,
      });
      return bundle.strategy === 'mcp-token' ? { strategy: bundle.strategy, url: bundle.mcpServerUrl, token: bundle.mcpToken, headerMode: bundle.authHeaderMode } : { strategy: bundle.strategy, url: bundle.baseUrl, token: bundle.apiKey, headerMode: bundle.keyHeader };
    } catch (error) { throw this.mapBrokerError(error); }
  }
  private async callSource<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (error) {
      const mapped = error instanceof SourceIntegrationError ? SOURCE_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new PancakeMcpConnectorError(mapped[0], mapped[1]);
      throw new PancakeMcpConnectorError('PROVIDER_UNAVAILABLE', 503);
    }
  }
  private connectionResult(connectionId: string, pageId: string, mcpServerUrl: string, credentialVersion: number, status: 'active' | 'revoked', executionMode: Exclude<ProviderExecutionMode, 'disabled'>, validatedAt: string): PancakeMcpConnectionResult {
    return { connectionId, provider: 'pancake', connectorId: PANCAKE_REMOTE_MCP_CONNECTOR_ID, authStrategy: 'mcp-token', pageId, mcpServerUrl, credentialVersion, status, executionMode, validatedAt };
  }
  private mapBrokerError(error: unknown): PancakeMcpConnectorError {
    const mapped = error instanceof CredentialBrokerError ? BROKER_ERROR_MAP[error.code] : undefined;
    return mapped ? new PancakeMcpConnectorError(mapped[0], mapped[1]) : new PancakeMcpConnectorError('PROVIDER_UNAVAILABLE', 503);
  }
}

export class PancakeMcpSyncHandler implements ConnectorSyncHandler {
  readonly connectorId = PANCAKE_REMOTE_MCP_CONNECTOR_ID;
  constructor(
    private readonly connector: Pick<PancakeMcpConnectorService, 'syncConversations'>,
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    if (connection.provider !== 'pancake') return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && (meta.authStrategy === 'api-key' || meta.authStrategy === 'mcp-token');
  }

  async execute(ctx: AuthContext, connection: SourceConnection, request?: ConnectorSyncDispatchRequest): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const synced = await this.connector.syncConversations(ctx, connection.id, {
        ...(request?.sinceDate ? { sinceDate: request.sinceDate } : {}),
        ...(request?.untilDate ? { untilDate: request.untilDate } : {}),
        ...(request?.continuationCursor ? { continuationCursor: request.continuationCursor } : {}),
      });
      const isPartial = synced.truncated === true;
      return {
        connectorId: this.connectorId, state: isPartial ? 'PARTIAL' : 'COMPLETED', recordsAcquired: synced.acquiredReceipts,
        completeness: isPartial ? 'PARTIAL' : 'UNKNOWN', truncated: isPartial,
        ...(synced.continuationCursor ? { continuationCursor: synced.continuationCursor, cursorWatermark: synced.continuationCursor } : {}),
        counts: { pagesProcessed: 1, recordsAcquired: synced.fetchedConversations, recordsPersisted: synced.receipts.length, newlyAdmitted: synced.acquiredReceipts, duplicates: synced.duplicateReceipts, failedRecords: 0 },
        nextAction: isPartial
          ? `Đã đồng bộ một phần (${synced.acquiredReceipts} mới, ${synced.duplicateReceipts} trùng) qua Pancake Remote MCP; còn thêm dữ liệu để tiếp tục.`
          : `Đã đồng bộ ${synced.acquiredReceipts} bản ghi hội thoại mới (${synced.duplicateReceipts} trùng) qua Pancake Remote MCP; độ đầy đủ vẫn là UNKNOWN.`,
      };
    } catch (error) {
      const mapped = error instanceof PancakeMcpConnectorError ? SYNC_ERROR_MAP[error.code] : undefined;
      if (mapped) throw new IntegrationSyncError(mapped[0], mapped[1], (error as Error).message);
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const safeId = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.trim().length <= 200 && !/[\x00-\x1f\x7f]/.test(v.trim()) ? v.trim() : null);
const safeUtterance = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, MAX_UTTERANCE_LENGTH) : '');

function extractMcpRows(result: Record<string, unknown>, key: string): unknown[] {
  const pick = (o: unknown) => (Array.isArray(o) ? o : isRecord(o) ? (Array.isArray(o[key]) ? o[key] : Array.isArray(o.data) ? o.data : null) : null);
  const direct = pick(result.structuredContent) ?? pick(result);
  if (direct) return direct;
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string') continue;
      let parsed: unknown;
      try { parsed = JSON.parse(block.text); } catch { throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON inside MCP text content'); }
      const found = pick(parsed);
      if (found) return found;
    }
  }
  throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'MCP tools/call result missing ' + key);
}

function normalizeConversations(rawConversations: unknown[], pageId: string) {
  const out: Array<{ messageId: string; conversationId: string; utterance: string; speaker: 'customer' | 'staff' | 'unknown'; occurredAt: string | null; displayName: string }> = [];
  let truncated = false;
  for (const item of rawConversations) {
    if (!isRecord(item)) continue;
    const convId = safeId(item.id ?? item.conversation_id);
    if (!convId) continue;
    if ((safeId(item.page_id) ?? pageId) !== pageId) throw new PancakeMcpConnectorError('PROVIDER_RESPONSE_INVALID', 502, 'Foreign page_id in MCP response');
    const rawName = (isRecord(item.page_customer) ? item.page_customer.name : undefined)
      ?? (Array.isArray(item.customers) && isRecord(item.customers[0]) ? item.customers[0].name : undefined)
      ?? (isRecord(item.conv_from) ? item.conv_from.name : undefined)
      ?? (isRecord(item.from) ? item.from.name : undefined) ?? item.customer_name;
    const displayName = (typeof rawName === 'string' ? rawName.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128) : '') || `Pancake ${convId}`;
    const allMsgs = Array.isArray(item.messages) ? item.messages : [];
    if (allMsgs.length > MAX_MESSAGES_PER_CONVERSATION) truncated = true;
    for (const m of allMsgs.slice(0, MAX_MESSAGES_PER_CONVERSATION)) {
      const msgId = isRecord(m) ? safeId(m.id ?? m.message_id) : null;
      if (!isRecord(m) || !msgId) continue;
      out.push({ messageId: msgId, conversationId: convId, utterance: m.is_removed === true ? '' : safeUtterance(m.message ?? m.original_message), speaker: m.is_from_page === true ? 'staff' : m.is_from_page === false ? 'customer' : 'unknown', occurredAt: normalizeTimestamp(m.inserted_at ?? m.updated_at), displayName });
    }
  }
  return { messages: out, truncated };
}
