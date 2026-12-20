export type PortfolioProviderFamily =
  | 'pancake' | 'meta' | 'tiktok' | 'google-ads' | 'zalo-oa' | 'zalo-personal' | 'hubspot';

export type PortfolioResourceStage =
  | 'qualified' | 'reconciled' | 'synced' | 'partial' | 'connected' | 'paused' | 'revoked' | 'unselected' | 'ineligible';

export interface PortfolioResourceRouteView {
  readonly connectionId: string;
  readonly connectorId: string | null;
  readonly route: string;
  readonly routeFamily: 'rest' | 'mcp' | 'webhook' | 'export';
  readonly status: 'active' | 'paused' | 'revoked';
  readonly credentialVersion: number | null;
  readonly credentialState: string | null;
  readonly credentialExpiresAt: string | null;
  readonly webhookStatus: 'active' | 'paused' | 'revoked' | null;
  readonly lastSyncState: string | null;
  readonly lastSyncAt: string | null;
  readonly scheduleEnabled: boolean;
  readonly schedulePaused: boolean;
}

export interface PortfolioCanonicalResourceView {
  readonly canonicalResourceKey: string;
  readonly providerFamily: PortfolioProviderFamily;
  readonly resourceId: string;
  readonly displayName: string;
  readonly nameResolved: boolean;
  readonly nativeChannel: string;
  readonly avatarUrl: string | null;
  readonly parentOrgName: string | null;
  readonly primaryConnectionId: string | null;
  readonly isQueryable: boolean;
  readonly unavailableReason: string | null;
  readonly stage: PortfolioResourceStage;
  readonly flags: {
    readonly discovered: boolean;
    readonly eligible: boolean;
    readonly ineligible: boolean;
    readonly unselected: boolean;
    readonly connected: boolean;
    readonly paused: boolean;
    readonly revoked: boolean;
    readonly synced: boolean;
    readonly partial: boolean;
    readonly reconciled: boolean;
    readonly qualified: boolean;
  };
  readonly routes: readonly PortfolioResourceRouteView[];
  readonly typedCounts: {
    readonly receipts: number;
    readonly quarantined: number;
    readonly conversations: number | null;
    readonly adRecords: number | null;
  };
  readonly completeness: 'UNKNOWN';
}

export interface PortfolioProviderCounts {
  readonly discovered: number;
  readonly eligible: number;
  readonly ineligible: number;
  readonly unselected: number;
  readonly connected: number;
  readonly paused: number;
  readonly revoked: number;
  readonly synced: number;
  readonly partial: number;
  readonly reconciled: number;
  readonly qualified: number;
}

export interface PortfolioProviderSummaryView {
  readonly providerFamily: PortfolioProviderFamily;
  readonly counts: PortfolioProviderCounts;
  readonly activeWebhooks: number;
  readonly pausedWebhooks: number;
  readonly hasRestRoute: boolean;
  readonly hasMcpRoute: boolean;
  readonly hasActiveAutoSync: boolean;
  readonly unavailableByChannel: readonly { readonly channel: string; readonly count: number }[];
  readonly resources: readonly PortfolioCanonicalResourceView[];
}

export interface PortfolioInventoryResponse {
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly completeness: 'UNKNOWN';
  readonly providers: readonly PortfolioProviderSummaryView[];
}

export interface RawDiscoveredResourceRow {
  readonly provider_family: string;
  readonly connector_id: string;
  readonly parent_lifecycle_state: string;
  readonly execution_mode: string;
  readonly resource_id: string;
  readonly display_name: string | null;
  readonly parent_org_name: string | null;
  readonly queryable: boolean;
  readonly unavailable_reason: string | null;
  readonly metadata_json: Record<string, unknown> | null;
  readonly discovered_at: Date | string;
}

export interface RawConnectionInventoryRow {
  readonly id: string;
  readonly provider: string;
  readonly route: string;
  readonly page_id: string;
  readonly status: 'active' | 'revoked';
  readonly page_name: string | null;
  readonly page_platform: string | null;
  readonly page_avatar_url: string | null;
  readonly binding_display_name: string | null;
  readonly binding_connector_id: string | null;
  readonly binding_status: string | null;
  readonly ads_account_name: string | null;
  readonly credential_version: number | null;
  readonly credential_state: string | null;
  readonly credential_expires_at: Date | string | null;
  readonly webhook_status: 'active' | 'paused' | 'revoked' | null;
  readonly last_sync_state: string | null;
  readonly last_sync_at: Date | string | null;
  readonly schedule_enabled: boolean | null;
  readonly schedule_paused: boolean | null;
  readonly receipt_count: number;
  readonly quarantine_count: number;
  readonly conversation_count: number | null;
  readonly ad_record_count: number | null;
  readonly canonical_conversation_count?: number | null;
  readonly canonical_ad_record_count?: number | null;
  readonly has_reconciled: boolean;
  readonly has_reconciled_conflict?: boolean;
  readonly has_qualified_route: boolean;
}

export function normalizeProviderFamily(raw: string): PortfolioProviderFamily | null {
  const key = (raw ?? '').trim().toLowerCase();
  if (key === 'pancake' || key === 'pancake-chat' || key === 'pancake-pos') return 'pancake';
  if (key === 'meta' || key === 'meta-ads' || key === 'meta-page' || key === 'meta-lead-ads') return 'meta';
  if (key === 'tiktok' || key === 'tiktok-ads' || key === 'tiktok-marketing') return 'tiktok';
  if (key === 'google-ads') return 'google-ads';
  if (key === 'zalo-oa') return 'zalo-oa';
  if (key === 'zalo-personal') return 'zalo-personal';
  if (key === 'hubspot') return 'hubspot';
  return null;
}

export function normalizeCanonicalResourceId(family: PortfolioProviderFamily, rawId: string): string {
  const trimmed = (rawId ?? '').trim();
  if (family === 'meta' && /^\d+$/.test(trimmed)) return `act_${trimmed}`;
  return trimmed;
}

function inferNativeChannel(family: PortfolioProviderFamily, resourceId: string, rawPlatform?: string | null): string {
  const p = (rawPlatform ?? '').trim().toLowerCase();
  if (p === 'tiktok_business_messaging' || p === 'tiktok') return family === 'pancake' ? 'TikTok Business Messaging' : 'TikTok Ads';
  if (p === 'facebook' || p === 'messenger') return family === 'pancake' ? 'Facebook Messenger' : 'Facebook / Meta';
  if (p === 'instagram') return 'Instagram';
  if (p === 'zalo_oa' || p === 'zalo') return 'Zalo OA';
  if (p === 'zalo_personal') return 'Zalo cá nhân';
  if (p === 'whatsapp') return 'WhatsApp';
  if (p === 'livechat' || p === 'web') return 'Live Chat';
  if (family === 'pancake') {
    if (resourceId.startsWith('ttm_')) return 'TikTok Business Messaging';
    if (resourceId.startsWith('ig_')) return 'Instagram';
    if (resourceId.startsWith('zalo_') || resourceId.startsWith('pzl_')) return 'Zalo OA';
    if (resourceId.startsWith('wa_')) return 'WhatsApp';
    if (/^\d{8,}$/.test(resourceId)) return 'Facebook Messenger';
    return 'Pancake đa kênh';
  }
  if (family === 'meta') return 'Meta Ads · 3 cấp';
  if (family === 'tiktok') return 'TikTok Ads · 3 cấp';
  if (family === 'google-ads') return 'Google Ads';
  if (family === 'zalo-oa') return 'Zalo OA';
  if (family === 'zalo-personal') return 'Zalo cá nhân';
  return 'HubSpot CRM';
}

function isSyntheticConnection(row: RawConnectionInventoryRow): boolean {
  return (row.route ?? '').toLowerCase().includes('synthetic');
}

function routeFamilyOf(route: string, connectorId: string | null): 'rest' | 'mcp' | 'webhook' | 'export' {
  const r = (route ?? '').toLowerCase();
  const c = (connectorId ?? '').toLowerCase();
  if (r.includes('mcp') || c.includes('mcp')) return 'mcp';
  if (r.includes('webhook')) return 'webhook';
  if (r.includes('csv') || r.includes('export')) return 'export';
  return 'rest';
}

function toIso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Pure deterministic canonical resource union & 10-stage lifecycle classifier.
 * Handles multiple credentials, overlapping inventories, disjoint inventories,
 * paused bindings, revoked connections, and multi-route attachments on one resource.
 */
export function buildPortfolioInventory(
  workspaceId: string,
  discoveredRows: readonly RawDiscoveredResourceRow[],
  connectionRows: readonly RawConnectionInventoryRow[],
  parentAccounts: readonly { readonly provider_family: string; readonly connector_id: string; readonly lifecycle_state: string; readonly execution_mode: string }[],
): PortfolioInventoryResponse {
  interface Accum {
    family: PortfolioProviderFamily;
    resourceId: string;
    discoveredName: string | null;
    discoveredAtMs: number;
    pageName: string | null;
    bindingName: string | null;
    adsAccountName: string | null;
    nativePlatform: string | null;
    avatarUrl: string | null;
    parentOrgName: string | null;
    sawDiscovered: boolean;
    anyQueryable: boolean;
    unavailableReason: string | null;
    routes: PortfolioResourceRouteView[];
    receipts: number;
    quarantined: number;
    conversations: number | null;
    adRecords: number | null;
    hasActiveConn: boolean;
    hasPausedBinding: boolean;
    hasRevokedConn: boolean;
    hasCompletedSync: boolean;
    hasPartialSync: boolean;
    hasReconciled: boolean;
    hasQualifiedRoute: boolean;
    primaryConnectionId: string | null;
  }

  const byKey = new Map<string, Accum>();
  const ensure = (family: PortfolioProviderFamily, rawId: string): Accum => {
    const resourceId = normalizeCanonicalResourceId(family, rawId);
    const key = `${family}:${resourceId}`;
    let acc = byKey.get(key);
    if (!acc) {
      acc = {
        family, resourceId,
        discoveredName: null, discoveredAtMs: -1,
        pageName: null, bindingName: null, adsAccountName: null,
        nativePlatform: null, avatarUrl: null, parentOrgName: null,
        sawDiscovered: false, anyQueryable: false, unavailableReason: null,
        routes: [], receipts: 0, quarantined: 0, conversations: null, adRecords: null,
        hasActiveConn: false, hasPausedBinding: false, hasRevokedConn: false,
        hasCompletedSync: false, hasPartialSync: false, hasReconciled: false, hasQualifiedRoute: false,
        primaryConnectionId: null,
      };
      byKey.set(key, acc);
    }
    return acc;
  };

  for (const d of discoveredRows) {
    if (d.execution_mode === 'synthetic' || d.parent_lifecycle_state === 'REVOKED') continue;
    const family = normalizeProviderFamily(d.provider_family);
    if (!family || !d.resource_id?.trim()) continue;
    const acc = ensure(family, d.resource_id);
    acc.sawDiscovered = true;
    const ts = new Date(d.discovered_at).getTime() || 0;
    const name = d.display_name?.trim() || null;
    if (name && ts >= acc.discoveredAtMs) {
      acc.discoveredName = name;
      acc.discoveredAtMs = ts;
    }
    if (d.queryable) {
      acc.anyQueryable = true;
      acc.unavailableReason = null;
    } else if (!acc.anyQueryable && d.unavailable_reason?.trim()) {
      acc.unavailableReason = d.unavailable_reason.trim();
    }
    const meta = d.metadata_json ?? {};
    const plat = typeof meta.platform === 'string' ? meta.platform : typeof meta.channel === 'string' ? meta.channel : null;
    if (plat && !acc.nativePlatform) acc.nativePlatform = plat;
    const av = typeof meta.avatarUrl === 'string' ? meta.avatarUrl : null;
    if (av && !acc.avatarUrl) acc.avatarUrl = av;
    if (d.parent_org_name?.trim() && !acc.parentOrgName) acc.parentOrgName = d.parent_org_name.trim();
  }

  const liveConnections = connectionRows.filter((c) => !isSyntheticConnection(c));
  for (const c of liveConnections) {
    const family = normalizeProviderFamily(c.provider);
    if (!family || !c.page_id?.trim()) continue;
    const acc = ensure(family, c.page_id);
    if (c.page_name?.trim() && !acc.pageName) acc.pageName = c.page_name.trim();
    if (c.binding_display_name?.trim() && !acc.bindingName) acc.bindingName = c.binding_display_name.trim();
    if (c.ads_account_name?.trim() && !acc.adsAccountName) acc.adsAccountName = c.ads_account_name.trim();
    if (c.page_platform?.trim() && !acc.nativePlatform) acc.nativePlatform = c.page_platform.trim();
    if (c.page_avatar_url?.trim() && !acc.avatarUrl) acc.avatarUrl = c.page_avatar_url.trim();

    const effStatus: 'active' | 'paused' | 'revoked' =
      c.status === 'revoked' || c.binding_status === 'revoked'
        ? 'revoked'
        : c.binding_status === 'paused'
          ? 'paused'
          : 'active';

    if (effStatus === 'active') {
      acc.hasActiveConn = true;
      acc.anyQueryable = true;
      if (!acc.primaryConnectionId) acc.primaryConnectionId = c.id;
    } else if (effStatus === 'paused') {
      acc.hasPausedBinding = true;
      acc.anyQueryable = true;
      if (!acc.primaryConnectionId) acc.primaryConnectionId = c.id;
    } else {
      acc.hasRevokedConn = true;
    }

    acc.receipts += Number(c.receipt_count ?? 0);
    acc.quarantined += Number(c.quarantine_count ?? 0);
    const canonConv = c.canonical_conversation_count ?? c.conversation_count;
    if (typeof canonConv === 'number') acc.conversations = Math.max(acc.conversations ?? 0, canonConv);
    const canonAds = c.canonical_ad_record_count ?? c.ad_record_count;
    if (typeof canonAds === 'number') acc.adRecords = Math.max(acc.adRecords ?? 0, canonAds);
    const syncState = (c.last_sync_state ?? '').toUpperCase();
    if (syncState === 'PARTIAL' || syncState === 'FAILED' || Number(c.quarantine_count ?? 0) > 0 || c.has_reconciled_conflict) {
      acc.hasPartialSync = true;
    }
    if (syncState === 'COMPLETED') acc.hasCompletedSync = true;
    else if (!syncState && (Number(c.receipt_count ?? 0) > 0 || Number(c.ad_record_count ?? 0) > 0) && Number(c.quarantine_count ?? 0) === 0) {
      acc.hasCompletedSync = true;
    }
    if (c.has_reconciled && !c.has_reconciled_conflict) acc.hasReconciled = true;
    if (c.has_qualified_route && !c.has_reconciled_conflict) acc.hasQualifiedRoute = true;

    acc.routes.push({
      connectionId: c.id,
      connectorId: c.binding_connector_id ?? null,
      route: c.route,
      routeFamily: routeFamilyOf(c.route, c.binding_connector_id),
      status: effStatus,
      credentialVersion: c.credential_version ?? null,
      credentialState: c.credential_state ?? null,
      credentialExpiresAt: toIso(c.credential_expires_at),
      webhookStatus: c.webhook_status ?? null,
      lastSyncState: c.last_sync_state ?? null,
      lastSyncAt: toIso(c.last_sync_at),
      scheduleEnabled: Boolean(c.schedule_enabled),
      schedulePaused: Boolean(c.schedule_paused),
    });
  }

  const familiesPresent = new Set<PortfolioProviderFamily>();
  for (const acc of byKey.values()) familiesPresent.add(acc.family);
  for (const pa of parentAccounts) {
    if (pa.execution_mode === 'synthetic' || pa.lifecycle_state === 'REVOKED') continue;
    const f = normalizeProviderFamily(pa.provider_family);
    if (f) familiesPresent.add(f);
  }

  const order: readonly PortfolioProviderFamily[] = ['pancake', 'meta', 'tiktok', 'google-ads', 'zalo-oa', 'zalo-personal', 'hubspot'];
  const providers: PortfolioProviderSummaryView[] = [];

  for (const family of order) {
    if (!familiesPresent.has(family)) continue;
    const resources: PortfolioCanonicalResourceView[] = [];
    const unavailableMap = new Map<string, number>();
    const counts = {
      discovered: 0, eligible: 0, ineligible: 0, unselected: 0,
      connected: 0, paused: 0, revoked: 0, synced: 0, partial: 0, reconciled: 0, qualified: 0,
    };
    let activeWebhooks = 0;
    let pausedWebhooks = 0;
    let hasRestRoute = false;
    let hasMcpRoute = false;
    let hasActiveAutoSync = false;

    for (const pa of parentAccounts) {
      if (pa.execution_mode === 'synthetic' || pa.lifecycle_state === 'REVOKED') continue;
      if (normalizeProviderFamily(pa.provider_family) !== family) continue;
      if (pa.connector_id.includes('mcp')) hasMcpRoute = true;
      else hasRestRoute = true;
    }

    for (const acc of byKey.values()) {
      if (acc.family !== family) continue;
      const authoritativeName = acc.discoveredName || acc.pageName || acc.bindingName || acc.adsAccountName;
      const nameResolved = Boolean(authoritativeName);
      const displayName = authoritativeName || acc.resourceId;
      const nativeChannel = inferNativeChannel(family, acc.resourceId, acc.nativePlatform);

      const connected = acc.hasActiveConn;
      const paused = !connected && acc.hasPausedBinding;
      const revoked = !connected && !paused && acc.hasRevokedConn;
      const eligible = acc.anyQueryable || connected || paused;
      const ineligible = !eligible && acc.sawDiscovered;
      const unselected = eligible && !connected && !paused && !revoked;
      const partial = connected && acc.hasPartialSync;
      const synced = connected && acc.hasCompletedSync && !partial;
      const reconciled = connected && acc.hasReconciled && !partial;
      const qualified = connected && acc.hasQualifiedRoute && reconciled && !partial;

      const stage: PortfolioResourceStage = qualified
        ? 'qualified'
        : reconciled
          ? 'reconciled'
          : partial
            ? 'partial'
            : synced
              ? 'synced'
              : connected
                ? 'connected'
                : paused
                  ? 'paused'
                  : revoked
                    ? 'revoked'
                    : ineligible
                      ? 'ineligible'
                      : 'unselected';

      counts.discovered += 1;
      if (eligible) counts.eligible += 1;
      if (ineligible) {
        counts.ineligible += 1;
        unavailableMap.set(nativeChannel, (unavailableMap.get(nativeChannel) ?? 0) + 1);
      }
      if (unselected) counts.unselected += 1;
      if (connected) counts.connected += 1;
      if (paused) counts.paused += 1;
      if (revoked) counts.revoked += 1;
      if (synced) counts.synced += 1;
      if (partial) counts.partial += 1;
      if (reconciled) counts.reconciled += 1;
      if (qualified) counts.qualified += 1;

      for (const rt of acc.routes) {
        if (rt.status === 'active') {
          if (rt.routeFamily === 'rest') hasRestRoute = true;
          if (rt.routeFamily === 'mcp') hasMcpRoute = true;
          if (rt.scheduleEnabled && !rt.schedulePaused) hasActiveAutoSync = true;
        }
        if (rt.webhookStatus === 'active') activeWebhooks += 1;
        if (rt.webhookStatus === 'paused') pausedWebhooks += 1;
      }

      resources.push({
        canonicalResourceKey: `${family}:${acc.resourceId}`,
        providerFamily: family,
        resourceId: acc.resourceId,
        displayName,
        nameResolved,
        nativeChannel,
        avatarUrl: acc.avatarUrl,
        parentOrgName: acc.parentOrgName,
        primaryConnectionId: acc.primaryConnectionId,
        isQueryable: eligible,
        unavailableReason: ineligible ? (acc.unavailableReason ?? 'Chưa khả dụng trên nền tảng nguồn') : null,
        stage,
        flags: { discovered: true, eligible, ineligible, unselected, connected, paused, revoked, synced, partial, reconciled, qualified },
        routes: acc.routes,
        typedCounts: {
          receipts: acc.receipts,
          quarantined: acc.quarantined,
          conversations: acc.conversations,
          adRecords: acc.adRecords,
        },
        completeness: 'UNKNOWN',
      });
    }

    // Sort: connected/active resources first, then paused/revoked, then unselected, then ineligible; alphabetical within group
    const rank = (r: PortfolioCanonicalResourceView) =>
      r.flags.connected ? 0 : r.flags.paused ? 1 : r.flags.revoked ? 2 : r.flags.unselected ? 3 : 4;
    resources.sort((a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName, 'vi'));

    providers.push({
      providerFamily: family,
      counts,
      activeWebhooks,
      pausedWebhooks,
      hasRestRoute,
      hasMcpRoute,
      hasActiveAutoSync,
      unavailableByChannel: [...unavailableMap.entries()]
        .map(([channel, count]) => ({ channel, count }))
        .sort((a, b) => b.count - a.count || a.channel.localeCompare(b.channel, 'vi')),
      resources,
    });
  }

  return {
    workspaceId,
    generatedAt: new Date().toISOString(),
    completeness: 'UNKNOWN',
    providers,
  };
}
