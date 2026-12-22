import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, MessageSquareText, Plus, RefreshCw, Settings, TrendingUp } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { MetricStrip, type MetricStripItem } from '@/design-system/components';
import { northStart } from '@/providers/north-start';
import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import type { ParentAccountSummary } from './ParentAccountsStrip';
import {
  buildProviderPortfolioGroups,
  buildProviderPortfolioGroupsFromInventory,
  type PortfolioInventoryApiResponse,
  type PortfolioInventoryState,
  type WebhookBindingLite,
} from './provider-portfolio-model';

export function ProviderResourcePortfolio({
  connections,
  revision,
  activeProviderFilter,
  onSelectProviderFilter,
  onManage,
  onAddRoute,
  onAddRouteForResource,
  onInventoryLoaded,
}: {
  readonly connections: readonly ConnectionJobsSummary[];
  readonly revision: number;
  readonly activeProviderFilter?: 'all' | 'pancake' | 'meta' | 'tiktok';
  readonly onSelectProviderFilter?: (provider: 'all' | 'pancake' | 'meta' | 'tiktok') => void;
  readonly onManage: (connectionId: string) => void;
  readonly onAddRoute?: (providerId: string, connectorId?: string) => void;
  readonly onAddRouteForResource?: (providerId: string, resourceId: string, connectorId?: string) => void;
  readonly onInventoryLoaded?: (inventory: PortfolioInventoryApiResponse | null) => void;
}) {
  const [inventory, setInventory] = useState<PortfolioInventoryApiResponse | null>(null);
  const [inventoryState, setInventoryState] = useState<PortfolioInventoryState>('loading');
  const [retrySeq, setRetrySeq] = useState(0);
  const hasSnapshotRef = useRef(false);
  const [accounts, setAccounts] = useState<readonly ParentAccountSummary[]>([]);
  const [webhooks, setWebhooks] = useState<readonly WebhookBindingLite[]>([]);
  const [expandedProvider, setExpandedProvider] = useState<'pancake' | 'meta' | 'tiktok'>('pancake');
  const [webhookPickHint, setWebhookPickHint] = useState(false);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setInventoryState(hasSnapshotRef.current ? 'stale' : 'loading');
    let invFailed = false;
    Promise.all([
      northStart
        .request<PortfolioInventoryApiResponse>('/v1/integrations/portfolio-inventory', {
          signal: controller.signal,
          redirectOnForbidden: false,
        })
        .catch(() => {
          invFailed = true;
          return null;
        }),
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
    ]).then(([invRes, accRes, whRes]) => {
      if (!alive) return;
      const validInv = invRes && Array.isArray(invRes.providers) && invRes.providers.length > 0 ? invRes : null;
      if (validInv) {
        hasSnapshotRef.current = true;
        setInventory(validInv);
        setInventoryState(validInv.partial ? 'partial' : 'authoritative');
        onInventoryLoaded?.(validInv);
      } else if (invFailed) {
        setInventoryState(hasSnapshotRef.current ? 'stale' : 'unavailable');
        if (!hasSnapshotRef.current) onInventoryLoaded?.(null);
      } else {
        setInventory(null);
        setInventoryState('unavailable');
        onInventoryLoaded?.(null);
      }
      setAccounts(accRes.items ?? accRes.accounts ?? []);
      setWebhooks(whRes.items ?? []);
    });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [revision, retrySeq]);

  const groups = useMemo(
    () =>
      inventory
        ? buildProviderPortfolioGroupsFromInventory(
            inventory,
            inventoryState === 'stale' ? 'stale' : inventoryState === 'partial' ? 'partial' : 'authoritative',
          )
        : buildProviderPortfolioGroups(
            connections,
            accounts,
            webhooks,
            inventoryState === 'loading' ? 'loading' : 'unavailable',
          ),
    [inventory, inventoryState, connections, accounts, webhooks],
  );

  if (groups.length === 0) return null;

  const totalConnected = groups.reduce((s, g) => s + g.connected, 0);
  const pancakeConnected = groups.find((g) => g.key === 'pancake')?.connected ?? 0;
  const adAccountsConnected = totalConnected - pancakeConnected;
  const attentionCount = groups.reduce(
    (s, g) => s + g.resources.filter((r) => r.stageTone === 'warning').length,
    0,
  );
  const hasActiveAutoSync = groups.some((g) => g.hasActiveAutoSync);

  const summaryItems: readonly MetricStripItem[] = [
    { key: 'providers', label: 'Nền tảng', value: groups.length, hint: 'Danh mục nguồn hợp nhất' },
    {
      key: 'resources',
      label: 'Tài nguyên kết nối',
      value: totalConnected,
      hint: `${adAccountsConnected} tài khoản · ${pancakeConnected} Page`,
      tone: 'success',
    },
    {
      key: 'attention',
      label: 'Cần xử lý',
      value: attentionCount,
      hint: 'Đối soát, một phần hoặc tạm dừng',
      tone: attentionCount > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'auto-sync',
      label: 'Đồng bộ tự động',
      value: hasActiveAutoSync ? 'Đang chạy' : 'Tạm dừng',
      hint: hasActiveAutoSync ? 'Theo lịch đã phê duyệt' : 'Chờ cấp quyền đồng bộ định kỳ',
      tone: hasActiveAutoSync ? 'success' : 'warning',
    },
  ];

  const activeGroup = groups.find((g) => g.key === expandedProvider) ?? groups[0];

  return (
    <div className="space-y-4" data-testid="provider-resource-portfolio" data-inventory-state={inventoryState}>
      <MetricStrip items={summaryItems} />

      {inventoryState !== 'authoritative' && (
        <div
          data-testid="portfolio-inventory-state-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-950"
        >
          <span>
            {inventoryState === 'loading'
              ? 'Đang tải danh mục khám phá nguồn chính thức từ máy chủ…'
              : inventoryState === 'stale'
                ? 'Đang hiển thị bản chụp danh mục nguồn trước đó trong khi cập nhật lại.'
                : inventoryState === 'partial'
                  ? 'Danh mục nguồn hiện chỉ có dữ liệu một phần; một số tài khoản chưa phản hồi đầy đủ.'
                  : 'Không thể tải danh mục khám phá nguồn chính thức. Số liệu tài nguyên chưa kết nối đang ở trạng thái chưa xác định.'}
          </span>
          {inventoryState !== 'loading' && (
            <button
              type="button"
              onClick={() => setRetrySeq((n) => n + 1)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-50"
            >
              <RefreshCw className="size-3" aria-hidden="true" />
              Tải lại danh mục
            </button>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3" role="tablist" aria-label="Chọn nền tảng kết nối">
        {groups.map((group) => {
          const isSelected = activeGroup?.key === group.key;
          return (
            <button
              key={group.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-testid={`provider-portfolio-card-${group.key}`}
              onClick={() => {
                setExpandedProvider(group.key);
                setWebhookPickHint(false);
                onSelectProviderFilter?.(activeProviderFilter === group.key ? 'all' : group.key);
              }}
              className={`flex items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-left transition-colors ${
                isSelected
                  ? 'border-[#111827]/35 ring-1 ring-[#111827]/10'
                  : 'border-[#E5E7EB] hover:border-[#CBD5E1]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <PlatformLogo platform={group.logo} size="sm" framed className="shrink-0" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#111827]">{group.title}</p>
                  <p className="truncate text-xs text-[#6B7280]">
                    {group.discovered !== null
                      ? `${group.connected}/${group.discovered} ${group.unitLabel} · ${group.stageLabel}`
                      : `${group.connected} ${group.unitLabel} đã kết nối · ${group.stageLabel}`}
                  </p>
                </div>
              </div>
              <ChevronRight
                className={`size-4 shrink-0 transition-transform ${isSelected ? 'rotate-90 text-[#111827]' : 'text-[#9CA3AF]'}`}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>

      {activeGroup && (
        <section
          data-testid={`provider-workspace-panel-${activeGroup.key}`}
          className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[18px] font-semibold tracking-tight text-[#111827]">{activeGroup.title}</h3>
              <p className="mt-0.5 text-[13px] text-[#6B7280]">
                {activeGroup.discovered !== null ? (
                  <>
                    {activeGroup.discovered} {activeGroup.unitLabel} được khám phá
                    {(activeGroup.unselected ?? 0) > 0 ? ` · ${activeGroup.unselected} khả dụng chưa chọn` : ''}
                    {activeGroup.revoked > 0 ? ` · ${activeGroup.revoked} đã thu hồi` : ''}
                  </>
                ) : activeGroup.inventoryState === 'loading' ? (
                  'Đang tải tổng số tài nguyên khám phá…'
                ) : (
                  'Tổng số tài nguyên khám phá chưa khả dụng'
                )}
              </p>
            </div>
            {onAddRoute && (
              <button
                type="button"
                data-testid={`provider-add-route-${activeGroup.key}`}
                onClick={() => onAddRoute(activeGroup.key)}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-[#111827] transition-colors hover:bg-[#F3F4F6]"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Bổ sung tuyến</span>
              </button>
            )}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3.5">
              <p className="text-[13px] text-[#6B7280]">
                {activeGroup.key === 'pancake' ? 'Page đã kết nối' : 'Tài khoản đã kết nối'}
              </p>
              <p className="mt-2 text-[24px] font-semibold leading-none tabular-nums text-[#111827]">
                {activeGroup.connected}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3.5">
              <p className="text-[13px] text-[#6B7280]">
                {activeGroup.discovered === null
                  ? 'Danh mục khám phá'
                  : (activeGroup.ineligible ?? 0) > 0
                    ? 'Chưa khả dụng'
                    : 'Chưa chọn'}
              </p>
              <p className="mt-2 text-[24px] font-semibold leading-none tabular-nums text-[#111827]">
                {activeGroup.discovered === null
                  ? activeGroup.inventoryState === 'loading'
                    ? '…'
                    : 'Chưa xác định'
                  : (activeGroup.ineligible ?? 0) > 0
                    ? activeGroup.ineligible
                    : activeGroup.unselected}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3.5">
              <p className="text-[13px] text-[#6B7280]">
                {activeGroup.key === 'pancake' ? 'Webhook bindings' : 'Tuyến đang hoạt động'}
              </p>
              <p className="mt-2 text-[24px] font-semibold leading-none tabular-nums text-[#111827]">
                {activeGroup.key === 'pancake'
                  ? activeGroup.activeWebhooks
                  : activeGroup.routes.filter((r) => r.tone === 'connected').length}
              </p>
            </div>
          </div>

          <div className="my-5 border-t border-[#E5E7EB]" />

          <div>
            <h4 className="mb-1 text-sm font-semibold text-[#111827]">Phương thức thu thập dữ liệu</h4>
            <ul className="divide-y divide-[#ECEFF3]">
              {activeGroup.routes.map((route) => {
                const isWebhook = route.key === 'webhook';
                return (
                  <li key={route.key} className="flex items-center justify-between gap-4 py-3.5">
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-[#111827]">{route.name}</p>
                      <p className="mt-0.5 text-[13px] text-[#6B7280]">{route.description}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className={`text-[13px] ${route.tone === 'connected' ? 'font-medium text-[#0F8A5F]' : 'font-normal text-[#6B7280]'}`}>
                        {route.statusLabel}
                      </span>
                      <button
                        type="button"
                        title={isWebhook ? 'Chọn từng Page cụ thể để cấu hình Webhook' : `Cấu hình ${route.name}`}
                        aria-label={`Cấu hình ${route.name}`}
                        onClick={() => {
                          if (isWebhook) {
                            setWebhookPickHint(true);
                            return;
                          }
                          setWebhookPickHint(false);
                          onAddRoute?.(route.actionProvider, route.actionConnectorId);
                        }}
                        className="inline-flex size-7 items-center justify-center rounded-md text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827]"
                      >
                        <Settings className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="my-5 border-t border-[#E5E7EB]" />

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-[#111827]">Tài nguyên đã chọn</h4>
              {webhookPickHint && activeGroup.key === 'pancake' && (
                <span className="text-xs font-medium text-[#285BD1]">Chọn một Page bên dưới để mở cấu hình Webhook</span>
              )}
            </div>
            {activeGroup.resources.length === 0 ? (
              <p className="py-4 text-xs text-[#6B7280]">Chưa có tài nguyên nào được kích hoạt.</p>
            ) : (
              <ul className="divide-y divide-[#F1F5F9]">
                {activeGroup.resources.map((res) => (
                  <li key={res.canonicalKey} className="flex items-center justify-between gap-2 py-2.5">
                    <button
                      type="button"
                      disabled={!res.connectionId}
                      onClick={() => {
                        setWebhookPickHint(false);
                        if (res.connectionId) onManage(res.connectionId);
                      }}
                      data-testid={`portfolio-resource-${res.connectionId ?? res.resourceId}`}
                      title={res.resourceId}
                      className={`flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[#F8FAFC] ${
                        webhookPickHint && activeGroup.key === 'pancake' ? 'ring-1 ring-[#285BD1]/25' : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {activeGroup.key === 'pancake' ? (
                          <MessageSquareText className="size-4 shrink-0 text-[#6B7280]" aria-hidden="true" />
                        ) : (
                          <TrendingUp className="size-4 shrink-0 text-[#6B7280]" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-semibold text-[#111827]">{res.name}</p>
                          <p className="mt-0.5 truncate text-[12px] text-[#6B7280]">
                            {res.channel}
                            {res.routeBadges.length > 0 ? ` · ${res.routeBadges.join(' + ')}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] text-[#6B7280]">
                        <span className={res.stageTone === 'success' ? 'font-medium text-[#0F8A5F]' : ''}>
                          {res.stageLabel}
                        </span>
                        <ChevronRight className="size-4 text-[#9CA3AF]" aria-hidden="true" />
                      </span>
                    </button>
                    {res.canAddRoute && onAddRouteForResource && (
                      <button
                        type="button"
                        title={`Bổ sung tuyến cho ${res.name}`}
                        aria-label={`Bổ sung tuyến cho ${res.name}`}
                        data-testid={`resource-add-route-${res.resourceId}`}
                        onClick={() => onAddRouteForResource(activeGroup.key, res.resourceId, res.nextSuggestedConnectorId)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827]"
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span>Tuyến</span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
