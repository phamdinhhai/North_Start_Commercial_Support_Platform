import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, MessageSquareText, Plus, Settings, TrendingUp } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { northStart } from '@/providers/north-start';
import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import type { ParentAccountSummary } from './ParentAccountsStrip';
import {
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers';

interface WebhookBindingLite {
  readonly connectionId: string;
  readonly status: 'active' | 'paused' | 'revoked';
}

interface ProviderRouteRow {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly tone: 'connected' | 'unverified' | 'unconfigured';
  readonly actionProvider: string;
  readonly actionConnectorId?: string;
}

interface ProviderPortfolioGroup {
  readonly key: 'pancake' | 'meta' | 'tiktok';
  readonly title: string;
  readonly subtitle: string;
  readonly logo: string;
  readonly metrics: readonly { readonly label: string; readonly value: number }[];
  readonly routes: readonly ProviderRouteRow[];
  readonly resources: readonly {
    readonly connection: ConnectionJobsSummary;
    readonly name: string;
    readonly channel: string;
    readonly stageLabel: string;
    readonly stageTone: 'reconcile' | 'partial' | 'connected' | 'qualified';
  }[];
}

function classifyQualificationStage(
  conn: ConnectionJobsSummary,
): { readonly label: string; readonly tone: 'reconcile' | 'partial' | 'connected' | 'qualified' } {
  const receipts = conn.delivery?.receiptCount ?? 0;
  const quarantined = conn.delivery?.quarantineCount ?? 0;
  if (conn.status !== 'active') return { label: 'Đã tạm dừng', tone: 'partial' };
  if (quarantined > 0) return { label: 'Đồng bộ một phần', tone: 'partial' };
  if (receipts > 0) return { label: 'Cần đối soát', tone: 'reconcile' };
  return { label: 'Đã kết nối', tone: 'connected' };
}

export function ProviderResourcePortfolio({
  connections,
  revision,
  onManage,
  onAddRoute,
}: {
  readonly connections: readonly ConnectionJobsSummary[];
  readonly revision: number;
  readonly onManage: (connectionId: string) => void;
  readonly onAddRoute?: (providerId: string, connectorId?: string) => void;
}) {
  const [accounts, setAccounts] = useState<readonly ParentAccountSummary[]>([]);
  const [webhooks, setWebhooks] = useState<readonly WebhookBindingLite[]>([]);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    Promise.all([
      northStart
        .request<{ items?: readonly ParentAccountSummary[]; accounts?: readonly ParentAccountSummary[] }>(
          '/v1/integrations/accounts',
          { signal: controller.signal, redirectOnForbidden: false },
        )
        .catch((): { items?: readonly ParentAccountSummary[]; accounts?: readonly ParentAccountSummary[] } => ({ items: [] })),
      northStart
        .request<{ items?: readonly WebhookBindingLite[] }>(
          '/v1/integrations/pancake/webhooks',
          { signal: controller.signal, redirectOnForbidden: false },
        )
        .catch(() => ({ items: [] })),
    ]).then(([accRes, whRes]) => {
      if (!alive) return;
      setAccounts(accRes.items ?? accRes.accounts ?? []);
      setWebhooks(whRes.items ?? []);
    });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [revision]);

  const groups = useMemo<readonly ProviderPortfolioGroup[]>(() => {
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
      const discovered = Math.max(
        pancakeAccs.reduce((mx, a) => Math.max(mx, a.discoveredCount), 0),
        pancakeConns.length,
      );
      const connected = pancakeConns.filter((c) => c.status === 'active').length;
      const unavailable = Math.max(0, discovered - connected);
      const hasRest = pancakeConns.some((c) => c.route === 'pancake-page-api' && c.status === 'active')
        || pancakeAccs.some((a) => a.connectorId === 'pancake-page-token-api');
      const hasMcp = pancakeAccs.some((a) => a.connectorId === 'pancake-remote-mcp')
        || pancakeConns.some((c) => c.route.includes('mcp') && c.status === 'active');
      out.push({
        key: 'pancake',
        title: 'Pancake Chat',
        subtitle: `${discovered} Page được khám phá`,
        logo: 'pancake',
        metrics: [
          { label: 'Page đã kết nối', value: connected },
          { label: 'Chưa khả dụng', value: unavailable },
          { label: 'Webhook bindings', value: activeWebhooks },
        ],
        routes: [
          {
            key: 'rest',
            name: 'REST API',
            description: 'Lịch sử, khách hàng, metadata',
            statusLabel: hasRest ? 'Đã kết nối' : 'Chưa thiết lập',
            tone: hasRest ? 'connected' : 'unconfigured',
            actionProvider: 'pancake',
            actionConnectorId: 'pancake-page-token-api',
          },
          {
            key: 'mcp',
            name: 'Remote MCP',
            description: 'Công cụ đọc bổ sung',
            statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh',
            tone: hasMcp ? 'connected' : 'unverified',
            actionProvider: 'pancake',
            actionConnectorId: 'pancake-remote-mcp',
          },
          {
            key: 'webhook',
            name: 'Webhook',
            description: 'Tiếp nhận sự kiện mới',
            statusLabel: activeWebhooks > 0 ? `Đang bật (${activeWebhooks})` : pausedWebhooks > 0 ? `Tạm dừng (${pausedWebhooks})` : 'Chưa thiết lập',
            tone: activeWebhooks > 0 ? 'connected' : 'unconfigured',
            actionProvider: 'pancake',
          },
          {
            key: 'export',
            name: 'Export / Backup',
            description: 'Đối soát và phục hồi',
            statusLabel: 'Chưa xác minh',
            tone: 'unverified',
            actionProvider: 'pancake',
          },
        ],
        resources: pancakeConns.map((c) => {
          const st = classifyQualificationStage(c);
          return {
            connection: c,
            name: resolveConnectionDisplayName(c),
            channel: resolveConnectionNativeChannel(c),
            stageLabel: st.label,
            stageTone: st.tone,
          };
        }),
      });
    }

    if (metaConns.length > 0 || metaAccs.length > 0) {
      const discovered = Math.max(
        metaAccs.reduce((mx, a) => Math.max(mx, a.discoveredCount), 0),
        metaConns.length,
      );
      const connected = metaConns.filter((c) => c.status === 'active').length;
      const unselected = Math.max(0, discovered - connected);
      const hasDirect = metaAccs.some((a) => a.connectorId !== 'meta-ads-mcp') || (metaAccs.length === 0 && connected > 0);
      const hasMcp = metaAccs.some((a) => a.connectorId === 'meta-ads-mcp');
      out.push({
        key: 'meta',
        title: 'Meta Ads',
        subtitle: `${discovered} tài khoản quảng cáo được khám phá`,
        logo: 'meta-ads',
        metrics: [
          { label: 'Tài khoản đã kết nối', value: connected },
          { label: 'Chưa chọn / Khác', value: unselected },
          { label: 'Tuyến hoạt động', value: (hasDirect ? 1 : 0) + (hasMcp ? 1 : 0) },
        ],
        routes: [
          {
            key: 'meta-graph',
            name: 'Direct Graph API',
            description: 'Chiến dịch, nhóm quảng cáo, quảng cáo & creative',
            statusLabel: hasDirect && connected > 0 ? 'Đã kết nối' : 'Chưa xác minh',
            tone: hasDirect && connected > 0 ? 'connected' : 'unverified',
            actionProvider: 'meta',
            actionConnectorId: 'meta-system-user-api',
          },
          {
            key: 'meta-mcp',
            name: 'Remote MCP',
            description: 'Báo cáo Insights đa cấp & đọc bổ sung',
            statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh',
            tone: hasMcp ? 'connected' : 'unverified',
            actionProvider: 'meta',
            actionConnectorId: 'meta-ads-mcp',
          },
          {
            key: 'meta-csv',
            name: 'Export / CSV đối soát',
            description: 'Đối chiếu số liệu Ads Manager (L5)',
            statusLabel: 'Chưa xác minh',
            tone: 'unverified',
            actionProvider: 'meta',
          },
        ],
        resources: metaConns.map((c) => {
          const st = classifyQualificationStage(c);
          return {
            connection: c,
            name: resolveConnectionDisplayName(c),
            channel: 'Meta Ads · 3 cấp (Campaign / Ad Set / Ad)',
            stageLabel: c.status === 'active' ? 'Cần đối soát' : st.label,
            stageTone: c.status === 'active' ? 'reconcile' : st.tone,
          };
        }),
      });
    }

    if (tiktokConns.length > 0 || tiktokAccs.length > 0) {
      const discovered = Math.max(
        tiktokAccs.reduce((mx, a) => Math.max(mx, a.discoveredCount), 0),
        tiktokConns.length,
      );
      const connected = tiktokConns.filter((c) => c.status === 'active').length;
      const unselected = Math.max(0, discovered - connected);
      const hasDirect = tiktokAccs.some((a) => a.connectorId !== 'tiktok-ads-mcp') || (tiktokAccs.length === 0 && connected > 0);
      const hasMcp = tiktokAccs.some((a) => a.connectorId === 'tiktok-ads-mcp');
      out.push({
        key: 'tiktok',
        title: 'TikTok Ads',
        subtitle: `${discovered} tài khoản quảng cáo được khám phá`,
        logo: 'tiktok-ads',
        metrics: [
          { label: 'Tài khoản đã kết nối', value: connected },
          { label: 'Chưa chọn / Khác', value: unselected },
          { label: 'Tuyến hoạt động', value: (hasDirect ? 1 : 0) + (hasMcp ? 1 : 0) },
        ],
        routes: [
          {
            key: 'tt-api',
            name: 'Direct OAuth v1.3',
            description: 'Chiến dịch, nhóm quảng cáo, quảng cáo & báo cáo',
            statusLabel: hasDirect && connected > 0 ? 'Đã kết nối' : 'Chưa xác minh',
            tone: hasDirect && connected > 0 ? 'connected' : 'unverified',
            actionProvider: 'tiktok',
            actionConnectorId: 'tiktok-ads-oauth',
          },
          {
            key: 'tt-mcp',
            name: 'Remote MCP',
            description: 'Đọc báo cáo tích hợp & danh mục thực thể',
            statusLabel: hasMcp ? 'Đã kết nối' : 'Chưa xác minh',
            tone: hasMcp ? 'connected' : 'unverified',
            actionProvider: 'tiktok',
            actionConnectorId: 'tiktok-ads-mcp',
          },
          {
            key: 'tt-csv',
            name: 'Export / CSV đối soát',
            description: 'Đối chiếu số liệu TikTok Ads Manager (L5)',
            statusLabel: 'Chưa xác minh',
            tone: 'unverified',
            actionProvider: 'tiktok',
          },
        ],
        resources: tiktokConns.map((c) => {
          const st = classifyQualificationStage(c);
          return {
            connection: c,
            name: resolveConnectionDisplayName(c),
            channel: 'TikTok Ads · 3 cấp (Campaign / Ad Group / Ad)',
            stageLabel: c.status === 'active' ? 'Cần đối soát' : st.label,
            stageTone: c.status === 'active' ? 'reconcile' : st.tone,
          };
        }),
      });
    }

    return out;
  }, [connections, accounts, webhooks]);

  if (groups.length === 0) return null;

  return (
    <div className="space-y-4" data-testid="provider-resource-portfolio">
      {groups.map((group) => (
        <section
          key={group.key}
          data-testid={`provider-portfolio-card-${group.key}`}
          className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
            <div className="flex items-center gap-3">
              <PlatformLogo platform={group.logo} size="md" framed />
              <div>
                <h2 className="text-base font-semibold tracking-tight text-foreground">{group.title}</h2>
                <p className="text-xs text-muted-foreground">{group.subtitle}</p>
              </div>
            </div>
            {onAddRoute && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="gap-1 text-xs font-medium text-foreground hover:bg-muted"
                data-testid={`provider-add-route-${group.key}`}
                onClick={() => onAddRoute(group.key)}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Bổ sung tuyến
              </Button>
            )}
          </div>

          <div className="grid gap-3 px-5 pb-5 sm:grid-cols-3">
            {group.metrics.map((metric) => (
              <div key={metric.label} className="rounded-xl border border-border/80 bg-background px-4 py-3">
                <p className="text-xs text-muted-foreground">{metric.label}</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-foreground">{metric.value}</p>
              </div>
            ))}
          </div>

          <div className="border-t border-border/70 px-5 py-4">
            <h3 className="text-xs font-semibold text-foreground">Phương thức thu thập dữ liệu</h3>
            <ul className="mt-2 divide-y divide-border/50">
              {group.routes.map((route) => (
                <li key={route.key} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{route.name}</p>
                    <p className="text-xs text-muted-foreground">{route.description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`text-xs font-medium ${
                        route.tone === 'connected' ? 'text-emerald-700' : 'text-muted-foreground'
                      }`}
                    >
                      {route.statusLabel}
                    </span>
                    <button
                      type="button"
                      title={`Cấu hình ${route.name}`}
                      aria-label={`Cấu hình ${route.name}`}
                      onClick={() => {
                        if (route.key === 'webhook' && group.resources[0]) {
                          onManage(group.resources[0].connection.id);
                        } else if (onAddRoute) {
                          onAddRoute(route.actionProvider, route.actionConnectorId);
                        }
                      }}
                      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Settings className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="border-t border-border/70 px-5 py-4">
            <h3 className="text-xs font-semibold text-foreground">Tài nguyên đã chọn</h3>
            {group.resources.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">Chưa có tài nguyên nào được kích hoạt.</p>
            ) : (
              <ul className="mt-2 divide-y divide-border/50">
                {group.resources.map((res) => (
                  <li key={res.connection.id}>
                    <button
                      type="button"
                      onClick={() => onManage(res.connection.id)}
                      data-testid={`portfolio-resource-${res.connection.id}`}
                      className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-muted/30"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {group.key === 'pancake' ? (
                          <MessageSquareText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <TrendingUp className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">{res.name}</p>
                          <p className="truncate text-xs text-muted-foreground">{res.channel}</p>
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                        {res.stageLabel}
                        <ChevronRight className="size-4" aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
