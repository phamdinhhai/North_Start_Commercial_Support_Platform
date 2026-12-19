import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import { isEligibleMetaAccount } from './meta-ads-mcp-report';
import { META_AD_ACCOUNT_CAPABILITIES, type MetaGraphNormalizedAccount } from './meta-graph-hybrid';
import { MetaSystemUserConnectorError, type MetaSystemUserConnectorService } from './meta-system-user-connector.service';
import type { DiscoveredOAuthResource } from './oauth-grant-lifecycle';
import { OFFICIAL_MCP_PROFILES, type McpAuthHeaderMode, type OfficialMcpConnectorId } from './official-mcp-profiles';
import { PancakePosConnectorError, resolveAllowedPancakePosBaseUrl, type PancakePosConnectorService } from './pancake-pos-connector.service';
import { PancakeTokenConnectorError, type DiscoveredPancakePage, type PancakeTokenConnectorService } from './pancake-token-connector.service';
import { PANCAKE_PAGE_CAPABILITIES } from './pancake-token-normalize';
import { resolveScopedConnectorExecutionMode } from './provider-scoped-activation';
import { isRecord, UniversalMcpError, type DiscoveredMcpResource, type UniversalHttpFetcher } from './universal-remote-mcp-helpers';
import type { UniversalRemoteMcpService } from './universal-remote-mcp.service';

export const ACCOUNT_CAPABLE_DIRECT_TOKEN_CONNECTORS = [
  'meta-ads-mcp', 'meta-system-user-token', 'pancake-page-token-api', 'pancake-remote-mcp',
  'pancake-pos-api', 'pancake-pos-mcp', 'tiktok-ads-mcp', 'google-ads-mcp',
] as const;

export type AccountCapableDirectTokenConnectorId = (typeof ACCOUNT_CAPABLE_DIRECT_TOKEN_CONNECTORS)[number];

export interface DirectTokenConnectorMeta {
  readonly connectorId: AccountCapableDirectTokenConnectorId;
  readonly providerFamily: string;
  readonly authStrategy: string;
  readonly displayName: string;
  readonly isMcp: boolean;
}

export interface AccountFirstDiscoveredResource {
  readonly resourceId: string;
  readonly resourceType: string;
  readonly displayName: string;
  readonly parentOrgName: string | null;
  readonly currency: string | null;
  readonly timezone: string | null;
  readonly status: string | null;
  readonly isQueryable: boolean;
  readonly unavailableReason: string | null;
  readonly capabilities: readonly string[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly alreadyBound?: boolean;
  readonly connectionId?: string | null;
}

export interface AuthenticateDirectTokenInput {
  readonly connectorId: string;
  readonly token: string;
  readonly baseUrl?: string;
  readonly endpointUrl?: string;
  readonly authHeaderMode?: McpAuthHeaderMode;
}

export interface DirectTokenDiscoveryOutput {
  readonly meta: DirectTokenConnectorMeta;
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly endpointUrl: string | null;
  readonly baseUrl: string | null;
  readonly authHeaderMode: McpAuthHeaderMode | null;
  readonly principalLabel: string;
  readonly resources: readonly AccountFirstDiscoveredResource[];
  readonly completeness: 'UNKNOWN' | 'PARTIAL' | 'COMPLETE';
}

export interface AccountFirstDirectTokenDeps {
  readonly universalMcp: UniversalRemoteMcpService;
  readonly metaSystemUser?: Pick<MetaSystemUserConnectorService, 'discoverAdAccounts' | 'validateAndConnect'> | null;
  readonly pancakeToken?: Pick<PancakeTokenConnectorService, 'discoverPages' | 'connectAccountPages'> | null;
  readonly pancakePos?: Pick<PancakePosConnectorService, 'validateAndConnect'> | null;
  readonly fetcher?: UniversalHttpFetcher;
  readonly resolveRuntime?: () => Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'>;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => number;
}

const DIRECT_TOKEN_CONNECTOR_META: Readonly<Record<AccountCapableDirectTokenConnectorId, DirectTokenConnectorMeta>> = Object.freeze({
  'meta-ads-mcp': { connectorId: 'meta-ads-mcp', providerFamily: 'meta', authStrategy: 'mcp-token', displayName: 'Meta Ads', isMcp: true },
  'meta-system-user-token': { connectorId: 'meta-system-user-token', providerFamily: 'meta', authStrategy: 'system-user-token', displayName: 'Meta Business System User', isMcp: false },
  'pancake-page-token-api': { connectorId: 'pancake-page-token-api', providerFamily: 'pancake', authStrategy: 'page-access-token', displayName: 'Pancake Chat', isMcp: false },
  'pancake-remote-mcp': { connectorId: 'pancake-remote-mcp', providerFamily: 'pancake', authStrategy: 'mcp-token', displayName: 'Pancake Chat', isMcp: true },
  'pancake-pos-api': { connectorId: 'pancake-pos-api', providerFamily: 'pancake', authStrategy: 'api-key', displayName: 'Pancake POS', isMcp: false },
  'pancake-pos-mcp': { connectorId: 'pancake-pos-mcp', providerFamily: 'pancake', authStrategy: 'mcp-token', displayName: 'Pancake POS', isMcp: true },
  'tiktok-ads-mcp': { connectorId: 'tiktok-ads-mcp', providerFamily: 'tiktok', authStrategy: 'mcp-token', displayName: 'TikTok Ads', isMcp: true },
  'google-ads-mcp': { connectorId: 'google-ads-mcp', providerFamily: 'google-ads', authStrategy: 'mcp-token', displayName: 'Google Ads', isMcp: true },
});

export function resolveDirectTokenConnectorMeta(connectorId: string): DirectTokenConnectorMeta {
  const trimmed = typeof connectorId === 'string' ? connectorId.trim() : '';
  if (!Object.prototype.hasOwnProperty.call(DIRECT_TOKEN_CONNECTOR_META, trimmed)) {
    throw new UniversalMcpError('INPUT_INVALID', 400, `Connector '${trimmed || 'unknown'}' does not support account-first direct-token authentication`);
  }
  return DIRECT_TOKEN_CONNECTOR_META[trimmed as AccountCapableDirectTokenConnectorId];
}

export function validateDirectTokenInput(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length < 8 || raw.trim().length > 4096 || /[\s\x00-\x1f\x7f]/.test(raw.trim())) {
    throw new UniversalMcpError('INPUT_INVALID', 400, 'token must be a valid non-empty credential without whitespace');
  }
  return raw.trim();
}

function parseCapabilities(raw: unknown, fallback: readonly string[]): readonly string[] {
  if (Array.isArray(raw)) {
    const clean = raw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    return clean.length > 0 ? Object.freeze(clean) : fallback;
  }
  if (typeof raw === 'string' && raw.trim()) return Object.freeze(raw.split(',').map((s) => s.trim()).filter(Boolean));
  return fallback;
}

export function normalizeMcpResourcesForAccountFirst(resources: readonly DiscoveredMcpResource[]): readonly AccountFirstDiscoveredResource[] {
  return Object.freeze(resources.map((r) => {
    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    const parentOrgName = r.parentOrgName ?? (typeof meta.parentOrgName === 'string' ? meta.parentOrgName : typeof meta.businessName === 'string' ? meta.businessName : null);
    const currency = r.currency ?? (typeof meta.currency === 'string' ? meta.currency : typeof meta.currencyCode === 'string' ? meta.currencyCode : null);
    const timezone = r.timezone ?? (typeof meta.timezone === 'string' ? meta.timezone : typeof meta.timezoneName === 'string' ? meta.timezoneName : typeof meta.timeZone === 'string' ? meta.timeZone : null);
    const status = r.status ?? (typeof meta.status === 'string' ? meta.status : null);
    const isQueryable = r.isQueryable !== false && meta.isQueryable !== false;
    const unavailableReason = r.unavailableReason ?? (typeof meta.unavailableReason === 'string' ? meta.unavailableReason : null);
    const defaultCaps = r.resourceType === 'meta_ad_account' ? META_AD_ACCOUNT_CAPABILITIES : r.resourceType === 'pancake_page' ? PANCAKE_PAGE_CAPABILITIES : ['read', 'sync'];
    const capabilities = r.capabilities?.length ? r.capabilities : parseCapabilities(meta.capabilities, defaultCaps);
    return Object.freeze({
      resourceId: r.resourceId, resourceType: r.resourceType, displayName: r.displayName || r.resourceName || r.resourceId,
      parentOrgName, currency, timezone, status, isQueryable, unavailableReason, capabilities, metadata: Object.freeze({ ...meta }),
    });
  }));
}

export const normalizeMetaGraphAccountsForAccountFirst = (accounts: readonly MetaGraphNormalizedAccount[]) =>
  normalizeMcpResourcesForAccountFirst(accounts);

export function normalizePancakePagesForAccountFirst(pages: readonly DiscoveredPancakePage[]): readonly AccountFirstDiscoveredResource[] {
  return Object.freeze(pages.map((p) => Object.freeze({
    resourceId: p.pageId, resourceType: 'pancake_page', displayName: p.name || p.pageId,
    parentOrgName: p.platform ? `Pancake (${p.platform})` : null, currency: null, timezone: null,
    status: p.isActivated ? 'ACTIVE' : 'INACTIVATED', isQueryable: p.isQueryable !== false,
    unavailableReason: p.unavailableReason ?? null, capabilities: p.capabilities?.length ? p.capabilities : PANCAKE_PAGE_CAPABILITIES,
    metadata: Object.freeze({
      platform: p.platform, connected: p.connected, isActivated: p.isActivated, shopId: p.shopId,
      ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
      isQueryable: p.isQueryable !== false, ...(p.unavailableReason ? { unavailableReason: p.unavailableReason } : {}),
    }),
  })));
}

export function normalizeNativeOAuthResourcesForAccountFirst(resources: readonly DiscoveredOAuthResource[]): readonly AccountFirstDiscoveredResource[] {
  return Object.freeze(resources.map((r) => {
    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    const isManager = meta.manager === true;
    const isQueryable = !isManager && meta.isQueryable !== false;
    const unavailableReason = typeof meta.unavailableReason === 'string'
      ? meta.unavailableReason
      : (isManager ? 'Google Ads MCC manager account cannot be queried directly; select a child client account.' : null);
    return Object.freeze({
      resourceId: r.resourceId, resourceType: r.resourceType, displayName: r.displayName || r.resourceId,
      parentOrgName: typeof meta.parentOrgName === 'string' ? meta.parentOrgName : (typeof meta.businessName === 'string' ? meta.businessName : null),
      currency: typeof meta.currency === 'string' ? meta.currency : (typeof meta.currencyCode === 'string' ? meta.currencyCode : null),
      timezone: typeof meta.timezone === 'string' ? meta.timezone : (typeof meta.timeZone === 'string' ? meta.timeZone : null),
      status: typeof meta.status === 'string' ? meta.status : null, isQueryable, unavailableReason,
      capabilities: parseCapabilities(meta.capabilities, ['read', 'sync']), metadata: Object.freeze({ ...meta }),
    });
  }));
}

export function mapDirectTokenConnectorError(err: unknown): UniversalMcpError {
  if (err instanceof UniversalMcpError) return err;
  if (err instanceof MetaSystemUserConnectorError || err instanceof PancakeTokenConnectorError || err instanceof PancakePosConnectorError) {
    const status = err.code === 'TOKEN_VALIDATION_FAILED' ? 422 : err.status;
    const mappedCode = (err.code === 'TOKEN_VALIDATION_FAILED' || err.code === 'INPUT_INVALID' || err.code === 'BASE_URL_NOT_ALLOWED'
      || err.code === 'PROVIDER_EXECUTION_DISABLED' || err.code === 'FORBIDDEN' || err.code === 'UNAUTHORIZED'
      || err.code === 'PROVIDER_RESPONSE_INVALID') ? err.code : 'PROVIDER_UNAVAILABLE';
    return new UniversalMcpError(mappedCode, status, err.message);
  }
  return new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, err instanceof Error ? err.message : 'Provider authentication failed');
}

function resolveExecutionMode(deps: AccountFirstDirectTokenDeps, actor: AuthContext, connectorId: string): Exclude<ProviderExecutionMode, 'disabled'> {
  const env = deps.env ?? process.env;
  const runtime = (deps.resolveRuntime ?? (() => resolveRuntimeClassification(env)))();
  const resolved = resolveScopedConnectorExecutionMode(runtime, {
    workspaceId: actor.workspaceId, connectorId, operations: ['discover'], env, now: new Date((deps.now ?? (() => Date.now()))()),
  });
  if (!resolved) throw new UniversalMcpError('PROVIDER_EXECUTION_DISABLED', 403, 'Provider execution is disabled');
  return resolved;
}

async function discoverPancakePosShops(baseUrl: string, apiKey: string, fetcher: UniversalHttpFetcher): Promise<readonly AccountFirstDiscoveredResource[]> {
  const url = new URL('/api/v1/shops', baseUrl);
  url.searchParams.set('api_key', apiKey);
  let res: Response;
  try {
    res = await fetcher(url.toString(), { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  } catch { throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Unable to reach Pancake POS endpoint'); }
  if (res.status === 401 || res.status === 403) throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, 'Pancake POS rejected the provided API key');
  if (!res.ok) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, `Pancake POS returned HTTP ${res.status}`);
  const payload = await res.json().catch(() => null);
  if (!isRecord(payload)) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Invalid JSON from Pancake POS');
  if (JSON.stringify(payload).includes(apiKey)) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'Provider response failed secret-echo check');
  if (payload.success === false || payload.error_code === 105) throw new UniversalMcpError('TOKEN_VALIDATION_FAILED', 422, 'Pancake POS rejected the provided API key');
  const rawShops = Array.isArray(payload.shops) ? payload.shops : Array.isArray(payload.data) ? payload.data : [];
  const out: AccountFirstDiscoveredResource[] = [];
  for (const row of rawShops.slice(0, 100)) {
    if (!isRecord(row)) continue;
    const id = row.id !== undefined ? String(row.id).trim() : (typeof row.shop_id === 'string' ? row.shop_id.trim() : '');
    if (!id) continue;
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 128) : `Shop ${id}`;
    out.push(Object.freeze({
      resourceId: id, resourceType: 'pancake_pos_shop', displayName: name, parentOrgName: null,
      currency: typeof row.currency === 'string' ? row.currency : null, timezone: null, status: 'ACTIVE',
      isQueryable: true, unavailableReason: null, capabilities: Object.freeze(['shops', 'orders', 'customers']),
      metadata: Object.freeze({ platform: 'pancake-pos' }),
    }));
  }
  return Object.freeze(out);
}

export async function discoverDirectTokenResources(
  deps: AccountFirstDirectTokenDeps, actor: AuthContext, input: AuthenticateDirectTokenInput,
): Promise<DirectTokenDiscoveryOutput> {
  const meta = resolveDirectTokenConnectorMeta(input.connectorId);
  const token = validateDirectTokenInput(input.token);
  const executionMode = resolveExecutionMode(deps, actor, meta.connectorId);

  try {
    if (meta.isMcp) {
      const discovered = await deps.universalMcp.discover(actor, meta.connectorId, {
        endpointUrl: input.endpointUrl ?? input.baseUrl, authHeaderMode: input.authHeaderMode, token,
      });
      const resources = normalizeMcpResourcesForAccountFirst(discovered.resources);
      return Object.freeze({
        meta, executionMode, endpointUrl: discovered.endpointUrl, baseUrl: input.baseUrl ?? null,
        authHeaderMode: discovered.authHeaderMode, principalLabel: `${meta.displayName} (${resources.length} nguồn)`,
        resources, completeness: 'UNKNOWN',
      });
    }
    if (meta.connectorId === 'meta-system-user-token') {
      if (!deps.metaSystemUser) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Meta System User service not wired');
      const { accounts } = await deps.metaSystemUser.discoverAdAccounts(actor, { systemUserToken: token, baseUrl: input.baseUrl });
      const resources = normalizeMetaGraphAccountsForAccountFirst(accounts);
      const firstOrg = resources.find((r) => r.parentOrgName)?.parentOrgName;
      return Object.freeze({
        meta, executionMode, endpointUrl: input.baseUrl ?? 'https://graph.facebook.com', baseUrl: input.baseUrl ?? null,
        authHeaderMode: null, principalLabel: firstOrg ? `${firstOrg} · Meta System User` : `${meta.displayName} (${resources.length} nguồn)`,
        resources, completeness: 'UNKNOWN',
      });
    }
    if (meta.connectorId === 'pancake-page-token-api') {
      if (!deps.pancakeToken) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Pancake Token service not wired');
      const { pages } = await deps.pancakeToken.discoverPages(actor, { accessToken: token, baseUrl: input.baseUrl });
      const resources = normalizePancakePagesForAccountFirst(pages);
      return Object.freeze({
        meta, executionMode, endpointUrl: input.baseUrl ?? 'https://pages.fm', baseUrl: input.baseUrl ?? null,
        authHeaderMode: null, principalLabel: `${meta.displayName} (${resources.length} trang)`, resources, completeness: 'UNKNOWN',
      });
    }
    const baseUrl = resolveAllowedPancakePosBaseUrl(executionMode, input.baseUrl);
    const resources = await discoverPancakePosShops(baseUrl, token, deps.fetcher ?? ((u, i) => fetch(u, i)));
    return Object.freeze({
      meta, executionMode, endpointUrl: baseUrl, baseUrl, authHeaderMode: null,
      principalLabel: `${meta.displayName} (${resources.length} shop)`, resources, completeness: 'UNKNOWN',
    });
  } catch (err) { throw mapDirectTokenConnectorError(err); }
}

export async function bindDirectTokenResource(
  deps: AccountFirstDirectTokenDeps, actor: AuthContext,
  params: {
    readonly connectorId: AccountCapableDirectTokenConnectorId; readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
    readonly parentAccountId: string; readonly accessToken: string; readonly endpointUrl: string | null;
    readonly baseUrl: string | null; readonly authHeaderMode: McpAuthHeaderMode | null;
    readonly resource: AccountFirstDiscoveredResource; readonly resourceName?: string; readonly loginCustomerId?: string;
  },
): Promise<{ readonly connectionId: string; readonly credentialVersion: number; readonly displayName: string; readonly resourceId: string }> {
  const { connectorId, executionMode, parentAccountId, accessToken, endpointUrl, baseUrl, authHeaderMode, resource } = params;
  const displayName = params.resourceName ?? resource.displayName;
  if (resource.isQueryable === false) {
    throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, resource.unavailableReason ?? 'Selected resource is not queryable');
  }
  const meta = resolveDirectTokenConnectorMeta(connectorId);
  if (meta.isMcp) {
    const profile = OFFICIAL_MCP_PROFILES[connectorId as OfficialMcpConnectorId];
    if (connectorId === 'meta-ads-mcp') {
      const asMcp: DiscoveredMcpResource = {
        resourceId: resource.resourceId, resourceName: resource.displayName, displayName: resource.displayName,
        resourceType: 'meta_ad_account', isQueryable: resource.isQueryable,
        metadata: resource.metadata as Readonly<Record<string, string | number | boolean | null>>,
      };
      if (!isEligibleMetaAccount(asMcp, resource.resourceId)) {
        throw new UniversalMcpError('OAUTH_RESOURCE_NOT_AUTHORIZED', 403, 'Selected Meta ad account is not eligible');
      }
    }
    const connected = await deps.universalMcp.connectFromGrantPayload(actor, profile, executionMode, {
      endpointUrl: endpointUrl ?? profile.canonicalEndpoints[0] ?? '', authHeaderMode: authHeaderMode ?? profile.defaultAuthHeaderMode,
      token: accessToken, resourceId: resource.resourceId, resourceName: displayName, loginCustomerId: params.loginCustomerId,
      parentAccountId, currency: resource.currency, timezoneName: resource.timezone,
    });
    return { connectionId: connected.connectionId, credentialVersion: connected.credentialVersion, displayName, resourceId: connected.resourceId };
  }
  if (connectorId === 'meta-system-user-token') {
    if (!deps.metaSystemUser) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Meta System User service not wired');
    const conn = await deps.metaSystemUser.validateAndConnect(actor, { adAccountId: resource.resourceId, systemUserToken: accessToken, baseUrl: baseUrl ?? undefined });
    return { connectionId: conn.connectionId, credentialVersion: conn.credentialVersion, displayName: conn.accountName ?? displayName, resourceId: conn.adAccountId };
  }
  if (connectorId === 'pancake-page-token-api') {
    if (!deps.pancakeToken) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Pancake Token service not wired');
    const batch = await deps.pancakeToken.connectAccountPages(actor, { accessToken, pageIds: [resource.resourceId], baseUrl: baseUrl ?? undefined });
    if (batch.activated.length === 0) {
      const fail = batch.failed[0];
      const unauthorized = fail?.code === 'PAGE_NOT_AUTHORIZED' || fail?.code === 'PAGE_NOT_QUERYABLE';
      throw new UniversalMcpError(unauthorized ? 'OAUTH_RESOURCE_NOT_AUTHORIZED' : 'PROVIDER_UNAVAILABLE', unauthorized ? 403 : 502, fail?.message ?? 'Unable to bind Pancake page');
    }
    return { connectionId: batch.activated[0].connectionId, credentialVersion: batch.activated[0].credentialVersion, displayName, resourceId: batch.activated[0].pageId };
  }
  if (!deps.pancakePos) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 503, 'Pancake POS service not wired');
  const conn = await deps.pancakePos.validateAndConnect(actor, { shopId: resource.resourceId, posApiKey: accessToken, baseUrl: baseUrl ?? undefined });
  return { connectionId: conn.connectionId, credentialVersion: conn.credentialVersion, displayName, resourceId: conn.shopId };
}

export const newDirectTokenGrantId = () => `dt-grant-${randomUUID().replace(/-/g, '')}`;
