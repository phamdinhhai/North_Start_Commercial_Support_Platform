import { SourceIntegrationError } from '../../ports/source-observation';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
import type { DeploymentOAuthClientConfig } from '../../ports/workspace-oauth-config';
import { resolveMetaGraphApiVersion } from './ads-protocol-helpers';
import type {
  McpAuthHeaderMode, OfficialMcpConnectorId, OfficialMcpDiscoveredTool, OfficialMcpProfile,
} from './official-mcp-profiles';

export const RESOURCE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
export const APP_INTEGRATIONS_BASE = '/v1/app/#/integrations';

export type UniversalMcpErrorCode =
  | 'UNAUTHORIZED' | 'FORBIDDEN' | 'INPUT_INVALID' | 'UNKNOWN_MCP_CONNECTOR' | 'PROVIDER_EXECUTION_DISABLED'
  | 'BASE_URL_NOT_ALLOWED' | 'TOKEN_VALIDATION_FAILED' | 'TOOL_NOT_ALLOWED' | 'OAUTH_NOT_SUPPORTED'
  | 'OAUTH_APP_NOT_CONFIGURED' | 'OAUTH_DCR_FAILED' | 'OAUTH_CONSENT_DENIED' | 'OAUTH_PROVIDER_ERROR'
  | 'OAUTH_STATE_INVALID' | 'OAUTH_STATE_REPLAYED' | 'OAUTH_STATE_EXPIRED' | 'OAUTH_STATE_MISMATCH'
  | 'OAUTH_TOKEN_EXCHANGE_FAILED' | 'OAUTH_GRANT_NOT_FOUND' | 'OAUTH_GRANT_EXPIRED' | 'OAUTH_GRANT_MISMATCH'
  | 'OAUTH_GRANT_ALREADY_COMMITTED' | 'OAUTH_GRANT_RESOURCE_MISMATCH'
  | 'OAUTH_RESOURCE_NOT_AUTHORIZED'
  | 'REPORTING_NOT_SUPPORTED'
  | 'CONNECTION_NOT_FOUND' | 'CONNECTION_REVOKED' | 'REAUTHORIZATION_REQUIRED'
  | 'PROVIDER_UNAVAILABLE' | 'PROVIDER_RESPONSE_INVALID';

export class UniversalMcpError extends Error {
  constructor(readonly code: UniversalMcpErrorCode, readonly status: number, message?: string) {
    super(message ?? code);
    this.name = 'UniversalMcpError';
  }
}

export interface UniversalMcpSourcePort {
  createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>): Promise<SourceConnection>;
  connection(ctx: AuthContext, id: string): Promise<SourceConnection>;
  revokeConnection(ctx: AuthContext, id: string): Promise<SourceConnection>;
}

export interface StreamableHttpMcpCallerInput {
  readonly url: string;
  readonly token: string;
  readonly authHeaderMode?: McpAuthHeaderMode;
  readonly fixedHeaders?: Readonly<Record<string, string>>;
  readonly method: 'initialize' | 'tools/list' | 'tools/call';
  readonly params: Readonly<Record<string, unknown>>;
  readonly allowedOrigins?: ReadonlySet<string> | null;
  readonly allowSelfHostedHttps?: boolean;
  readonly allowLoopbackHttp?: boolean;
  readonly allowedTools: ReadonlySet<string>;
  readonly allowLayeredMetaTools?: boolean;
  readonly bypassCatalogCache?: boolean;
  readonly timeoutMs?: number;
}

export type StreamableHttpMcpCaller = (input: StreamableHttpMcpCallerInput) => Promise<Record<string, unknown>>;
export type UniversalHttpFetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface DiscoveredMcpResource {
  readonly resourceId: string;
  readonly resourceName: string;
  readonly displayName: string;
  readonly resourceType: 'meta_ad_account' | 'tiktok_advertiser' | 'pancake_page' | 'pancake_pos_shop' | 'google_ads_customer';
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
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

export interface PendingMcpGrantSecret {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly endpointUrl: string;
  readonly authHeaderMode: McpAuthHeaderMode;
  readonly expiresAt: string | null;
  readonly scopes: readonly string[];
}

export interface PendingMcpGrantRecord {
  readonly grantId: string;
  readonly workspaceId: string;
  readonly userId: string;
  readonly connectorId: OfficialMcpConnectorId;
  readonly endpointUrl: string;
  readonly expiresAtMs: number;
  readonly resources: readonly DiscoveredMcpResource[];
  readonly sealedPayload: Buffer;
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Generates a 20-char alphanumeric `client_conversation_id` required by Meta Ads Official Remote MCP. */
export function generateMetaClientConversationId(): string {
  const bytes = randomBytes(20);
  let out = '';
  for (let i = 0; i < 20; i += 1) out += ALNUM[bytes[i] % ALNUM.length];
  return out;
}

/** Injects Meta Ads Official Remote MCP conversation context (`client_conversation_id`, `scheduled_task_run`) on `ads_*` tool calls. */
export function buildMetaAdsMcpToolArgs(
  toolName: string,
  args: Readonly<Record<string, unknown>> = {},
  conversationId?: string,
): Record<string, unknown> {
  if (!toolName.startsWith('ads_')) return { ...args };
  return {
    client_conversation_id: conversationId ?? generateMetaClientConversationId(),
    scheduled_task_run: true,
    ...args,
  };
}

/** Unwraps JSON-encoded string payloads returned by Meta Ads MCP tools (MarCom-OS `parseMaybeJson` pattern). */
export function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== '[' && trimmed[0] !== '{')) return value;
  try { return JSON.parse(trimmed); } catch { return value; }
}

export const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const cleanLabel = (raw: unknown, fb: string) => (typeof raw === 'string' && raw.replace(/[\x00-\x1f\x7f]/gu, '').trim().slice(0, 128)) || fb;
const cleanId = (raw: unknown): string | null => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed && trimmed.length <= 128 && !/[\x00-\x1f\x7f]/u.test(trimmed) ? trimmed : null;
};

export function extractMcpResultPayload(result: Record<string, unknown>): unknown {
  if (result.structuredContent !== undefined) return parseMaybeJson(result.structuredContent);
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (!isRecord(block) || block.type !== 'text' || typeof block.text !== 'string') continue;
      const parsed = parseMaybeJson(block.text);
      if (parsed !== block.text) return parsed;
    }
  }
  return result;
}

function pickRows(rawPayload: unknown, keys: readonly string[], depth = 0): unknown[] {
  if (depth > 4) return [];
  const payload = parseMaybeJson(rawPayload);
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of keys) {
    const candidate = parseMaybeJson(payload[key]);
    if (Array.isArray(candidate)) return candidate;
  }
  for (const wrapperKey of ['data', 'result', 'items']) {
    if (payload[wrapperKey] !== undefined) {
      const nested = pickRows(payload[wrapperKey], keys, depth + 1);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

export function normalizeDiscoveredMcpResources(
  connectorId: OfficialMcpConnectorId,
  result: Record<string, unknown>,
): readonly DiscoveredMcpResource[] {
  const payload = extractMcpResultPayload(result);
  const out = new Map<string, DiscoveredMcpResource>();
  if (connectorId === 'meta-ads-mcp') {
    for (const row of pickRows(payload, ['ad_accounts', 'adAccounts', 'accounts', 'ad_entities', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const rawId = cleanId(row.id ?? row.account_id ?? row.ad_account_id);
      if (!rawId) continue;
      const id = rawId.startsWith('act_') ? rawId : /^\d+$/.test(rawId) ? `act_${rawId}` : rawId;
      const label = cleanLabel(row.ad_account_name ?? row.name, id);
      out.set(id, {
        resourceId: id,
        resourceName: label,
        displayName: label,
        resourceType: 'meta_ad_account',
        metadata: {
          currency: typeof row.currency === 'string' ? row.currency : null,
          ...(typeof row.timezone_name === 'string' || typeof row.timezone === 'string'
            ? { timezoneName: String(row.timezone_name ?? row.timezone) } : {}),
          ...(typeof row.business_name === 'string' && row.business_name.trim()
            ? { businessName: row.business_name.trim().slice(0, 128) } : {}),
          ...(typeof row.is_ads_mcp_enabled === 'boolean' ? { isAdsMcpEnabled: row.is_ads_mcp_enabled } : {}),
          ...(typeof row.is_queryable === 'boolean' ? { isQueryable: row.is_queryable } : {}),
        },
      });
    }
  } else if (connectorId === 'tiktok-ads-mcp') {
    for (const row of pickRows(payload, ['advertisers', 'list', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const id = cleanId(row.advertiser_id ?? row.id);
      const label = cleanLabel(row.advertiser_name ?? row.name, id ?? '');
      if (id) out.set(id, { resourceId: id, resourceName: label, displayName: label, resourceType: 'tiktok_advertiser', metadata: {} });
    }
  } else if (connectorId === 'pancake-remote-mcp') {
    for (const row of pickRows(payload, ['pages', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const id = cleanId(row.page_id ?? row.id);
      const label = cleanLabel(row.name, id ?? '');
      if (id) out.set(id, { resourceId: id, resourceName: label, displayName: label, resourceType: 'pancake_page', metadata: { platform: 'pancake' } });
    }
  } else if (connectorId === 'pancake-pos-mcp') {
    for (const row of pickRows(payload, ['shops', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const id = cleanId(row.shop_id ?? row.id);
      const label = cleanLabel(row.name ?? row.shop_name, id ?? '');
      if (id) out.set(id, { resourceId: id, resourceName: label, displayName: label, resourceType: 'pancake_pos_shop', metadata: { platform: 'pancake-pos' } });
    }
  } else {
    for (const row of pickRows(payload, ['resourceNames', 'resource_names', 'customers', 'data']).slice(0, 100)) {
      const raw = typeof row === 'string' ? row : isRecord(row) ? cleanId(row.resourceName ?? row.customer_id ?? row.id) : null;
      const digits = raw ? raw.replace(/^customers\//, '').replace(/-/g, '').trim() : '';
      if (!/^\d{10}$/.test(digits)) continue;
      const formatted = `Google Ads ${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
      const label = isRecord(row) ? cleanLabel(row.descriptiveName ?? row.name, formatted) : formatted;
      out.set(digits, { resourceId: digits, resourceName: label, displayName: label, resourceType: 'google_ads_customer', metadata: { resourceName: `customers/${digits}` } });
    }
  }
  return Object.freeze([...out.values()]);
}

export function resolveMcpOAuthEndpoints(
  profile: OfficialMcpProfile, executionMode: Exclude<ProviderExecutionMode, 'disabled'>, endpointUrl: string, env: NodeJS.ProcessEnv,
): { readonly authorizeUrl: string; readonly tokenUrl: string; readonly dcrRegisterUrl: string | null } {
  const parsed = new URL(endpointUrl);
  const basePath = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  if (executionMode === 'synthetic') {
    return { authorizeUrl: `${basePath}/oauth/authorize/`, tokenUrl: `${basePath}/oauth/token/`, dcrRegisterUrl: profile.supportsDcr ? `${basePath}/oauth/register/` : null };
  }
  if (profile.connectorId === 'meta-ads-mcp') {
    const v = resolveMetaGraphApiVersion(env);
    return { authorizeUrl: `https://www.facebook.com/${v}/dialog/oauth`, tokenUrl: `https://graph.facebook.com/${v}/oauth/access_token`, dcrRegisterUrl: null };
  }
  if (profile.connectorId === 'pancake-remote-mcp') {
    return {
      authorizeUrl: `${parsed.origin}/authorize`,
      tokenUrl: `${parsed.origin}/token`,
      dcrRegisterUrl: `${parsed.origin}/register`,
    };
  }
  return {
    authorizeUrl: 'https://business-api.tiktok.com/portal/mcp-tt4b-authorize',
    tokenUrl: `${basePath}/oauth/token`,
    dcrRegisterUrl: `${basePath}/oauth/register`,
  };
}

export function pickPinnedOAuthUrl(candidate: unknown, fallbackUrl: string, mode: Exclude<ProviderExecutionMode, 'disabled'>, allowedOrigin: string): string {
  if (typeof candidate !== 'string' || !candidate.trim()) return fallbackUrl;
  try {
    const p = new URL(candidate.trim());
    if (p.username || p.password || p.hash) return fallbackUrl;
    if (mode === 'synthetic') return p.protocol === 'http:' && (p.hostname === '127.0.0.1' || p.hostname === 'localhost') ? p.toString() : fallbackUrl;
    return p.protocol === 'https:' && p.origin === allowedOrigin ? p.toString() : fallbackUrl;
  } catch { return fallbackUrl; }
}

export async function registerDynamicMcpClient(input: {
  readonly fetcher: UniversalHttpFetcher; readonly dcrUrl: string; readonly redirectUri: string;
  readonly profile: OfficialMcpProfile; readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly fallback: { readonly authorizeUrl: string; readonly tokenUrl: string }; readonly timeoutMs: number;
}): Promise<{ readonly clientId: string; readonly clientSecret: string; readonly authorizeUrl: string; readonly tokenUrl: string }> {
  const res = await input.fetcher(input.dcrUrl, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(input.timeoutMs),
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'North Start Commercial Support Platform', redirect_uris: [input.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'none', scope: input.profile.oauthScopes.join(input.profile.oauthScopeDelimiter),
    }),
  }).catch(() => { throw new UniversalMcpError('OAUTH_DCR_FAILED', 502, 'Dynamic client registration request failed'); });
  if (!res.ok) throw new UniversalMcpError('OAUTH_DCR_FAILED', 502, `DCR endpoint returned HTTP ${res.status}`);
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
  readonly fetcher: UniversalHttpFetcher; readonly tokenUrl: string; readonly config: DeploymentOAuthClientConfig;
  readonly code: string; readonly codeVerifier: string; readonly resourceUrl: string; readonly timeoutMs: number; readonly nowMs: number;
}): Promise<{ readonly accessToken: string; readonly refreshToken: string | null; readonly expiresAt: string | null }> {
  const params = new URLSearchParams({
    grant_type: 'authorization_code', client_id: input.config.clientId, redirect_uri: input.config.redirectUri,
    code: input.code, code_verifier: input.codeVerifier, resource: input.resourceUrl,
    ...(input.config.clientSecret ? { client_secret: input.config.clientSecret } : {}),
  });
  const res = await input.fetcher(input.tokenUrl, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(input.timeoutMs),
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: params.toString(),
  }).catch(() => { throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, 'OAuth token exchange failed'); });
  if (!res.ok) throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, `OAuth token endpoint returned HTTP ${res.status}`);
  const raw = await res.json().catch(() => null);
  if (!isRecord(raw) || (input.config.clientSecret && JSON.stringify(raw).includes(input.config.clientSecret))) {
    throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, 'Invalid OAuth token payload');
  }
  const record = isRecord(raw.data) && typeof raw.data.access_token === 'string' ? raw.data : raw;
  const accessToken = typeof record.access_token === 'string' ? record.access_token.trim() : '';
  if (!accessToken) throw new UniversalMcpError('OAUTH_TOKEN_EXCHANGE_FAILED', 502, 'OAuth token payload omitted access_token');
  const refreshToken = typeof record.refresh_token === 'string' && record.refresh_token.trim() ? record.refresh_token.trim() : null;
  const expSec = typeof record.expires_in === 'string' ? Number(record.expires_in) : record.expires_in;
  const expiresAt = typeof expSec === 'number' && Number.isFinite(expSec) && expSec > 0 ? new Date(input.nowMs + expSec * 1000).toISOString() : null;
  return { accessToken, refreshToken, expiresAt };
}

export async function defaultStreamableMcpCall(
  fetcher: UniversalHttpFetcher, input: StreamableHttpMcpCallerInput, defaultTimeoutMs: number,
): Promise<Record<string, unknown>> {
  const authHeaders: Record<string, string> =
    !input.authHeaderMode || input.authHeaderMode === 'authorization-bearer'
      ? { authorization: `Bearer ${input.token}` }
      : { [input.authHeaderMode]: input.token };
  const rpc = async (id: number, method: string, params: Record<string, unknown>, sessionId?: string) => {
    const res = await fetcher(input.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(input.timeoutMs ?? defaultTimeoutMs),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...input.fixedHeaders, ...authHeaders, ...(sessionId ? { 'mcp-session-id': sessionId } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (res.status === 401 || res.status === 403) throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 401);
    if (!res.ok) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502);
    const text = await res.text();
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    const rawLine = ct.includes('text/event-stream')
      ? text.split(/\r?\n/u).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).reverse().find(Boolean)
      : text;
    const parsed: unknown = rawLine ? JSON.parse(rawLine) : null;
    if (!isRecord(parsed) || !isRecord(parsed.result)) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502);
    return { result: parsed.result, sessionId: res.headers.get('mcp-session-id') ?? sessionId };
  };
  const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'north-start-universal-mcp', version: '1.0.0' } });
  if (input.method === 'initialize') return init.result;
  if (input.method === 'tools/call') {
    const name = typeof input.params.name === 'string' ? input.params.name : '';
    if (!input.allowedTools.has(name)) throw new UniversalMcpError('TOOL_NOT_ALLOWED', 403, 'Tool outside allowlist');
  }
  return (await rpc(2, input.method, { ...input.params }, init.sessionId)).result;
}

/** Bounded AES-256-GCM sealed store for pending MCP OAuth grants awaiting resource selection. */
export class PendingMcpGrantStore {
  private readonly key = randomBytes(32);
  private readonly grants = new Map<string, PendingMcpGrantRecord>();
  constructor(private readonly now: () => number, private readonly ttlMs = 15 * 60 * 1000, private readonly maxGrants = 250) {}

  create(input: {
    readonly workspaceId: string; readonly userId: string; readonly connectorId: OfficialMcpConnectorId;
    readonly endpointUrl: string; readonly resources: readonly DiscoveredMcpResource[]; readonly secret: PendingMcpGrantSecret;
  }): PendingMcpGrantRecord {
    const nowMs = this.now();
    for (const [id, g] of this.grants) if (nowMs >= g.expiresAtMs) this.grants.delete(id);
    if (this.grants.size >= this.maxGrants) {
      const oldest = this.grants.keys().next().value;
      if (oldest) this.grants.delete(oldest);
    }
    const grantId = randomBytes(24).toString('base64url');
    const aad = this.aad(grantId, input.workspaceId, input.userId, input.connectorId);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(input.secret), 'utf8')), cipher.final()]);
    const record: PendingMcpGrantRecord = {
      grantId, workspaceId: input.workspaceId, userId: input.userId, connectorId: input.connectorId,
      endpointUrl: input.endpointUrl, expiresAtMs: nowMs + this.ttlMs,
      resources: Object.freeze([...input.resources]), sealedPayload: Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]),
    };
    this.grants.set(grantId, record);
    return record;
  }

  lookup(grantId: string, actor: AuthContext): { ok: true; grant: PendingMcpGrantRecord } | { ok: false; reason: 'not_found' | 'expired' | 'mismatch' } {
    const grant = this.grants.get(grantId);
    if (!grant) return { ok: false, reason: 'not_found' };
    if (this.now() >= grant.expiresAtMs) { this.grants.delete(grantId); return { ok: false, reason: 'expired' }; }
    if (grant.workspaceId !== actor.workspaceId || grant.userId !== actor.userId) return { ok: false, reason: 'mismatch' };
    return { ok: true, grant };
  }

  open(grant: PendingMcpGrantRecord): PendingMcpGrantSecret {
    const decipher = createDecipheriv('aes-256-gcm', this.key, grant.sealedPayload.subarray(0, 12));
    decipher.setAAD(this.aad(grant.grantId, grant.workspaceId, grant.userId, grant.connectorId));
    decipher.setAuthTag(grant.sealedPayload.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(grant.sealedPayload.subarray(28)), decipher.final()]).toString('utf8')) as PendingMcpGrantSecret;
  }

  has(grantId: string): boolean { return this.grants.has(grantId); }
  consume(grantId: string): void { this.grants.delete(grantId); }
  updateResources(grantId: string, resources: readonly DiscoveredMcpResource[]): void {
    const existing = this.grants.get(grantId);
    if (!existing) return;
    this.grants.set(grantId, {
      ...existing,
      resources: Object.freeze([...resources]),
    });
  }
  private aad(grantId: string, workspaceId: string, userId: string, connectorId: string): Buffer {
    return Buffer.from(JSON.stringify(['mcp-pending-grant/v1', grantId, workspaceId, userId, connectorId]), 'utf8');
  }
}

export function mapUniversalMcpSourceError(error: SourceIntegrationError): UniversalMcpError {
  switch (error.code) {
    case 'CONNECTION_NOT_FOUND': return new UniversalMcpError('CONNECTION_NOT_FOUND', 404);
    case 'CONNECTION_REVOKED': return new UniversalMcpError('CONNECTION_REVOKED', 409);
    case 'FORBIDDEN': return new UniversalMcpError('FORBIDDEN', 403);
    case 'INPUT_INVALID': return new UniversalMcpError('INPUT_INVALID', 400);
    case 'SOURCE_SCOPE_MISMATCH':
    case 'SOURCE_INTEGRATION_DISABLED': return new UniversalMcpError('PROVIDER_EXECUTION_DISABLED', 403);
    default: return new UniversalMcpError('PROVIDER_UNAVAILABLE', 503);
  }
}
