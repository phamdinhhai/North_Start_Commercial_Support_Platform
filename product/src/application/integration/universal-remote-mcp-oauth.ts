import { createHash } from 'node:crypto';
import { formatAdsSyncNextAction, type AdsBridgePersistResult } from './ads-connector-destination.bridge';
import type { AuthContext } from '../../ports/auth';
import type { CredentialBrokerPort } from '../../ports/connector-credential-bundle';
import { IntegrationSyncError, type ConnectorSyncDispatchOutcome, type ConnectorSyncHandler } from '../../ports/integration-sync';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
import {
  OAuthFlowError, type DeploymentOAuthClientConfig, type OAuthAuthorizationStateScope,
  type OAuthAuthorizationStateSecret, type WorkspaceOAuthConfigStore,
} from '../../ports/workspace-oauth-config';
import {
  OFFICIAL_MCP_PROFILES, type McpAuthHeaderMode, type OfficialMcpConnectorId,
  type OfficialMcpDiscoveredTool, type OfficialMcpProfile,
} from './official-mcp-profiles';
import {
  isRecord, pickPinnedOAuthUrl, UniversalMcpError,
  type DiscoveredMcpResource, type UniversalMcpErrorCode,
} from './universal-remote-mcp-helpers';
import type { McpPendingGrantBridge, OAuthActivateGrantResult, OAuthDiscoveredResourcesResult } from './oauth-flow-types';
import type { StrategicOAuthConnectorId } from './oauth-provider-descriptors';

export interface UniversalMcpSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}

export interface UniversalMcpProfileSummary {
  readonly connectorId: OfficialMcpConnectorId;
  readonly providerId: OfficialMcpProfile['providerId'];
  readonly displayName: string;
  readonly configured: boolean;
  readonly supportsOAuth: boolean;
  readonly supportsDcr: boolean;
  readonly supportsDirectToken: boolean;
  readonly canonicalEndpoints: readonly string[];
  readonly allowSelfHostedHttps: boolean;
  readonly authHeaderModes: readonly McpAuthHeaderMode[];
  readonly defaultAuthHeaderMode: McpAuthHeaderMode;
  readonly readOnlyToolCount: number;
  readonly source: 'workspace' | 'deployment' | 'dcr_automatic' | 'direct_token' | 'direct_token_only';
  readonly redirectUri: string | null;
  readonly operatorSidecarConfigured?: boolean;
}

export interface UniversalMcpDiscoverResult {
  readonly connectorId: OfficialMcpConnectorId;
  readonly endpointUrl: string;
  readonly authHeaderMode: McpAuthHeaderMode;
  readonly allowedReadOnlyTools: readonly OfficialMcpDiscoveredTool[];
  readonly blockedToolNames: readonly string[];
  readonly resources: readonly DiscoveredMcpResource[];
}

export interface UniversalMcpConnectResult {
  readonly connectionId: string;
  readonly provider: SourceConnection['provider'];
  readonly connectorId: OfficialMcpConnectorId;
  readonly authStrategy: 'mcp-token';
  readonly resourceId: string;
  readonly resourceName?: string;
  readonly endpointUrl: string;
  readonly credentialVersion: number;
  readonly status: 'active';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly validatedAt: string;
  readonly adAccountId?: string;
  readonly advertiserId?: string;
  readonly pageId?: string;
  readonly shopId?: string;
  readonly customerId?: string;
}

export interface UniversalMcpOAuthStartResult {
  readonly connectorId: OfficialMcpConnectorId;
  readonly endpointUrl: string;
  readonly authorizeUrl: string;
  readonly redirectUri: string;
  readonly stateExpiresAt: string;
  readonly dcrUsed: boolean;
}

export interface UniversalMcpOAuthCallbackResult {
  readonly ok: boolean;
  readonly connectorId?: OfficialMcpConnectorId;
  readonly grantId?: string;
  readonly resources?: readonly DiscoveredMcpResource[];
  readonly errorCode?: UniversalMcpErrorCode;
  readonly redirectUrl: string;
}

export interface StreamableHttpMcpCallerInput {
  readonly url: string;
  readonly token: string;
  readonly authHeaderMode?: McpAuthHeaderMode;
  readonly method: 'initialize' | 'tools/list' | 'tools/call';
  readonly params: Readonly<Record<string, unknown>>;
  readonly allowedOrigins?: ReadonlySet<string> | null;
  readonly allowSelfHostedHttps?: boolean;
  readonly allowLoopbackHttp?: boolean;
  readonly allowedTools: ReadonlySet<string>;
  readonly allowLayeredMetaTools?: boolean;
  readonly bypassCatalogCache?: boolean;
  readonly fixedHeaders?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

export type StreamableHttpMcpCaller = (input: StreamableHttpMcpCallerInput) => Promise<Record<string, unknown>>;
export type UniversalHttpFetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface ExtendedMcpOAuthStateSecret extends OAuthAuthorizationStateSecret {
  readonly endpointUrl?: string;
  readonly tokenUrl?: string;
  readonly dcrUsed?: boolean;
}

interface LocalPendingState {
  readonly scope: OAuthAuthorizationStateScope;
  readonly secret: ExtendedMcpOAuthStateSecret;
  readonly expiresAtMs: number;
}

export const sha256Base64Url = (v: string) => createHash('sha256').update(v, 'utf8').digest('base64url');

export class McpOAuthStateManager {
  private readonly localStates = new Map<string, LocalPendingState>();
  private readonly consumedStates = new Set<string>();

  constructor(
    private readonly workspaceConfig: WorkspaceOAuthConfigStore | null,
    private readonly now: () => number,
    private readonly ttlMs: number,
  ) {}

  async store(actor: AuthContext, scope: OAuthAuthorizationStateScope, secret: ExtendedMcpOAuthStateSecret): Promise<void> {
    if (this.workspaceConfig) {
      await this.workspaceConfig.storeState(actor, scope, secret, this.ttlMs).catch((err) => {
        throw mapOAuthError(err);
      });
      return;
    }
    const nowMs = this.now();
    for (const [k, v] of this.localStates) if (v.expiresAtMs <= nowMs) this.localStates.delete(k);
    if (this.localStates.size >= 500) {
      const oldest = this.localStates.keys().next().value;
      if (oldest) this.localStates.delete(oldest);
    }
    this.localStates.set(scope.stateHash, { scope, secret, expiresAtMs: nowMs + this.ttlMs });
  }

  async consume(actor: AuthContext, connectorId: OfficialMcpConnectorId, rawState: string): Promise<ExtendedMcpOAuthStateSecret> {
    const scope: OAuthAuthorizationStateScope = {
      stateHash: sha256Base64Url(rawState), workspaceId: actor.workspaceId, userId: actor.userId, connectorId,
    };
    if (this.workspaceConfig) {
      return this.workspaceConfig.consumeState(actor, scope).catch((err) => {
        throw mapOAuthError(err);
      }) as Promise<ExtendedMcpOAuthStateSecret>;
    }
    const item = this.localStates.get(scope.stateHash);
    if (!item) {
      if (this.consumedStates.has(scope.stateHash)) throw new UniversalMcpError('OAUTH_STATE_REPLAYED', 400);
      throw new UniversalMcpError('OAUTH_STATE_INVALID', 400);
    }
    if (item.scope.workspaceId !== scope.workspaceId || item.scope.userId !== scope.userId || item.scope.connectorId !== scope.connectorId) {
      throw new UniversalMcpError('OAUTH_STATE_MISMATCH', 403);
    }
    this.localStates.delete(scope.stateHash);
    if (this.consumedStates.size >= 2000) {
      const oldest = this.consumedStates.values().next().value;
      if (oldest) this.consumedStates.delete(oldest);
    }
    this.consumedStates.add(scope.stateHash);
    if (this.now() >= item.expiresAtMs) throw new UniversalMcpError('OAUTH_STATE_EXPIRED', 400);
    return item.secret;
  }
}

function mapOAuthError(error: unknown): UniversalMcpError {
  if (error instanceof OAuthFlowError) {
    return new UniversalMcpError(error.code as UniversalMcpErrorCode, error.status, error.message);
  }
  return new UniversalMcpError('OAUTH_STATE_INVALID', 400);
}

async function fetchOAuthSameOrigin(
  fetcher: UniversalHttpFetcher,
  url: string,
  init: RequestInit,
): Promise<Response> {
  let current = url;
  const origin = new URL(url).origin;
  for (let hop = 0; hop <= 2; hop += 1) {
    const res = await fetcher(current, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc || hop === 2) return res;
      const next = new URL(loc, current);
      if (next.origin !== origin || next.username || next.password || next.hash) return res;
      current = next.toString();
      continue;
    }
    return res;
  }
  throw new Error('Redirect limit exceeded');
}

export async function registerDynamicMcpClient(input: {
  readonly fetcher: UniversalHttpFetcher;
  readonly dcrUrl: string;
  readonly redirectUri: string;
  readonly profile: OfficialMcpProfile;
  readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fallback: { readonly authorizeUrl: string; readonly tokenUrl: string };
  readonly timeoutMs: number;
}): Promise<{ readonly clientId: string; readonly clientSecret: string; readonly authorizeUrl: string; readonly tokenUrl: string }> {
  const scopeStr = input.profile.oauthScopes.join(input.profile.oauthScopeDelimiter);
  const res = await fetchOAuthSameOrigin(input.fetcher, input.dcrUrl, {
    method: 'POST', signal: AbortSignal.timeout(input.timeoutMs),
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'North Start Commercial Support Platform',
      redirect_uris: [input.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      ...(scopeStr ? { scope: scopeStr } : {}),
    }),
  }).catch(() => { throw new UniversalMcpError('OAUTH_DCR_FAILED', 502, 'Dynamic client registration request failed'); });
  if (!res.ok) {
    console.warn(JSON.stringify({ event: 'mcp.oauth.dcr_failed', connectorId: input.profile.connectorId, httpStatus: res.status }));
    throw new UniversalMcpError('OAUTH_DCR_FAILED', 502, `DCR endpoint returned HTTP ${res.status}`);
  }
  const body = await res.json().catch(() => null);
  if (!isRecord(body) || typeof body.client_id !== 'string' || !body.client_id.trim()) {
    throw new UniversalMcpError('OAUTH_DCR_FAILED', 502, 'DCR response omitted client_id');
  }
  const allowedOrigin = new URL(input.dcrUrl).origin;
  return {
    clientId: body.client_id.trim(),
    clientSecret: typeof body.client_secret === 'string' ? body.client_secret.trim() : '',
    authorizeUrl: pickPinnedOAuthUrl(body.authorization_endpoint, input.fallback.authorizeUrl, input.mode, allowedOrigin),
    tokenUrl: pickPinnedOAuthUrl(body.token_endpoint, input.fallback.tokenUrl, input.mode, allowedOrigin),
  };
}

export async function exchangeMcpOAuthCode(input: {
  readonly fetcher: UniversalHttpFetcher;
  readonly tokenUrl: string;
  readonly config: DeploymentOAuthClientConfig;
  readonly code: string;
  readonly codeVerifier: string;
  readonly resourceUrl: string;
  readonly timeoutMs: number;
  readonly now: () => number;
}): Promise<{ readonly accessToken: string; readonly refreshToken: string | null; readonly expiresAt: string | null }> {
  const params = new URLSearchParams({
    grant_type: 'authorization_code', client_id: input.config.clientId, redirect_uri: input.config.redirectUri,
    code: input.code, code_verifier: input.codeVerifier, resource: input.resourceUrl,
    ...(input.config.clientSecret ? { client_secret: input.config.clientSecret } : {}),
  });
  const res = await fetchOAuthSameOrigin(input.fetcher, input.tokenUrl, {
    method: 'POST', signal: AbortSignal.timeout(input.timeoutMs),
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: params.toString(),
  }).catch(() => { throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, 'OAuth token exchange failed'); });
  if (!res.ok) {
    console.warn(JSON.stringify({ event: 'mcp.oauth.token_exchange_failed', origin: new URL(input.tokenUrl).origin, httpStatus: res.status }));
    throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, `OAuth token endpoint returned HTTP ${res.status}`);
  }
  const raw = await res.json().catch(() => null);
  if (!isRecord(raw) || (input.config.clientSecret && JSON.stringify(raw).includes(input.config.clientSecret))) {
    throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, 'Invalid OAuth token payload');
  }
  const record = isRecord(raw.data) && typeof raw.data.access_token === 'string' ? raw.data : raw;
  const accessToken = typeof record.access_token === 'string' ? record.access_token.trim() : '';
  if (!accessToken) throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, 'OAuth token payload omitted access_token');
  const refreshToken = typeof record.refresh_token === 'string' && record.refresh_token.trim() ? record.refresh_token.trim() : null;
  const expSec = typeof record.expires_in === 'string' ? Number(record.expires_in) : record.expires_in;
  const expiresAt = typeof expSec === 'number' && Number.isFinite(expSec) && expSec > 0 ? new Date(input.now() + expSec * 1000).toISOString() : null;
  return { accessToken, refreshToken, expiresAt };
}

const MAX_FALLBACK_MCP_RESPONSE_BYTES = 2_097_152;
const FALLBACK_MUTATING_TOOL_RE = /(create|update|delete|remove|mutate|write|send|publish|pause|resume|set_|add_|edit_|tag_)/i;
const LAYERED_META_TOOLS = new Set(['list_tools', 'get_tools', 'get_tool_schema', 'describe_tool', 'call_tool', 'execute_tool']);

async function readBoundedMcpResponseText(res: Response, maxBytes = MAX_FALLBACK_MCP_RESPONSE_BYTES): Promise<string> {
  const declaredLen = Number(res.headers?.get?.('content-length') ?? 'NaN');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    void res.body?.cancel?.().catch(() => undefined);
    throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'MCP response exceeded 2 MiB bound');
  }
  const reader = res.body?.getReader?.();
  if (reader) {
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'MCP response exceeded 2 MiB bound');
        }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks).toString('utf8');
    } finally {
      reader.releaseLock();
    }
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'MCP response exceeded 2 MiB bound');
  }
  return text;
}

export async function defaultStreamableHttpMcpCall(
  fetcher: UniversalHttpFetcher,
  defaultTimeoutMs: number,
  input: StreamableHttpMcpCallerInput,
): Promise<Record<string, unknown>> {
  const authHeaders: Record<string, string> = {
    ...(input.fixedHeaders ?? {}),
    ...(!input.authHeaderMode || input.authHeaderMode === 'authorization-bearer'
      ? { authorization: `Bearer ${input.token}` }
      : { [input.authHeaderMode]: input.token }),
  };
  const rpc = async (id: number | null, method: string, params?: Record<string, unknown>, sessionId?: string) => {
    const res = await fetchOAuthSameOrigin(fetcher, input.url, {
      method: 'POST', signal: AbortSignal.timeout(input.timeoutMs ?? defaultTimeoutMs),
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18', ...authHeaders,
        ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
      },
      body: JSON.stringify(id === null
        ? { jsonrpc: '2.0', method, ...(params ? { params } : {}) }
        : { jsonrpc: '2.0', id, method, params: params ?? {} }),
    });
    if (res.status === 401 || res.status === 403) throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422);
    if (id === null) {
      if (!res.ok && res.status !== 202 && res.status !== 204) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502);
      return { result: {}, sessionId: res.headers.get('mcp-session-id') ?? sessionId };
    }
    if (!res.ok) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502);
    const text = await readBoundedMcpResponseText(res);
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    let parsed: unknown;
    if (ct.includes('text/event-stream')) {
      const line = text.split(/\r?\n/u).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).reverse().find(Boolean);
      parsed = line ? JSON.parse(line) : null;
    } else parsed = JSON.parse(text);
    if (!isRecord(parsed) || !isRecord(parsed.result)) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502);
    return { result: parsed.result, sessionId: res.headers.get('mcp-session-id') ?? sessionId };
  };
  if (input.method === 'tools/call') {
    const name = typeof input.params.name === 'string' ? input.params.name : '';
    const isLayeredMeta = input.allowLayeredMetaTools === true && LAYERED_META_TOOLS.has(name);
    const allowed = (input.allowedTools.has(name) && !FALLBACK_MUTATING_TOOL_RE.test(name)) || isLayeredMeta;
    if (!allowed) throw new UniversalMcpError('TOOL_NOT_ALLOWED', 403, 'Tool outside allowlist');
    if (isLayeredMeta && (name === 'call_tool' || name === 'execute_tool')) {
      const args = isRecord(input.params.arguments) ? input.params.arguments : {};
      const targetRaw = args.tool_name ?? args.toolName ?? args.tool ?? args.name;
      const target = typeof targetRaw === 'string' ? targetRaw.trim() : '';
      if (!target || !input.allowedTools.has(target) || FALLBACK_MUTATING_TOOL_RE.test(target)) {
        throw new UniversalMcpError('TOOL_NOT_ALLOWED', 403, `Layered target tool '${target || 'unknown'}' is outside read-only allowlist`);
      }
    }
  }
  const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'north-start-universal-mcp', version: '1.0.0' } });
  await rpc(null, 'notifications/initialized', undefined, init.sessionId).catch(() => undefined);
  if (input.method === 'initialize') return init.result;
  const res = await rpc(2, input.method, { ...input.params }, init.sessionId);
  return res.result;
}

export class UniversalMcpSyncHandler implements ConnectorSyncHandler {
  constructor(
    readonly connectorId: OfficialMcpConnectorId,
    private readonly service: { syncConnection(ctx: AuthContext | null, connectorId: OfficialMcpConnectorId, connectionId: string): Promise<{ readonly recordsAcquired: number; readonly toolName: string; readonly report?: { readonly pages: number; readonly persistence: AdsBridgePersistResult; readonly credentialVersion: number; readonly syncStatus?: 'COMPLETE' | 'PARTIAL'; readonly truncated?: boolean; readonly continuationCursor?: string | null } }> },
    private readonly broker: Pick<CredentialBrokerPort, 'inspect'>,
  ) {}

  async canHandle(ctx: AuthContext, connection: SourceConnection): Promise<boolean> {
    const profile = OFFICIAL_MCP_PROFILES[this.connectorId];
    if (connection.provider !== profile.sourceProvider) return false;
    const meta = await this.broker.inspect(ctx, connection.id);
    return meta !== null && meta.connectorId === this.connectorId && meta.authStrategy === 'mcp-token';
  }

  async execute(ctx: AuthContext, connection: SourceConnection): Promise<ConnectorSyncDispatchOutcome> {
    try {
      const synced = await this.service.syncConnection(ctx, this.connectorId, connection.id);
      if (synced.report) {
        const { pages, persistence: p, credentialVersion, truncated, syncStatus } = synced.report;
        const isPartial = truncated === true || syncStatus === 'PARTIAL' || p.syncOutcome === 'partial_persistence';
        const state = p.syncOutcome === 'reauthorization_required' ? 'REAUTHORIZATION_REQUIRED'
          : isPartial ? 'PARTIAL'
          : ['persisted_new_records', 'replayed_no_new_records', 'empty_provider_result'].includes(p.syncOutcome)
            ? 'COMPLETED' : 'FAILED';
        return {
          connectorId: this.connectorId, state, recordsAcquired: synced.recordsAcquired, credentialVersion,
          counts: {
            pagesProcessed: pages, recordsAcquired: synced.recordsAcquired, recordsPersisted: p.recordsPersisted,
            newlyAdmitted: p.newlyAdmitted, duplicates: p.duplicates, failedRecords: p.failedRecords + p.invalidReportingRows,
          },
          completeness: 'UNKNOWN', syncOutcome: p.syncOutcome, cursorWatermark: p.cursorWatermark,
          nextAction: formatAdsSyncNextAction(OFFICIAL_MCP_PROFILES[this.connectorId].displayName, p),
        };
      }
      return {
        connectorId: this.connectorId, state: 'COMPLETED', recordsAcquired: synced.recordsAcquired,
        completeness: 'UNKNOWN',
        nextAction: `Đã đọc chỉ đọc ${synced.recordsAcquired} tài nguyên qua ${OFFICIAL_MCP_PROFILES[this.connectorId].displayName} (${synced.toolName}); độ đầy đủ vẫn là UNKNOWN.`,
      };
    } catch (error) {
      if (error instanceof UniversalMcpError) {
        if (error.code === 'REPORTING_NOT_SUPPORTED' || error.code === 'OAUTH_RESOURCE_NOT_AUTHORIZED') {
          const unsupported = error.code === 'REPORTING_NOT_SUPPORTED';
          return {
            connectorId: this.connectorId, state: 'FAILED', recordsAcquired: 0, completeness: 'UNKNOWN',
            errorCode: unsupported ? 'SYNC_NOT_SUPPORTED' : 'FORBIDDEN',
            ...(unsupported ? { syncOutcome: 'unsupported_destination' as const } : {}),
            counts: { pagesProcessed: 0, recordsAcquired: 0, recordsPersisted: 0, newlyAdmitted: 0, duplicates: 0, failedRecords: 0 },
            nextAction: unsupported
              ? 'Phương thức này chưa hỗ trợ đồng bộ báo cáo quảng cáo. Hãy kiểm tra phương thức kết nối khác.'
              : 'Tài khoản đã chọn không có trong danh sách được nhà cung cấp cho phép đọc báo cáo.',
          };
        }
        if (error.code === 'CONNECTION_REVOKED' || error.code === 'REAUTHORIZATION_REQUIRED' || error.code === 'TOKEN_VALIDATION_FAILED') {
          throw new IntegrationSyncError('REAUTHORIZATION_REQUIRED', 409, error.message);
        }
        if (error.code === 'PROVIDER_EXECUTION_DISABLED') throw new IntegrationSyncError('PROVIDER_EXECUTION_DISABLED', 403, error.message);
        if (error.code === 'FORBIDDEN' || error.code === 'TOOL_NOT_ALLOWED') throw new IntegrationSyncError('FORBIDDEN', 403, error.message);
        if (error.code === 'CONNECTION_NOT_FOUND') throw new IntegrationSyncError('CONNECTION_NOT_FOUND', 404, error.message);
      }
      throw new IntegrationSyncError('SYNC_UNAVAILABLE', 503);
    }
  }
}

export function buildMcpOAuthGrantBridge(host: {
  hasGrant(actor: AuthContext, grantId: string): Promise<boolean>;
  getPendingGrant(ctx: AuthContext | null, grantId: string): Promise<{
    readonly grantId: string; readonly connectorId: OfficialMcpConnectorId;
    readonly resources: readonly DiscoveredMcpResource[]; readonly grantExpiresAt: string;
  }>;
  activatePendingGrant(ctx: AuthContext | null, grantId: string, input: { readonly resourceId: string }): Promise<UniversalMcpConnectResult>;
  cancelPendingGrant(ctx: AuthContext | null, grantId: string): Promise<{ readonly grantId: string; readonly connectorId: OfficialMcpConnectorId }>;
}): McpPendingGrantBridge {
  const toFlowErr = (err: unknown) => err instanceof UniversalMcpError
    ? new OAuthFlowError(err.code as ConstructorParameters<typeof OAuthFlowError>[0], err.status, err.message)
    : new OAuthFlowError('OAUTH_CUSTODY_UNAVAILABLE', 503, 'MCP OAuth grant operation failed');
  return {
    hasGrant: (actor, grantId) => host.hasGrant(actor, grantId),
    discoverGrantResources: async (actor, grantId): Promise<OAuthDiscoveredResourcesResult> => {
      try {
        const pending = await host.getPendingGrant(actor, grantId);
        const profile = OFFICIAL_MCP_PROFILES[pending.connectorId];
        return Object.freeze({
          grantId: pending.grantId, connectorId: pending.connectorId as unknown as StrategicOAuthConnectorId,
          providerFamily: profile.oauthAppFamily ?? 'meta',
          resourceDiscoveryKind: profile.connectorId === 'tiktok-ads-mcp' ? 'tiktok_advertisers' : 'meta_ad_accounts',
          resources: pending.resources as unknown as OAuthDiscoveredResourcesResult['resources'],
          additionalCredentialsRequired: Object.freeze([]), providerScopeIsReadOnly: false,
          readOnlyEnforcement: 'north_start_capability_boundary', grantExpiresAt: pending.grantExpiresAt,
        });
      } catch (err) { throw toFlowErr(err); }
    },
    activateGrant: async (actor, grantId, input): Promise<OAuthActivateGrantResult> => {
      try {
        const activated = await host.activatePendingGrant(actor, grantId, { resourceId: input.resourceId });
        const profile = OFFICIAL_MCP_PROFILES[activated.connectorId];
        return Object.freeze({
          status: 'ACTIVE', connectionId: activated.connectionId,
          connectorId: activated.connectorId as unknown as StrategicOAuthConnectorId,
          provider: activated.provider, resourceId: activated.resourceId,
          credentialVersion: activated.credentialVersion, executionMode: activated.executionMode,
          grantedScopes: profile.oauthScopes, expiresAt: null, providerScopeIsReadOnly: false,
          readOnlyEnforcement: 'north_start_capability_boundary', activatedAt: activated.validatedAt,
        });
      } catch (err) { throw toFlowErr(err); }
    },
    cancelGrant: async (actor, grantId) => {
      try {
        const res = await host.cancelPendingGrant(actor, grantId);
        return Object.freeze({ cancelled: true as const, grantId: res.grantId, connectorId: res.connectorId as unknown as StrategicOAuthConnectorId });
      } catch (err) { throw toFlowErr(err); }
    },
  };
}
