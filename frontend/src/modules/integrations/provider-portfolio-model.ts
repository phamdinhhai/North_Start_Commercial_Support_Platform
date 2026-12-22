import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import type { ParentAccountSummary } from './ParentAccountsStrip';
import {
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers.ts';

export interface WebhookBindingLite {
  readonly connectionId: string;
  readonly status: 'active' | 'paused' | 'revoked';
}

export interface PortfolioInventoryRoute {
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

export interface PortfolioInventoryResource {
  readonly canonicalResourceKey: string;
  readonly providerFamily: string;
  readonly resourceId: string;
  readonly displayName: string;
  readonly nameResolved: boolean;
  readonly nativeChannel: string;
  readonly avatarUrl: string | null;
  readonly primaryConnectionId: string | null;
  readonly isQueryable: boolean;
  readonly unavailableReason: string | null;
  readonly stage: 'qualified' | 'reconciled' | 'synced' | 'partial' | 'connected' | 'paused' | 'revoked' | 'unselected' | 'ineligible';
  readonly routes: readonly PortfolioInventoryRoute[];
  readonly typedCounts: {
    readonly receipts: number;
    readonly quarantined: number;
    readonly conversations: number | null;
    readonly adRecords: number | null;
  };
}

export interface PortfolioInventoryProvider {
  readonly providerFamily: 'pancake' | 'meta' | 'tiktok' | string;
  readonly counts: {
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
  };
  readonly activeWebhooks: number;
  readonly pausedWebhooks: number;
  readonly hasRestRoute: boolean;
  readonly hasMcpRoute: boolean;
  readonly hasActiveAutoSync: boolean;
  readonly unavailableByChannel: readonly { readonly channel: string; readonly count: number }[];
  readonly resources: readonly PortfolioInventoryResource[];
}

export type PortfolioInventoryState = 'loading' | 'authoritative' | 'partial' | 'stale' | 'unavailable';

export interface PortfolioInventoryApiResponse {
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly completeness: 'UNKNOWN' | 'PARTIAL' | 'COMPLETE' | string;
  readonly partial?: boolean;
  readonly providers: readonly PortfolioInventoryProvider[];
}

export interface ProviderRouteRow {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly tone: 'connected' | 'unverified' | 'unconfigured';
  readonly actionProvider: string;
  readonly actionConnectorId?: string;
}

export type OperationalConnectionState =
  | 'CONNECTED'
  | 'AUTHENTICATED'
  | 'INITIAL_SYNC_COMPLETE'
  | 'PARTIAL_DATA'
  | 'SOURCE_RECONCILED'
  | 'RECURRING_SYNC_QUALIFIED'
  | 'REAUTHORIZATION_REQUIRED';

export function resolveOperationalConnectionState(res: PortfolioInventoryResource): OperationalConnectionState {
  const routes = res.routes ?? [];
  if (res.stage === 'revoked' || routes.some((r) => r.credentialState === 'revoked' || r.lastSyncState === 'REAUTHORIZATION_REQUIRED')) {
    return 'REAUTHORIZATION_REQUIRED';
  }
  if (res.stage === 'qualified' && routes.some((r) => r.scheduleEnabled && !r.schedulePaused)) {
    return 'RECURRING_SYNC_QUALIFIED';
  }
  if (res.stage === 'reconciled' || res.stage === 'qualified') return 'SOURCE_RECONCILED';
  if (res.stage === 'partial' || routes.some((r) => r.lastSyncState === 'PARTIAL' || r.lastSyncState === 'RETRY_SCHEDULED')) {
    return 'PARTIAL_DATA';
  }
  if (res.stage === 'synced' || routes.some((r) => r.lastSyncState === 'COMPLETED')) {
    return 'INITIAL_SYNC_COMPLETE';
  }
  if (routes.some((r) => r.credentialState === 'active')) return 'AUTHENTICATED';
  return 'CONNECTED';
}

export interface ProviderPortfolioResourceItem {
  readonly canonicalKey: string;
  readonly resourceId: string;
  readonly connectionId: string | null;
  readonly name: string;
  readonly nameResolved: boolean;
  readonly channel: string;
  readonly operationalState?: OperationalConnectionState;
  readonly stageLabel: string;
  readonly stageTone: 'warning' | 'success' | 'info' | 'neutral';
  readonly routeBadges: readonly string[];
  readonly canAddRoute: boolean;
  readonly nextSuggestedConnectorId?: string;
}

export interface ProviderPortfolioGroup {
  readonly key: 'pancake' | 'meta' | 'tiktok';
  readonly title: string;
  readonly routeSummary: string;
  readonly unitLabel: string;
  readonly inventoryState: PortfolioInventoryState;
  readonly inventoryGeneratedAt?: string | null;
  readonly discovered: number | null;
  readonly eligible: number | null;
  readonly ineligible: number | null;
  readonly unselected: number | null;
  readonly connected: number;
  readonly paused: number;
  readonly revoked: number;
  readonly synced: number;
  readonly partial: number;
  readonly reconciled: number;
  readonly qualified: number;
  readonly unavailable: number;
  readonly activeWebhooks: number;
  readonly hasActiveAutoSync: boolean;
  readonly logo: string;
  readonly stageLabel: string;
  readonly stageTone: 'warning' | 'success' | 'info' | 'neutral';
  readonly unavailableByChannel: readonly { readonly channel: string; readonly count: number }[];
  readonly routes: readonly ProviderRouteRow[];
  readonly resources: readonly ProviderPortfolioResourceItem[];
}

const STAGE_UI: Readonly<Record<string, { readonly label: string; readonly tone: 'warning' | 'success' | 'info' | 'neutral' }>> = {
  qualified: { label: 'Đạt chuẩn', tone: 'success' },
  reconciled: { label: 'Đã đối soát', tone: 'success' },
  synced: { label: 'Đã đồng bộ · Cần đối soát', tone: 'info' },
  partial: { label: 'Một phần', tone: 'warning' },
  connected: { label: 'Đã kết nối', tone: 'success' },
  paused: { label: 'Tạm dừng', tone: 'warning' },
  revoked: { label: 'Đã thu hồi', tone: 'neutral' },
  unselected: { label: 'Chưa chọn', tone: 'neutral' },
  ineligible: { label: 'Chưa khả dụng', tone: 'neutral' },
};

const ROUTE_LABEL: Readonly<Record<string, string>> = {
  rest: 'REST',
  mcp: 'MCP',
  webhook: 'Webhook',
  export: 'Export',
};

function providerMeta(key: 'pancake' | 'meta' | 'tiktok') {
  if (key === 'pancake') {
    return { title: 'Pancake Chat', routeSummary: 'REST · MCP · Webhook', unitLabel: 'Page', logo: 'pancake' };
  }
  if (key === 'meta') {
    return { title: 'Meta Ads', routeSummary: 'Graph API · MCP', unitLabel: 'tài khoản', logo: 'meta-ads' };
  }
  return { title: 'TikTok Ads', routeSummary: 'Business API · MCP', unitLabel: 'tài khoản', logo: 'tiktok-ads' };
}

function buildRoutesForProvider(
  key: 'pancake' | 'meta' | 'tiktok',
  hasRest: boolean,
  hasMcp: boolean,
  activeWebhooks: number,
  pausedWebhooks: number,
): readonly ProviderRouteRow[] {
  if (key === 'pancake') {
    return [
      { key: 'rest', name: 'REST API', description: 'Lịch sử, khách hàng, metadata', statusLabel: hasRest ? 'Đã kết nối' : 'Chưa thiết lập', tone: hasRest ? 'connected' : 'unconfigured', actionProvider: 'pancake', actionConnectorId: 'pancake-page-token-api' },
      { key: 'mcp', name: 'Remote MCP', description: 'Công cụ đọc bổ sung', statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh', tone: hasMcp ? 'connected' : 'unverified', actionProvider: 'pancake', actionConnectorId: 'pancake-remote-mcp' },
      { key: 'webhook', name: 'Webhook', description: 'Tiếp nhận sự kiện mới', statusLabel: activeWebhooks > 0 ? `Đang bật (${activeWebhooks})` : pausedWebhooks > 0 ? `Tạm dừng (${pausedWebhooks})` : 'Chưa thiết lập', tone: activeWebhooks > 0 ? 'connected' : 'unconfigured', actionProvider: 'pancake' },
      { key: 'export', name: 'Export / Backup', description: 'Đối soát và phục hồi', statusLabel: 'Chưa xác minh', tone: 'unverified', actionProvider: 'pancake' },
    ];
  }
  if (key === 'meta') {
    return [
      { key: 'meta-graph', name: 'Direct Graph API', description: 'Chiến dịch, nhóm quảng cáo, quảng cáo & creative', statusLabel: hasRest ? 'Đã kết nối' : 'Chưa xác minh', tone: hasRest ? 'connected' : 'unverified', actionProvider: 'meta', actionConnectorId: 'meta-system-user-token' },
      { key: 'meta-mcp', name: 'Remote MCP', description: 'Báo cáo Insights đa cấp & đọc bổ sung', statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh', tone: hasMcp ? 'connected' : 'unverified', actionProvider: 'meta', actionConnectorId: 'meta-ads-mcp' },
      { key: 'meta-csv', name: 'Export / CSV đối soát', description: 'Đối chiếu số liệu Ads Manager', statusLabel: 'Chưa xác minh', tone: 'unverified', actionProvider: 'meta' },
    ];
  }
  return [
    { key: 'tt-api', name: 'Direct OAuth v1.3', description: 'Chiến dịch, nhóm quảng cáo & báo cáo', statusLabel: hasRest ? 'Đã kết nối' : 'Chưa xác minh', tone: hasRest ? 'connected' : 'unverified', actionProvider: 'tiktok', actionConnectorId: 'tiktok-ads-oauth' },
    { key: 'tt-mcp', name: 'Remote MCP', description: 'Đọc báo cáo tích hợp & danh mục thực thể', statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh', tone: hasMcp ? 'connected' : 'unverified', actionProvider: 'tiktok', actionConnectorId: 'tiktok-ads-mcp' },
    { key: 'tt-csv', name: 'Export / CSV đối soát', description: 'Đối chiếu số liệu TikTok Ads Manager', statusLabel: 'Chưa xác minh', tone: 'unverified', actionProvider: 'tiktok' },
  ];
}

function nextRouteConnector(key: 'pancake' | 'meta' | 'tiktok', routeFamilies: ReadonlySet<string>): string | undefined {
  if (key === 'pancake') return routeFamilies.has('mcp') ? 'pancake-page-token-api' : 'pancake-remote-mcp';
  if (key === 'meta') return routeFamilies.has('mcp') ? 'meta-system-user-token' : 'meta-ads-mcp';
  return routeFamilies.has('mcp') ? 'tiktok-ads-oauth' : 'tiktok-ads-mcp';
}

/** Authoritative backend-driven canonical portfolio projection (distinct union + 10-stage counts + native names). */
export function buildProviderPortfolioGroupsFromInventory(
  inventory: PortfolioInventoryApiResponse,
  state: 'authoritative' | 'partial' | 'stale' = inventory.partial ? 'partial' : 'authoritative',
): readonly ProviderPortfolioGroup[] {
  const out: ProviderPortfolioGroup[] = [];
  for (const p of inventory.providers) {
    if (p.providerFamily !== 'pancake' && p.providerFamily !== 'meta' && p.providerFamily !== 'tiktok') continue;
    const key = p.providerFamily;
    const meta = providerMeta(key);
    const c = p.counts;
    const stageLabel = c.qualified > 0 && c.qualified === c.connected
      ? 'Đạt chuẩn'
      : c.reconciled > 0 && c.reconciled === c.connected
        ? 'Đã đối soát'
        : c.partial > 0
          ? 'Đồng bộ một phần'
          : c.connected > 0
            ? 'Cần đối soát'
            : 'Chưa kết nối';
    const stageTone: 'warning' | 'success' | 'info' | 'neutral' =
      c.qualified > 0 && c.qualified === c.connected ? 'success' : c.connected > 0 ? 'warning' : 'neutral';

    const selectedOrActive = p.resources.filter((r) => r.stage !== 'unselected' && r.stage !== 'ineligible');
    out.push({
      key,
      ...meta,
      inventoryState: state,
      inventoryGeneratedAt: inventory.generatedAt ?? null,
      discovered: c.discovered,
      eligible: c.eligible,
      ineligible: c.ineligible,
      unselected: c.unselected,
      connected: c.connected,
      paused: c.paused,
      revoked: c.revoked,
      synced: c.synced,
      partial: c.partial,
      reconciled: c.reconciled,
      qualified: c.qualified,
      unavailable: c.ineligible,
      activeWebhooks: p.activeWebhooks,
      hasActiveAutoSync: p.hasActiveAutoSync,
      stageLabel,
      stageTone,
      unavailableByChannel: p.unavailableByChannel,
      routes: buildRoutesForProvider(key, p.hasRestRoute, p.hasMcpRoute, p.activeWebhooks, p.pausedWebhooks),
      resources: selectedOrActive.map((res) => {
        const st = STAGE_UI[res.stage] ?? { label: 'Cần đối soát', tone: 'warning' as const };
        const opState = resolveOperationalConnectionState(res);
        const activeFamilies = new Set<string>(res.routes.filter((rt) => rt.status === 'active').map((rt) => rt.routeFamily));
        const badges = [...activeFamilies].map((f) => ROUTE_LABEL[f] ?? f.toUpperCase());
        if (res.routes.some((rt) => rt.webhookStatus === 'active')) badges.push('Webhook');
        return {
          canonicalKey: res.canonicalResourceKey,
          resourceId: res.resourceId,
          connectionId: res.primaryConnectionId,
          name: res.nameResolved ? res.displayName : `${meta.unitLabel} · ${res.resourceId.slice(-6)}`,
          nameResolved: res.nameResolved,
          channel: res.nativeChannel,
          operationalState: opState,
          stageLabel: st.label,
          stageTone: st.tone,
          routeBadges: badges,
          canAddRoute: Boolean(res.primaryConnectionId),
          nextSuggestedConnectorId: nextRouteConnector(key, activeFamilies),
        };
      }),
    });
  }
  return out;
}

/**
 * Explicit non-authoritative fallback while `/v1/integrations/portfolio-inventory` is loading or unavailable.
 * NEVER fabricates `discovered = connected` or `eligible = discovered` (leaves denominators `null`).
 */
export function buildProviderPortfolioGroups(
  connections: readonly ConnectionJobsSummary[],
  accounts: readonly ParentAccountSummary[],
  webhooks: readonly WebhookBindingLite[],
  state: 'loading' | 'unavailable' = 'unavailable',
): readonly ProviderPortfolioGroup[] {
  const liveConns = connections.filter((c) => resolveConnectionDataOrigin(c) === 'live');
  const activeWebhooks = webhooks.filter((w) => w.status === 'active').length;
  const pausedWebhooks = webhooks.filter((w) => w.status === 'paused').length;
  const buckets: readonly { readonly key: 'pancake' | 'meta' | 'tiktok'; readonly matchConn: (c: ConnectionJobsSummary) => boolean }[] = [
    { key: 'pancake', matchConn: (c) => c.provider === 'pancake' },
    { key: 'meta', matchConn: (c) => c.provider === 'meta-ads' || c.provider === 'meta-page' },
    { key: 'tiktok', matchConn: (c) => c.provider === 'tiktok-ads' },
  ];

  const out: ProviderPortfolioGroup[] = [];
  for (const b of buckets) {
    const conns = liveConns.filter(b.matchConn);
    const accs = accounts.filter((a) => a.providerFamily === b.key && a.lifecycleState !== 'REVOKED');
    if (conns.length === 0 && accs.length === 0) continue;

    // Deduplicate by canonical resourceId so multi-route connections never create duplicate resource rows
    const byRes = new Map<string, ConnectionJobsSummary[]>();
    for (const c of conns) {
      const rid = b.key === 'meta' && /^\d+$/.test(c.pageId.trim()) ? `act_${c.pageId.trim()}` : c.pageId.trim() || c.id;
      const list = byRes.get(rid) ?? [];
      list.push(c);
      byRes.set(rid, list);
    }

    const connected = [...byRes.values()].filter((list) => list.some((c) => c.status === 'active')).length;
    const revoked = [...byRes.values()].filter((list) => list.every((c) => c.status === 'revoked')).length;
    const hasRest = conns.some((c) => !c.route.includes('mcp') && c.status === 'active') || accs.some((a) => !a.connectorId.includes('mcp'));
    const hasMcp = conns.some((c) => c.route.includes('mcp') && c.status === 'active') || accs.some((a) => a.connectorId.includes('mcp'));
    const meta = providerMeta(b.key);

    out.push({
      key: b.key,
      ...meta,
      inventoryState: state,
      inventoryGeneratedAt: null,
      discovered: null,
      eligible: null,
      ineligible: null,
      unselected: null,
      connected,
      paused: 0,
      revoked,
      synced: 0,
      partial: 0,
      reconciled: 0,
      qualified: 0,
      unavailable: 0,
      activeWebhooks: b.key === 'pancake' ? activeWebhooks : 0,
      hasActiveAutoSync: false,
      stageLabel: state === 'loading' ? 'Đang tải danh mục…' : connected > 0 ? 'Chưa tải danh mục nguồn' : 'Chưa kết nối',
      stageTone: state === 'loading' ? 'info' : connected > 0 ? 'warning' : 'neutral',
      unavailableByChannel: [],
      routes: buildRoutesForProvider(b.key, hasRest, hasMcp, b.key === 'pancake' ? activeWebhooks : 0, b.key === 'pancake' ? pausedWebhooks : 0),
      resources: [...byRes.entries()].map(([rid, list], idx) => {
        const primary = list.find((c) => c.status === 'active') ?? list[0]!;
        const fams = new Set(list.filter((c) => c.status === 'active').map((c) => (c.route.includes('mcp') ? 'mcp' : 'rest')));
        const name = resolveConnectionDisplayName(primary, idx);
        const nameResolved = Boolean(primary.resourceName?.trim() || primary.displayName?.trim() || primary.pageName?.trim());
        return {
          canonicalKey: `${b.key}:${rid}`,
          resourceId: rid,
          connectionId: primary.id,
          name,
          nameResolved,
          channel: resolveConnectionNativeChannel(primary),
          operationalState: primary.status === 'active' ? 'CONNECTED' : 'REAUTHORIZATION_REQUIRED',
          stageLabel: primary.status === 'active' ? 'Cần đối soát' : 'Đã thu hồi',
          stageTone: primary.status === 'active' ? 'warning' : 'neutral',
          routeBadges: [...fams].map((f) => ROUTE_LABEL[f] ?? f.toUpperCase()),
          canAddRoute: primary.status === 'active',
          nextSuggestedConnectorId: nextRouteConnector(b.key, fams),
        };
      }),
    });
  }
  return out;
}
