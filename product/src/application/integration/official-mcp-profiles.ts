import type { IntegrationCatalogProviderId } from '../../ports/integration-catalog';
import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import type { SourceConnection } from '../../ports/source-observation';
import type { OAuthAppFamily } from '../../ports/workspace-oauth-config';

export const NORTHSTAR_GOOGLE_ADS_MCP_SIDECAR_URL_ENV = 'NORTHSTAR_GOOGLE_ADS_MCP_SIDECAR_URL';
export const PANCAKE_CHAT_MCP_ENDPOINT = 'https://mcp.pancake.biz/mcp';
export const PANCAKE_CHAT_MCP_HEADERS = Object.freeze({ 'x-pancake-read-only': 'true' });

export const OFFICIAL_MCP_CONNECTOR_IDS = [
  'meta-ads-mcp', 'tiktok-ads-mcp', 'pancake-remote-mcp', 'pancake-pos-mcp', 'google-ads-mcp',
] as const;

export type OfficialMcpConnectorId = (typeof OFFICIAL_MCP_CONNECTOR_IDS)[number];
export type McpAuthHeaderMode =
  | 'authorization-bearer'
  | 'x-api-key'
  | 'x-pancake-page-access-token'
  | 'x-pancake-user-access-token';

export interface OfficialMcpProfile {
  readonly connectorId: OfficialMcpConnectorId;
  readonly providerId: IntegrationCatalogProviderId;
  readonly sourceProvider: SourceConnection['provider'];
  readonly liveRoute: SourceConnection['route'];
  readonly syntheticRoute: SourceConnection['route'];
  readonly displayName: string;
  readonly canonicalEndpoints: readonly string[];
  readonly allowedOrigins: ReadonlySet<string>;
  readonly allowSelfHostedHttps: boolean;
  readonly supportsOAuth: boolean;
  readonly supportsDcr: boolean;
  readonly supportsDirectToken: boolean;
  readonly supportsLayeredMetaTools?: boolean;
  readonly oauthAppFamily: OAuthAppFamily | null;
  readonly oauthScopes: readonly string[];
  readonly oauthScopeDelimiter: ',' | ' ';
  readonly authHeaderModes: readonly McpAuthHeaderMode[];
  readonly defaultAuthHeaderMode: McpAuthHeaderMode;
  readonly discoveryTools: readonly string[];
  readonly requiresConversationContext: boolean;
  readonly resourceFieldKey: 'adAccountId' | 'advertiserId' | 'pageId' | 'shopId' | 'customerId';
  readonly allowedReadOnlyTools: ReadonlySet<string>;
}

export interface OfficialMcpDiscoveredTool {
  readonly name: string;
  readonly description: string | null;
  readonly readOnly: true;
}

export interface TripleGateFilterResult {
  readonly allowedTools: readonly OfficialMcpDiscoveredTool[];
  readonly blockedToolNames: readonly string[];
}

/** Triple-gate verb blocklist: never permits mutating/write/send/delete/tag tools. */
export const MUTATING_MCP_TOOL_VERB_RE =
  /(create|update|delete|remove|mutate|write|send|publish|pause|resume|set_|add_|edit_|tag_)/i;

export const META_ADS_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'ads_get_ad_accounts', 'ads_get_ad_entities', 'ads_get_opportunity_score',
  'ads_insights_advertiser_context', 'ads_insights_anomaly_signal', 'ads_insights_auction_ranking_benchmarks',
  'ads_insights_industry_benchmark', 'ads_insights_performance_trend', 'ads_account_get_activity_logs',
  'ads_get_creatives', 'ads_get_creative_ads', 'ads_get_user_pages', 'ads_get_datasets', 'ads_catalog_get_businesses',
]);

export const TIKTOK_ADS_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'auth_advertiser_get', 'advertiser_info_get', 'advertiser_balance_get', 'bc_get',
  'report_integrated_get', 'creative_report_get', 'report_ad_benchmark_get', 'report_video_performance_get',
  'campaign_get', 'ad_get', 'adgroup_get', 'campaign_label_get', 'smart_plus_campaign_get',
  'smart_plus_adgroup_get', 'smart_plus_ad_get', 'pixel_list_get', 'user_info_get',
]);

/** Unified read-only Pancake Chat MCP tool allowlist (all mutations strictly blocked). */
export const PANCAKE_CHAT_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'auth_status',
  'list_pages', 'get_pages', 'get_page', 'list_conversations', 'get_conversations', 'get_conversation', 'search_conversations',
  'get_messages', 'list_messages', 'list_customers', 'get_customers', 'get_page_customers', 'get_customer',
  'list_tags', 'get_tags', 'list_users', 'get_users', 'list_posts', 'get_posts', 'get_post',
  'get_statistics', 'get_customer_statistics', 'get_user_statistics', 'get_page_statistics', 'get_tags_statistics', 'get_engagement_statistics',
  'list_ads', 'get_ads', 'get_ad_statistics',
]);

export const PANCAKE_POS_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'pos_shop', 'list_shops', 'pos_order', 'list_orders',
  'pos_product', 'list_products', 'pos_customer', 'list_customers',
]);

export const GOOGLE_ADS_SIDECAR_MCP_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'customers_list_accessible_customers', 'list_accessible_customers',
  'search_search', 'search', 'metadata_get_resource_metadata', 'get_resource_metadata',
]);

export const OFFICIAL_MCP_PROFILES: Readonly<Record<OfficialMcpConnectorId, OfficialMcpProfile>> = Object.freeze({
  'meta-ads-mcp': Object.freeze({
    connectorId: 'meta-ads-mcp', providerId: 'meta', sourceProvider: 'meta-ads',
    liveRoute: 'meta-ads-live', syntheticRoute: 'meta-ads-synthetic',
    displayName: 'Meta Ads · Official Remote MCP',
    canonicalEndpoints: Object.freeze(['https://mcp.facebook.com/ads']),
    allowedOrigins: new Set(['https://mcp.facebook.com']), allowSelfHostedHttps: false,
    supportsOAuth: true, supportsDcr: false, supportsDirectToken: true,
    oauthAppFamily: 'meta', oauthScopes: Object.freeze(['ads_mcp_management', 'ads_read']), oauthScopeDelimiter: ',',
    authHeaderModes: Object.freeze(['authorization-bearer'] as const), defaultAuthHeaderMode: 'authorization-bearer',
    discoveryTools: Object.freeze(['ads_get_ad_accounts']), requiresConversationContext: true,
    resourceFieldKey: 'adAccountId', allowedReadOnlyTools: META_ADS_MCP_READ_ONLY_TOOLS,
  }),
  'tiktok-ads-mcp': Object.freeze({
    connectorId: 'tiktok-ads-mcp', providerId: 'tiktok', sourceProvider: 'tiktok-ads',
    liveRoute: 'tiktok-ads-live', syntheticRoute: 'tiktok-ads-synthetic',
    displayName: 'TikTok Ads · Official Remote MCP',
    canonicalEndpoints: Object.freeze([
      'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-flat',
      'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-layer',
    ]),
    allowedOrigins: new Set(['https://business-api.tiktok.com']), allowSelfHostedHttps: false,
    supportsOAuth: true, supportsDcr: true, supportsDirectToken: true, supportsLayeredMetaTools: true,
    oauthAppFamily: 'tiktok', oauthScopes: Object.freeze(['mcp:tt4b']), oauthScopeDelimiter: ' ',
    authHeaderModes: Object.freeze(['authorization-bearer'] as const), defaultAuthHeaderMode: 'authorization-bearer',
    discoveryTools: Object.freeze(['auth_advertiser_get']), requiresConversationContext: false,
    resourceFieldKey: 'advertiserId', allowedReadOnlyTools: TIKTOK_ADS_MCP_READ_ONLY_TOOLS,
  }),
  'pancake-remote-mcp': Object.freeze({
    connectorId: 'pancake-remote-mcp', providerId: 'pancake', sourceProvider: 'pancake',
    liveRoute: 'pancake-page-api', syntheticRoute: 'pancake-synthetic',
    displayName: 'Pancake Chat · Official Remote MCP',
    canonicalEndpoints: Object.freeze([PANCAKE_CHAT_MCP_ENDPOINT]),
    allowedOrigins: new Set([new URL(PANCAKE_CHAT_MCP_ENDPOINT).origin]),
    allowSelfHostedHttps: false, supportsOAuth: true, supportsDcr: false, supportsDirectToken: true,
    oauthAppFamily: null, oauthScopes: Object.freeze([]), oauthScopeDelimiter: ' ',
    authHeaderModes: Object.freeze(['authorization-bearer', 'x-pancake-page-access-token', 'x-pancake-user-access-token'] as const),
    defaultAuthHeaderMode: 'authorization-bearer',
    discoveryTools: Object.freeze(['list_pages']), requiresConversationContext: false,
    resourceFieldKey: 'pageId', allowedReadOnlyTools: PANCAKE_CHAT_MCP_READ_ONLY_TOOLS,
  }),
  'pancake-pos-mcp': Object.freeze({
    connectorId: 'pancake-pos-mcp', providerId: 'pancake', sourceProvider: 'pancake',
    liveRoute: 'pancake-pos-api', syntheticRoute: 'pancake-synthetic',
    displayName: 'Pancake POS · Official Remote MCP',
    canonicalEndpoints: Object.freeze(['https://mcp-pos.pancake.biz/mcp']),
    allowedOrigins: new Set(['https://mcp-pos.pancake.biz', 'https://pos.pages.fm']), allowSelfHostedHttps: false,
    supportsOAuth: false, supportsDcr: false, supportsDirectToken: true,
    oauthAppFamily: null, oauthScopes: Object.freeze([]), oauthScopeDelimiter: ' ',
    authHeaderModes: Object.freeze(['x-api-key', 'authorization-bearer'] as const), defaultAuthHeaderMode: 'x-api-key',
    discoveryTools: Object.freeze(['pos_shop', 'list_shops']), requiresConversationContext: false,
    resourceFieldKey: 'shopId', allowedReadOnlyTools: PANCAKE_POS_MCP_READ_ONLY_TOOLS,
  }),
  'google-ads-mcp': Object.freeze({
    connectorId: 'google-ads-mcp', providerId: 'google-ads', sourceProvider: 'google-ads',
    liveRoute: 'google-ads-live', syntheticRoute: 'google-ads-synthetic',
    displayName: 'Google Ads · Official Self-Hosted MCP Sidecar',
    // Operator-hosted sidecar only: Google does not operate a public remote Google Ads MCP endpoint.
    canonicalEndpoints: Object.freeze([]),
    allowedOrigins: new Set<string>(),
    allowSelfHostedHttps: true, supportsOAuth: false, supportsDcr: false, supportsDirectToken: true,
    oauthAppFamily: null, oauthScopes: Object.freeze([]), oauthScopeDelimiter: ' ',
    authHeaderModes: Object.freeze(['authorization-bearer'] as const), defaultAuthHeaderMode: 'authorization-bearer',
    discoveryTools: Object.freeze(['customers_list_accessible_customers', 'list_accessible_customers']),
    requiresConversationContext: false, resourceFieldKey: 'customerId', allowedReadOnlyTools: GOOGLE_ADS_SIDECAR_MCP_READ_ONLY_TOOLS,
  }),
});

export function getOfficialMcpProfile(connectorId: string): OfficialMcpProfile | null {
  return Object.prototype.hasOwnProperty.call(OFFICIAL_MCP_PROFILES, connectorId)
    ? OFFICIAL_MCP_PROFILES[connectorId as OfficialMcpConnectorId] : null;
}

/**
 * Triple-gate read-only tool filter:
 * 1) Tool name must appear in the profile's static read-only allowlist.
 * 2) Tool name must not match the mutating verb blocklist.
 * 3) Tool annotations must not mark `destructiveHint === true` or `readOnlyHint === false`.
 */
export function filterAllowedReadOnlyMcpTools(
  profile: Pick<OfficialMcpProfile, 'allowedReadOnlyTools'>,
  tools: readonly unknown[],
): TripleGateFilterResult {
  const allowedTools: OfficialMcpDiscoveredTool[] = [];
  const blockedToolNames: string[] = [];
  const seenCounts = new Map<string, number>();

  for (const raw of tools) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const name = typeof (raw as Record<string, unknown>).name === 'string' ? ((raw as Record<string, unknown>).name as string).trim() : '';
    if (!name || /[\x00-\x1f\x7f]/u.test(name)) continue;
    seenCounts.set(name, (seenCounts.get(name) ?? 0) + 1);
  }

  const emitted = new Set<string>();
  for (const raw of tools) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || /[\x00-\x1f\x7f]/u.test(name) || emitted.has(name)) continue;
    emitted.add(name);
    const ann = item.annotations && typeof item.annotations === 'object' && !Array.isArray(item.annotations)
      ? (item.annotations as Record<string, unknown>) : undefined;
    const unique = seenCounts.get(name) === 1;
    const ok = unique && profile.allowedReadOnlyTools.has(name) && !MUTATING_MCP_TOOL_VERB_RE.test(name)
      && ann?.destructiveHint !== true && ann?.readOnlyHint !== false;
    if (ok) {
      allowedTools.push({ name, description: typeof item.description === 'string' ? item.description.slice(0, 256) : null, readOnly: true });
    } else {
      blockedToolNames.push(name);
    }
  }
  return { allowedTools, blockedToolNames };
}

/** Rejects loopback, private RFC1918/RFC4193, link-local, cloud metadata, and RFC2606 `.invalid` hosts. */
export function isForbiddenSelfHostedMcpHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || (!host.includes('.') && !host.includes(':'))) return true;
  if (
    host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host.endsWith('.internal') || host.endsWith('.invalid') || host === '169.254.169.254' ||
    host === 'mcp.googleads.googleapis.com' || host.endsWith('.googleapis.com')
  ) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return true;
  }
  if (host.includes(':') && (host === '::1' || host === '::' || /^(?:fc|fd|fe8|fe9|fea|feb|::ffff:)/i.test(host))) return true;
  return false;
}

function isLoopbackHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function isLocalDevSidecarAllowed(
  env: NodeJS.ProcessEnv,
  runtime?: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode'>,
): boolean {
  if (runtime?.providerExecutionMode === 'synthetic') return true;
  if (runtime?.deploymentMode) return runtime.deploymentMode === 'development';
  const raw = (env.DEPLOYMENT_MODE ?? env.APP_MODE ?? env.NODE_ENV ?? 'local').trim().toLowerCase();
  return raw === 'local' || raw === 'development' || raw === 'dev';
}

/**
 * Resolves the operator-managed Google Ads MCP Sidecar URL from `NORTHSTAR_GOOGLE_ADS_MCP_SIDECAR_URL`.
 * Enforces SSRF protection: blocks `mcp.googleads.googleapis.com` / `*.googleapis.com`, metadata/private IPs,
 * credentials, queries, fragments, and traversal. Allows public HTTPS everywhere and loopback HTTP strictly
 * in local/development (never in pilot/staging/production/sandbox).
 */
export function resolveOperatorGoogleAdsMcpSidecarUrl(
  env: NodeJS.ProcessEnv = process.env,
  runtime?: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode'>,
): string | null {
  const candidate = (env[NORTHSTAR_GOOGLE_ADS_MCP_SIDECAR_URL_ENV] ?? '').trim();
  if (!candidate || candidate.length > 512 || /[\x00-\x1f\x7f\\]/.test(candidate) || /\.\.|%2e%2e/i.test(candidate)) {
    return null;
  }
  let parsed: URL;
  try { parsed = new URL(candidate); } catch { return null; }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname.includes('..')) return null;
  const host = parsed.hostname.trim().toLowerCase();
  if (host === 'mcp.googleads.googleapis.com' || host.endsWith('.googleapis.com')) return null;
  if (parsed.protocol === 'https:') {
    return isForbiddenSelfHostedMcpHost(parsed.hostname) ? null : parsed.toString();
  }
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname) && isLocalDevSidecarAllowed(env, runtime)) {
    return parsed.toString();
  }
  return null;
}

export function validateOfficialMcpEndpointUrl(
  profile: OfficialMcpProfile,
  executionMode: Exclude<ProviderExecutionMode, 'disabled'>,
  rawUrl: unknown,
  env: NodeJS.ProcessEnv = process.env,
  runtime?: Pick<RuntimeClassification, 'deploymentMode' | 'providerExecutionMode'>,
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const candidate = rawUrl.trim();
  if (!candidate || candidate.length > 512 || /[\x00-\x1f\x7f\\]/.test(candidate) || /\.\.|%2e%2e/i.test(candidate)) return null;
  let parsed: URL;
  try { parsed = new URL(candidate); } catch { return null; }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname.includes('..')) return null;
  if (executionMode === 'synthetic') {
    return parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') ? parsed.toString() : null;
  }
  if (profile.connectorId === 'google-ads-mcp') {
    const operatorSidecar = resolveOperatorGoogleAdsMcpSidecarUrl(env, runtime);
    if (operatorSidecar && parsed.toString() === operatorSidecar) return operatorSidecar;
  }
  if (parsed.protocol !== 'https:') return null;
  if (profile.connectorId === 'tiktok-ads-mcp' || profile.connectorId === 'pancake-remote-mcp') {
    const normalized = parsed.toString().replace(/\/+$/, '');
    return profile.canonicalEndpoints.includes(normalized) ? normalized : null;
  }
  if (profile.allowedOrigins.has(parsed.origin)) return parsed.toString();
  if (profile.allowSelfHostedHttps && !isForbiddenSelfHostedMcpHost(parsed.hostname)) return parsed.toString();
  return null;
}
