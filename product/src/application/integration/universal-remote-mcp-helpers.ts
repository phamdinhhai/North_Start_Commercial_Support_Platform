import { SourceIntegrationError } from '../../ports/source-observation';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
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
  readonly parentOrgName?: string | null;
  readonly currency?: string | null;
  readonly timezone?: string | null;
  readonly status?: string | null;
  readonly isQueryable?: boolean;
  readonly unavailableReason?: string | null;
  readonly capabilities?: readonly string[];
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
}

export interface UniversalMcpProfileSummary {
  readonly connectorId: OfficialMcpConnectorId;
  readonly providerId: OfficialMcpProfile['providerId'];
  readonly displayName: string;
  readonly configured: boolean;
  readonly oauthConfigured: boolean;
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
  readonly layeredDispatchTool?: 'call_tool' | 'execute_tool' | null;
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
      const businessObj = isRecord(row.business) ? row.business : null;
      const parentOrgName = typeof businessObj?.name === 'string' && businessObj.name.trim()
        ? businessObj.name.trim().slice(0, 128)
        : (typeof row.business_name === 'string' && row.business_name.trim() ? row.business_name.trim().slice(0, 128) : null);
      const currency = typeof row.currency === 'string' ? row.currency.trim() : null;
      const timezone = typeof row.timezone_name === 'string' ? row.timezone_name.trim()
        : (typeof row.timezone === 'string' ? row.timezone.trim() : null);
      const status = typeof row.status === 'string' ? row.status.trim()
        : (typeof row.account_status === 'number' ? String(row.account_status) : null);
      const isQueryable = row.is_queryable !== false;
      out.set(id, {
        resourceId: id, resourceName: label, displayName: label, resourceType: 'meta_ad_account',
        parentOrgName, currency, timezone, status, isQueryable,
        capabilities: ['account_metadata', 'campaigns', 'daily_insights'],
        metadata: {
          currency,
          ...(timezone ? { timezoneName: timezone, timezone } : {}),
          ...(parentOrgName ? { businessName: parentOrgName, parentOrgName } : {}),
          ...(status ? { status } : {}),
          ...(typeof row.is_ads_mcp_enabled === 'boolean' ? { isAdsMcpEnabled: row.is_ads_mcp_enabled } : {}),
          isQueryable,
        },
      });
    }
  } else if (connectorId === 'tiktok-ads-mcp') {
    for (const row of pickRows(payload, ['advertisers', 'list', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const id = cleanId(row.advertiser_id ?? row.id);
      if (!id) continue;
      const label = cleanLabel(row.advertiser_name ?? row.name, id);
      const currency = typeof row.currency === 'string' ? row.currency.trim() : null;
      const timezone = typeof row.timezone === 'string' ? row.timezone.trim()
        : (typeof row.timezone_name === 'string' ? row.timezone_name.trim() : null);
      const status = typeof row.status === 'string' ? row.status.trim() : null;
      const isQueryable = row.is_queryable !== false;
      out.set(id, {
        resourceId: id, resourceName: label, displayName: label, resourceType: 'tiktok_advertiser',
        currency, timezone, status, isQueryable,
        capabilities: ['advertiser_metadata', 'campaigns', 'daily_insights'],
        metadata: {
          ...(currency ? { currency } : {}),
          ...(timezone ? { timezoneName: timezone, timezone } : {}),
          ...(status ? { status } : {}),
          isQueryable,
        },
      });
    }
  } else if (connectorId === 'pancake-remote-mcp') {
    for (const row of pickRows(payload, ['pages', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const id = cleanId(row.page_id ?? row.id);
      const label = cleanLabel(row.name, id ?? '');
      if (id) {
        out.set(id, {
          resourceId: id, resourceName: label, displayName: label, resourceType: 'pancake_page',
          isQueryable: row.is_activated !== false,
          capabilities: ['pages', 'conversations', 'messages', 'customers', 'tags'],
          metadata: { platform: 'pancake', isQueryable: row.is_activated !== false },
        });
      }
    }
  } else if (connectorId === 'pancake-pos-mcp') {
    for (const row of pickRows(payload, ['shops', 'data']).slice(0, 100)) {
      if (!isRecord(row)) continue;
      const id = cleanId(row.shop_id ?? row.id);
      const label = cleanLabel(row.name ?? row.shop_name, id ?? '');
      if (id) out.set(id, { resourceId: id, resourceName: label, displayName: label, resourceType: 'pancake_pos_shop', isQueryable: true, capabilities: ['shops', 'orders', 'customers'], metadata: { platform: 'pancake-pos' } });
    }
  } else {
    for (const row of pickRows(payload, ['resourceNames', 'resource_names', 'customers', 'data']).slice(0, 100)) {
      const raw = typeof row === 'string' ? row : isRecord(row) ? cleanId(row.resourceName ?? row.customer_id ?? row.id) : null;
      const digits = raw ? raw.replace(/^customers\//, '').replace(/-/g, '').trim() : '';
      if (!/^\d{10}$/.test(digits)) continue;
      const formatted = `Google Ads ${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
      const rec = isRecord(row) ? row : null;
      const label = rec ? cleanLabel(rec.descriptiveName ?? rec.descriptive_name ?? rec.name, formatted) : formatted;
      const isManager = rec?.manager === true;
      const parentOrgName = rec && typeof rec.parentOrgName === 'string' ? rec.parentOrgName.trim()
        : (rec && typeof rec.managerName === 'string' ? rec.managerName.trim() : null);
      const unavailableReason = isManager ? 'Google Ads MCC manager account cannot be queried directly; select a client account.' : null;
      out.set(digits, {
        resourceId: digits, resourceName: label, displayName: label, resourceType: 'google_ads_customer',
        parentOrgName, isQueryable: !isManager, unavailableReason,
        capabilities: ['customer_hierarchy', 'campaigns', 'daily_insights'],
        metadata: {
          resourceName: `customers/${digits}`,
          ...(isManager ? { manager: true, isQueryable: false, unavailableReason } : { isQueryable: true }),
          ...(parentOrgName ? { parentOrgName } : {}),
        },
      });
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
