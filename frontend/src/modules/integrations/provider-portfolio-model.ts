import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import type { ParentAccountSummary } from './ParentAccountsStrip';
import {
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers';

export interface WebhookBindingLite {
  readonly connectionId: string;
  readonly status: 'active' | 'paused' | 'revoked';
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

export interface ProviderPortfolioGroup {
  readonly key: 'pancake' | 'meta' | 'tiktok';
  readonly title: string;
  readonly routeSummary: string;
  readonly unitLabel: string;
  readonly discovered: number;
  readonly connected: number;
  readonly unavailable: number;
  readonly activeWebhooks: number;
  readonly logo: string;
  readonly stageLabel: string;
  readonly stageTone: 'warning' | 'success' | 'info' | 'neutral';
  readonly routes: readonly ProviderRouteRow[];
  readonly resources: readonly {
    readonly connection: ConnectionJobsSummary;
    readonly name: string;
    readonly channel: string;
    readonly stageLabel: string;
    readonly stageTone: 'warning' | 'success' | 'info' | 'neutral';
  }[];
}

function classifyQualificationStage(
  conn: ConnectionJobsSummary,
): { readonly label: string; readonly tone: 'warning' | 'success' | 'info' | 'neutral' } {
  const receipts = conn.delivery?.receiptCount ?? 0;
  const quarantined = conn.delivery?.quarantineCount ?? 0;
  if (conn.status !== 'active') return { label: 'Tạm dừng', tone: 'warning' };
  if (quarantined > 0) return { label: 'Một phần', tone: 'warning' };
  if (receipts > 0) return { label: 'Cần đối soát', tone: 'warning' };
  return { label: 'Đã kết nối', tone: 'success' };
}

function distinctResourceCount(conns: readonly ConnectionJobsSummary[]): number {
  const ids = new Set<string>();
  for (const c of conns) {
    if (c.status !== 'active') continue;
    ids.add(c.pageId?.trim() || c.id);
  }
  return ids.size;
}

export function buildProviderPortfolioGroups(
  connections: readonly ConnectionJobsSummary[],
  accounts: readonly ParentAccountSummary[],
  webhooks: readonly WebhookBindingLite[],
): readonly ProviderPortfolioGroup[] {
  const liveConns = connections.filter((c) => resolveConnectionDataOrigin(c) === 'live');
  const pancakeConns = liveConns.filter((c) => c.provider === 'pancake');
  const metaConns = liveConns.filter((c) => c.provider === 'meta-ads' || c.provider === 'meta-page');
  const tiktokConns = liveConns.filter((c) => c.provider === 'tiktok-ads');

  const pancakeAccs = accounts.filter((a) => a.providerFamily === 'pancake' && a.lifecycleState !== 'REVOKED');
  const metaAccs = accounts.filter((a) => a.providerFamily === 'meta' && a.lifecycleState !== 'REVOKED');
  const tiktokAccs = accounts.filter((a) => a.providerFamily === 'tiktok' && a.lifecycleState !== 'REVOKED');

  const activeWebhooks = webhooks.filter((w) => w.status === 'active').length;
  const pausedWebhooks = webhooks.filter((w) => w.status === 'paused').length;
  const out: ProviderPortfolioGroup[] = [];

  if (pancakeConns.length > 0 || pancakeAccs.length > 0) {
    const connected = distinctResourceCount(pancakeConns);
    const discovered = Math.max(pancakeAccs.reduce((mx, a) => Math.max(mx, a.discoveredCount), 0), connected);
    const unavailable = Math.max(0, discovered - connected);
    const hasRest = pancakeConns.some((c) => c.route === 'pancake-page-api' && c.status === 'active')
      || pancakeAccs.some((a) => a.connectorId === 'pancake-page-token-api');
    const hasMcp = pancakeAccs.some((a) => a.connectorId === 'pancake-remote-mcp')
      || pancakeConns.some((c) => c.route.includes('mcp') && c.status === 'active');
    out.push({
      key: 'pancake',
      title: 'Pancake Chat',
      routeSummary: 'REST · MCP · Webhook',
      unitLabel: 'Page',
      discovered,
      connected,
      unavailable,
      activeWebhooks,
      logo: 'pancake',
      stageLabel: connected > 0 ? 'Cần đối soát' : 'Chưa kết nối',
      stageTone: connected > 0 ? 'warning' : 'neutral',
      routes: [
        { key: 'rest', name: 'REST API', description: 'Lịch sử, khách hàng, metadata', statusLabel: hasRest ? 'Đã kết nối' : 'Chưa thiết lập', tone: hasRest ? 'connected' : 'unconfigured', actionProvider: 'pancake', actionConnectorId: 'pancake-page-token-api' },
        { key: 'mcp', name: 'Remote MCP', description: 'Công cụ đọc bổ sung', statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh', tone: hasMcp ? 'connected' : 'unverified', actionProvider: 'pancake', actionConnectorId: 'pancake-remote-mcp' },
        { key: 'webhook', name: 'Webhook', description: 'Tiếp nhận sự kiện mới', statusLabel: activeWebhooks > 0 ? `Đang bật (${activeWebhooks})` : pausedWebhooks > 0 ? `Tạm dừng (${pausedWebhooks})` : 'Chưa thiết lập', tone: activeWebhooks > 0 ? 'connected' : 'unconfigured', actionProvider: 'pancake' },
        { key: 'export', name: 'Export / Backup', description: 'Đối soát và phục hồi', statusLabel: 'Chưa xác minh', tone: 'unverified', actionProvider: 'pancake' },
      ],
      resources: pancakeConns.map((c, idx) => {
        const st = classifyQualificationStage(c);
        return { connection: c, name: resolveConnectionDisplayName(c, idx), channel: resolveConnectionNativeChannel(c), stageLabel: st.label, stageTone: st.tone };
      }),
    });
  }

  if (metaConns.length > 0 || metaAccs.length > 0) {
    const connected = distinctResourceCount(metaConns);
    const discovered = Math.max(metaAccs.reduce((mx, a) => Math.max(mx, a.discoveredCount), 0), connected);
    const unavailable = Math.max(0, discovered - connected);
    const hasDirect = metaAccs.some((a) => a.connectorId !== 'meta-ads-mcp') || (metaAccs.length === 0 && connected > 0);
    const hasMcp = metaAccs.some((a) => a.connectorId === 'meta-ads-mcp');
    out.push({
      key: 'meta',
      title: 'Meta Ads',
      routeSummary: 'Graph API · MCP',
      unitLabel: 'tài khoản',
      discovered,
      connected,
      unavailable,
      activeWebhooks: 0,
      logo: 'meta-ads',
      stageLabel: connected > 0 ? 'Đồng bộ một phần' : 'Chưa kết nối',
      stageTone: connected > 0 ? 'warning' : 'neutral',
      routes: [
        { key: 'meta-graph', name: 'Direct Graph API', description: 'Chiến dịch, nhóm quảng cáo, quảng cáo & creative', statusLabel: hasDirect && connected > 0 ? 'Đã kết nối' : 'Chưa xác minh', tone: hasDirect && connected > 0 ? 'connected' : 'unverified', actionProvider: 'meta', actionConnectorId: 'meta-system-user-api' },
        { key: 'meta-mcp', name: 'Remote MCP', description: 'Báo cáo Insights đa cấp & đọc bổ sung', statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh', tone: hasMcp ? 'connected' : 'unverified', actionProvider: 'meta', actionConnectorId: 'meta-ads-mcp' },
        { key: 'meta-csv', name: 'Export / CSV đối soát', description: 'Đối chiếu số liệu Ads Manager', statusLabel: 'Chưa xác minh', tone: 'unverified', actionProvider: 'meta' },
      ],
      resources: metaConns.map((c, idx) => {
        const st = classifyQualificationStage(c);
        return { connection: c, name: resolveConnectionDisplayName(c, idx), channel: 'Meta Ads · 3 cấp', stageLabel: c.status === 'active' ? 'Cần đối soát' : st.label, stageTone: c.status === 'active' ? 'warning' : st.tone };
      }),
    });
  }

  if (tiktokConns.length > 0 || tiktokAccs.length > 0) {
    const connected = distinctResourceCount(tiktokConns);
    const discovered = Math.max(tiktokAccs.reduce((mx, a) => Math.max(mx, a.discoveredCount), 0), connected);
    const unavailable = Math.max(0, discovered - connected);
    const hasDirect = tiktokAccs.some((a) => a.connectorId !== 'tiktok-ads-mcp') || (tiktokAccs.length === 0 && connected > 0);
    const hasMcp = tiktokAccs.some((a) => a.connectorId === 'tiktok-ads-mcp');
    out.push({
      key: 'tiktok',
      title: 'TikTok Ads',
      routeSummary: 'Business API · MCP',
      unitLabel: 'tài khoản',
      discovered,
      connected,
      unavailable,
      activeWebhooks: 0,
      logo: 'tiktok-ads',
      stageLabel: connected > 0 ? 'Đồng bộ một phần' : 'Chưa kết nối',
      stageTone: connected > 0 ? 'warning' : 'neutral',
      routes: [
        { key: 'tt-api', name: 'Direct OAuth v1.3', description: 'Chiến dịch, nhóm quảng cáo & báo cáo', statusLabel: hasDirect && connected > 0 ? 'Đã kết nối' : 'Chưa xác minh', tone: hasDirect && connected > 0 ? 'connected' : 'unverified', actionProvider: 'tiktok', actionConnectorId: 'tiktok-ads-oauth' },
        { key: 'tt-mcp', name: 'Remote MCP', description: 'Đọc báo cáo tích hợp & danh mục thực thể', statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh', tone: hasMcp ? 'connected' : 'unverified', actionProvider: 'tiktok', actionConnectorId: 'tiktok-ads-mcp' },
        { key: 'tt-csv', name: 'Export / CSV đối soát', description: 'Đối chiếu số liệu TikTok Ads Manager', statusLabel: 'Chưa xác minh', tone: 'unverified', actionProvider: 'tiktok' },
      ],
      resources: tiktokConns.map((c, idx) => {
        const st = classifyQualificationStage(c);
        return { connection: c, name: resolveConnectionDisplayName(c, idx), channel: 'TikTok Ads · 3 cấp', stageLabel: c.status === 'active' ? 'Cần đối soát' : st.label, stageTone: c.status === 'active' ? 'warning' : st.tone };
      }),
    });
  }

  return out;
}
