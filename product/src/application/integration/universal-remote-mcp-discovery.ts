import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import {
  discoverMetaGraphAdAccounts,
  META_AD_ACCOUNT_CAPABILITIES,
  normalizeMetaGraphActId,
} from './meta-graph-hybrid';
import {
  filterAllowedReadOnlyMcpTools,
  type McpAuthHeaderMode,
  type OfficialMcpProfile,
} from './official-mcp-profiles';
import {
  buildMetaAdsMcpToolArgs,
  extractMcpResultPayload,
  isRecord,
  normalizeDiscoveredMcpResources,
  UniversalMcpError,
  type DiscoveredMcpResource,
  type UniversalHttpFetcher,
  type UniversalMcpDiscoverResult,
} from './universal-remote-mcp-helpers';

const TIKTOK_ADVERTISER_CAPABILITIES: readonly string[] = Object.freeze([
  'advertiser_metadata',
  'campaigns',
  'daily_insights',
]);
const TIKTOK_INFO_BATCH_SIZE = 20;
const TIKTOK_DISCOVERY_MAX_PAGES = 10;
const TIKTOK_DISCOVERY_PAGE_SIZE = 100;

export type McpInvokeFn = (
  profile: OfficialMcpProfile,
  mode: Exclude<ProviderExecutionMode, 'disabled'>,
  url: string,
  authHeaderMode: McpAuthHeaderMode,
  token: string,
  method: 'initialize' | 'tools/list' | 'tools/call',
  params: Readonly<Record<string, unknown>>,
) => Promise<Record<string, unknown>>;

export interface ExecuteUniversalMcpDiscoveryInput {
  readonly profile: OfficialMcpProfile;
  readonly mode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly endpointUrl: string;
  readonly authHeaderMode: McpAuthHeaderMode;
  readonly token: string;
  readonly invokeMcp: McpInvokeFn;
  readonly fetcher: UniversalHttpFetcher;
  readonly timeoutMs: number;
  readonly metaGraphBaseUrl?: string;
}

async function callMcpTool(
  input: ExecuteUniversalMcpDiscoveryInput,
  toolName: string,
  args: Record<string, unknown>,
  layeredDispatchTool: 'call_tool' | 'execute_tool' | null,
): Promise<Record<string, unknown>> {
  if (layeredDispatchTool) {
    return input.invokeMcp(
      input.profile, input.mode, input.endpointUrl, input.authHeaderMode, input.token,
      'tools/call', { name: layeredDispatchTool, arguments: { tool_name: toolName, arguments: args } },
    );
  }
  return input.invokeMcp(
    input.profile, input.mode, input.endpointUrl, input.authHeaderMode, input.token,
    'tools/call', { name: toolName, arguments: args },
  );
}

function mergeMetaGraphAccount(
  existing: DiscoveredMcpResource | undefined,
  graphAcc: DiscoveredMcpResource,
): DiscoveredMcpResource {
  if (!existing) {
    return Object.freeze({
      ...graphAcc,
      metadata: Object.freeze({
        ...graphAcc.metadata,
        isAdsMcpEnabled: false,
        graphApiFallbackAvailable: true,
      }),
    });
  }
  const currency = existing.currency ?? (typeof existing.metadata.currency === 'string' ? existing.metadata.currency : null) ?? graphAcc.currency ?? null;
  const timezone = existing.timezone ?? (typeof existing.metadata.timezoneName === 'string' ? existing.metadata.timezoneName : null) ?? graphAcc.timezone ?? null;
  const parentOrgName = existing.parentOrgName ?? (typeof existing.metadata.businessName === 'string' ? existing.metadata.businessName : null) ?? graphAcc.parentOrgName ?? null;
  const status = existing.status ?? (typeof existing.metadata.status === 'string' ? existing.metadata.status : null) ?? graphAcc.status ?? null;
  const isQueryable = graphAcc.isQueryable !== false && existing.metadata.isQueryable !== false;
  const unavailableReason = existing.unavailableReason ?? graphAcc.unavailableReason ?? null;
  const displayName = existing.displayName !== existing.resourceId ? existing.displayName : graphAcc.displayName;
  return Object.freeze({
    ...existing,
    displayName,
    resourceName: displayName,
    parentOrgName,
    currency,
    timezone,
    status,
    isQueryable,
    unavailableReason,
    capabilities: META_AD_ACCOUNT_CAPABILITIES,
    metadata: Object.freeze({
      ...graphAcc.metadata,
      ...existing.metadata,
      currency,
      ...(timezone ? { timezoneName: timezone, timezone } : {}),
      ...(parentOrgName ? { businessName: parentOrgName, parentOrgName } : {}),
      ...(status ? { status } : {}),
      isQueryable,
      ...(unavailableReason ? { unavailableReason } : {}),
      graphApiFallbackAvailable: true,
    }),
  });
}

async function discoverMetaMcpHybrid(
  input: ExecuteUniversalMcpDiscoveryInput,
  discoveryTool: string | undefined,
): Promise<Map<string, DiscoveredMcpResource>> {
  const merged = new Map<string, DiscoveredMcpResource>();
  if (discoveryTool === 'ads_get_ad_accounts') {
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    for (let page = 0; page < 8; page += 1) {
      const args = buildMetaAdsMcpToolArgs(discoveryTool, { limit: 50, ...(cursor ? { cursor } : {}) });
      const callRes = await input.invokeMcp(
        input.profile, input.mode, input.endpointUrl, input.authHeaderMode, input.token,
        'tools/call', { name: discoveryTool, arguments: args },
      );
      if (callRes.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'MCP discovery tool returned error');
      for (const r of normalizeDiscoveredMcpResources('meta-ads-mcp', callRes)) {
        const normId = normalizeMetaGraphActId(r.resourceId) ?? r.resourceId;
        merged.set(normId, normId === r.resourceId ? r : { ...r, resourceId: normId });
      }
      const rawPayload = extractMcpResultPayload(callRes);
      const obj = isRecord(rawPayload) ? rawPayload : callRes;
      const pag = isRecord(obj.pagination) ? obj.pagination : null;
      const nextCursor = typeof obj.next_cursor === 'string'
        ? obj.next_cursor
        : (typeof pag?.next_cursor === 'string' ? pag.next_cursor : undefined);
      if (!nextCursor || seenCursors.has(nextCursor)) break;
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  }

  // Hybrid Meta Graph API v27.0 merge: discovers non-MCP-enabled accounts (`is_ads_mcp_enabled=false`)
  // and fills currency/timezone/business metadata. In live mode uses official graph.facebook.com;
  // in synthetic mode runs only when explicit `metaGraphBaseUrl` is configured.
  const shouldMergeGraph = input.mode === 'live' || Boolean(input.metaGraphBaseUrl);
  if (shouldMergeGraph) {
    try {
      const graphAccounts = await discoverMetaGraphAdAccounts(input.token, input.fetcher, {
        baseUrl: input.metaGraphBaseUrl,
        timeoutMs: input.timeoutMs,
      });
      for (const acc of graphAccounts) {
        const existing = merged.get(acc.resourceId);
        merged.set(acc.resourceId, mergeMetaGraphAccount(existing, acc));
      }
    } catch (err) {
      if (err instanceof UniversalMcpError && err.code === 'TOKEN_VALIDATION_FAILED' && merged.size === 0) {
        throw err;
      }
    }
  }
  return merged;
}

function extractTikTokTotalPages(callRes: Record<string, unknown>): number | null {
  const payload = extractMcpResultPayload(callRes);
  if (!isRecord(payload)) return null;
  const pageInfo = isRecord(payload.data) && isRecord(payload.data.page_info)
    ? payload.data.page_info
    : isRecord(payload.page_info)
      ? payload.page_info
      : isRecord(payload.pagination)
        ? payload.pagination
        : null;
  if (!pageInfo || pageInfo.total_page === undefined) return null;
  const n = Number(pageInfo.total_page);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function extractTikTokInfoRows(callRes: Record<string, unknown>): Record<string, unknown>[] {
  const payload = extractMcpResultPayload(callRes);
  if (!isRecord(payload)) return [];
  const list = isRecord(payload.data) && Array.isArray(payload.data.list)
    ? payload.data.list
    : Array.isArray(payload.list)
      ? payload.list
      : Array.isArray(payload.advertisers)
        ? payload.advertisers
        : [];
  return list.filter((row): row is Record<string, unknown> => isRecord(row));
}

async function discoverTikTokMcpPaginated(
  input: ExecuteUniversalMcpDiscoveryInput,
  allowedSet: ReadonlySet<string>,
  layeredDispatchTool: 'call_tool' | 'execute_tool' | null,
): Promise<Map<string, DiscoveredMcpResource>> {
  const merged = new Map<string, DiscoveredMcpResource>();
  const canDiscover = allowedSet.has('auth_advertiser_get') || layeredDispatchTool !== null;
  if (!canDiscover) return merged;

  for (let page = 1; page <= TIKTOK_DISCOVERY_MAX_PAGES; page += 1) {
    const callRes = await callMcpTool(
      input,
      'auth_advertiser_get',
      { page, page_size: TIKTOK_DISCOVERY_PAGE_SIZE },
      allowedSet.has('auth_advertiser_get') ? null : layeredDispatchTool,
    );
    if (callRes.isError === true) {
      throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'TikTok MCP discovery tool returned error');
    }
    const batch = normalizeDiscoveredMcpResources('tiktok-ads-mcp', callRes);
    let newlyAdded = 0;
    for (const r of batch) {
      if (!merged.has(r.resourceId)) newlyAdded += 1;
      merged.set(r.resourceId, r);
    }
    const totalPages = extractTikTokTotalPages(callRes);
    if (totalPages !== null) {
      if (page >= totalPages || totalPages === 0) break;
    } else if (batch.length < TIKTOK_DISCOVERY_PAGE_SIZE || newlyAdded === 0) {
      break;
    }
  }

  // Enrich discovered advertisers in batches of 20 via `advertiser_info_get`
  const canEnrich = allowedSet.has('advertiser_info_get') || layeredDispatchTool !== null;
  const allIds = [...merged.keys()];
  if (canEnrich && allIds.length > 0) {
    for (let i = 0; i < allIds.length; i += TIKTOK_INFO_BATCH_SIZE) {
      const idSlice = allIds.slice(i, i + TIKTOK_INFO_BATCH_SIZE);
      try {
        const infoRes = await callMcpTool(
          input,
          'advertiser_info_get',
          { advertiser_ids: idSlice, fields: ['advertiser_id', 'name', 'currency', 'timezone', 'status'] },
          allowedSet.has('advertiser_info_get') ? null : layeredDispatchTool,
        );
        if (infoRes.isError === true) continue;
        for (const info of extractTikTokInfoRows(infoRes)) {
          const id = typeof info.advertiser_id === 'number' || typeof info.advertiser_id === 'string'
            ? String(info.advertiser_id).trim()
            : '';
          const base = id ? merged.get(id) : undefined;
          if (!base) continue;
          const rawName = typeof info.name === 'string' && info.name.trim()
            ? info.name.trim().slice(0, 128)
            : (typeof info.advertiser_name === 'string' && info.advertiser_name.trim() ? info.advertiser_name.trim().slice(0, 128) : base.displayName);
          const currency = typeof info.currency === 'string' && info.currency.trim() ? info.currency.trim().toUpperCase() : (base.currency ?? null);
          const timezone = typeof info.timezone === 'string' && info.timezone.trim()
            ? info.timezone.trim()
            : (typeof info.timezone_name === 'string' && info.timezone_name.trim() ? info.timezone_name.trim() : (base.timezone ?? null));
          const status = typeof info.status === 'string' && info.status.trim() ? info.status.trim() : (base.status ?? null);
          const disabled = status !== null && /DISABLE|CLOSED|SUSPEND|REJECT/i.test(status);
          const isQueryable = !disabled;
          const unavailableReason = disabled ? `TikTok Advertiser status is ${status}` : null;
          merged.set(id, Object.freeze({
            ...base,
            displayName: rawName,
            resourceName: rawName,
            currency,
            timezone,
            status,
            isQueryable,
            unavailableReason,
            capabilities: TIKTOK_ADVERTISER_CAPABILITIES,
            metadata: Object.freeze({
              ...base.metadata,
              ...(currency ? { currency } : {}),
              ...(timezone ? { timezoneName: timezone, timezone } : {}),
              ...(status ? { status } : {}),
              isQueryable,
              ...(unavailableReason ? { unavailableReason } : {}),
            }),
          }));
        }
      } catch {
        // Non-fatal enrichment failure: preserve base discovered advertiser list.
      }
    }
  }
  return merged;
}

export async function executeUniversalMcpDiscovery(
  input: ExecuteUniversalMcpDiscoveryInput,
): Promise<UniversalMcpDiscoverResult> {
  const { profile, mode, endpointUrl, authHeaderMode, token } = input;
  const listRes = await input.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/list', {});
  const rawTools = Array.isArray(listRes.tools) ? listRes.tools : null;
  if (!rawTools) throw new UniversalMcpError('PROVIDER_RESPONSE_INVALID', 502, 'MCP tools/list missing tools array');
  const filtered = filterAllowedReadOnlyMcpTools(profile, rawTools);
  const allowedSet = new Set(filtered.allowedTools.map((t) => t.name));
  const rawToolNames = new Set(
    rawTools
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => (typeof t.name === 'string' ? t.name.trim() : ''))
      .filter(Boolean),
  );
  const discoveryTool = profile.discoveryTools.find((name) => allowedSet.has(name));
  const layeredCandidate = profile.supportsLayeredMetaTools
    ? (['call_tool', 'execute_tool'].find((n) => rawToolNames.has(n)) as 'call_tool' | 'execute_tool' | undefined) ?? null
    : null;

  let mergedResources = new Map<string, DiscoveredMcpResource>();
  if (profile.connectorId === 'meta-ads-mcp') {
    mergedResources = await discoverMetaMcpHybrid(input, discoveryTool);
  } else if (profile.connectorId === 'tiktok-ads-mcp') {
    mergedResources = await discoverTikTokMcpPaginated(input, allowedSet, layeredCandidate);
  } else if (discoveryTool) {
    const args: Record<string, unknown> = profile.requiresConversationContext
      ? buildMetaAdsMcpToolArgs(discoveryTool) : {};
    const callRes = await input.invokeMcp(profile, mode, endpointUrl, authHeaderMode, token, 'tools/call', { name: discoveryTool, arguments: args });
    if (callRes.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'MCP discovery tool returned error');
    for (const r of normalizeDiscoveredMcpResources(profile.connectorId, callRes)) {
      mergedResources.set(r.resourceId, r);
    }
  } else if (layeredCandidate && profile.discoveryTools[0]) {
    const callRes = await callMcpTool(input, profile.discoveryTools[0], {}, layeredCandidate);
    if (callRes.isError === true) throw new UniversalMcpError('PROVIDER_UNAVAILABLE', 502, 'Layered MCP discovery tool returned error');
    for (const r of normalizeDiscoveredMcpResources(profile.connectorId, callRes)) {
      mergedResources.set(r.resourceId, r);
    }
  }

  return Object.freeze({
    connectorId: profile.connectorId,
    endpointUrl,
    authHeaderMode,
    allowedReadOnlyTools: filtered.allowedTools,
    blockedToolNames: filtered.blockedToolNames,
    resources: Object.freeze([...mergedResources.values()]),
    layeredDispatchTool: layeredCandidate,
  });
}
