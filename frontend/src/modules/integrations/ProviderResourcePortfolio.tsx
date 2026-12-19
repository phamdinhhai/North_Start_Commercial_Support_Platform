import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, MessageSquareText, Plus, Settings, TrendingUp } from 'lucide-react';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { MetricStrip, StatusChip, type MetricStripItem } from '@/design-system/components';
import { northStart } from '@/providers/north-start';
import type { ConnectionJobsSummary } from './ConnectionJobsPanel';
import type { ParentAccountSummary } from './ParentAccountsStrip';
import { buildProviderPortfolioGroups, type WebhookBindingLite } from './provider-portfolio-model';

export function ProviderResourcePortfolio({
  connections,
  revision,
  activeProviderFilter,
  onSelectProviderFilter,
  onManage,
  onAddRoute,
}: {
  readonly connections: readonly ConnectionJobsSummary[];
  readonly revision: number;
  readonly activeProviderFilter?: 'all' | 'pancake' | 'meta' | 'tiktok';
  readonly onSelectProviderFilter?: (provider: 'all' | 'pancake' | 'meta' | 'tiktok') => void;
  readonly onManage: (connectionId: string) => void;
  readonly onAddRoute?: (providerId: string, connectorId?: string) => void;
}) {
  const [accounts, setAccounts] = useState<readonly ParentAccountSummary[]>([]);
  const [webhooks, setWebhooks] = useState<readonly WebhookBindingLite[]>([]);
  const [expandedProvider, setExpandedProvider] = useState<'pancake' | 'meta' | 'tiktok' | null>('pancake');
  const [webhookPickHint, setWebhookPickHint] = useState(false);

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

  const groups = useMemo(
    () => buildProviderPortfolioGroups(connections, accounts, webhooks),
    [connections, accounts, webhooks],
  );

  if (groups.length === 0) return null;

  const totalConnected = groups.reduce((s, g) => s + g.connected, 0);
  const pancakeConnected = groups.find((g) => g.key === 'pancake')?.connected ?? 0;
  const adAccountsConnected = totalConnected - pancakeConnected;
  const attentionCount = groups.reduce(
    (s, g) => s + g.resources.filter((r) => r.stageTone === 'warning').length,
    0,
  );

  const hasActiveAutoSync = connections.some((c) => {
    const s = (c as { readonly schedule?: { readonly enabled?: boolean; readonly paused?: boolean } }).schedule;
    return Boolean(s?.enabled && !s?.paused);
  });
  const summaryItems: readonly MetricStripItem[] = [
    { key: 'providers', label: 'Nền tảng', value: groups.length, hint: 'Nguồn dữ liệu được chọn' },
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
      hint: 'Đối soát hoặc thiếu quyền',
      tone: attentionCount > 0 ? 'warning' : 'neutral',
    },
    {
      key: 'auto-sync',
      label: 'Đồng bộ tự động',
      value: hasActiveAutoSync ? 'Đang chạy' : 'Tạm dừng',
      hint: hasActiveAutoSync ? 'Theo lịch đã phê duyệt' : 'Chờ quyền vận hành (O-SYNC)',
      tone: hasActiveAutoSync ? 'success' : 'warning',
    },
  ];

  const activeGroup = groups.find((g) => g.key === expandedProvider) ?? groups[0];

  return (
    <div className="space-y-4" data-testid="provider-resource-portfolio">
      <MetricStrip items={summaryItems} />

      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map((group) => {
          const isSelected = activeGroup?.key === group.key || activeProviderFilter === group.key;
          return (
            <section
              key={group.key}
              data-testid={`provider-portfolio-card-${group.key}`}
              className={`flex flex-col justify-between rounded-[10px] border bg-card p-4 shadow-[0_1px_2px_rgb(15_36_67/0.04)] transition-colors ${
                isSelected ? 'border-[#285BD1]/60 ring-1 ring-[#285BD1]/15' : 'border-border hover:border-[#C2D0E0]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <PlatformLogo platform={group.logo} size="md" framed />
                    <div className="min-w-0">
                      <h2 className="truncate text-[15px] font-bold tracking-tight text-[#18273A]">{group.title}</h2>
                      <p className="text-xs text-[#52657A]">{group.routeSummary}</p>
                    </div>
                  </div>
                  {onAddRoute && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-2 text-xs font-medium text-[#285BD1] hover:bg-[#E7EFFF]"
                      data-testid={`provider-add-route-${group.key}`}
                      onClick={() => onAddRoute(group.key)}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      Bổ sung tuyến
                    </Button>
                  )}
                </div>

                <div className="mt-4 flex items-baseline gap-2">
                  <span className="text-[22px] font-bold tracking-tight tabular-nums text-[#18273A]">
                    {group.connected} / {group.discovered} {group.unitLabel}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusChip label={group.stageLabel} tone={group.stageTone} />
                  {group.unavailable > 0 && (
                    <span className="text-xs text-[#52657A]">{group.unavailable} chưa chọn/khả dụng</span>
                  )}
                </div>

                <div className="mt-3.5 border-t border-[#E8EDF3] pt-2.5 text-xs">
                  <span className="text-[#52657A]">Độ phủ nguồn: </span>
                  <strong className="font-semibold text-[#18273A]">Chưa xác định</strong>
                </div>
              </div>

              <div className="mt-3.5 flex items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs font-semibold text-[#24364E]"
                  onClick={() => {
                    setExpandedProvider(group.key);
                    onSelectProviderFilter?.(activeProviderFilter === group.key ? 'all' : group.key);
                  }}
                >
                  <span>Quản lý tài nguyên</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Button>
                <button
                  type="button"
                  onClick={() => setExpandedProvider(expandedProvider === group.key ? null : group.key)}
                  aria-expanded={expandedProvider === group.key}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#52657A] hover:bg-[#F0F4F8] hover:text-[#18273A]"
                >
                  <span>Tuyến</span>
                  <ChevronDown className={`size-3.5 transition-transform ${expandedProvider === group.key ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
              </div>

              <span className="sr-only">
                {group.routes.map((r) => r.name).join(' · ')} · Tài nguyên đã chọn
              </span>
            </section>
          );
        })}
      </div>

      {activeGroup && (
        <section
          data-testid={`provider-workspace-panel-${activeGroup.key}`}
          className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgb(15_36_67/0.04)] sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[17px] font-bold tracking-tight text-[#111827]">{activeGroup.title}</h3>
              <p className="mt-0.5 text-[13px] text-[#6B7280]">
                {activeGroup.discovered} {activeGroup.unitLabel} được khám phá
              </p>
            </div>
            {onAddRoute && (
              <button
                type="button"
                onClick={() => onAddRoute(activeGroup.key)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium text-[#111827] transition-colors hover:bg-[#F3F4F6] hover:text-[#285BD1]"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Bổ sung tuyến</span>
              </button>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
              <p className="text-xs text-[#6B7280]">
                {activeGroup.key === 'pancake' ? 'Page đã kết nối' : 'Tài khoản đã kết nối'}
              </p>
              <p className="mt-1.5 text-[22px] font-bold leading-none tabular-nums text-[#111827]">
                {activeGroup.connected}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
              <p className="text-xs text-[#6B7280]">Chưa khả dụng</p>
              <p className="mt-1.5 text-[22px] font-bold leading-none tabular-nums text-[#111827]">
                {activeGroup.unavailable}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
              <p className="text-xs text-[#6B7280]">
                {activeGroup.key === 'pancake' ? 'Webhook bindings' : 'Tuyến đang hoạt động'}
              </p>
              <p className="mt-1.5 text-[22px] font-bold leading-none tabular-nums text-[#111827]">
                {activeGroup.key === 'pancake'
                  ? activeGroup.activeWebhooks
                  : activeGroup.routes.filter((r) => r.tone === 'connected').length}
              </p>
            </div>
          </div>

          <div className="my-5 border-t border-[#E5E7EB]" />

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-6">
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
                        <span
                          className={`text-xs ${
                            route.tone === 'connected' ? 'font-medium text-[#0F8A5F]' : 'font-normal text-[#6B7280]'
                          }`}
                        >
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

            <div className="border-t border-[#ECEFF3] pt-5 lg:col-span-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-[#111827]">Tài nguyên đã chọn</h4>
                {webhookPickHint && activeGroup.key === 'pancake' && (
                  <span className="text-xs font-medium text-[#285BD1]">
                    Chọn một Page bên dưới để mở cấu hình Webhook
                  </span>
                )}
              </div>
              {activeGroup.resources.length === 0 ? (
                <p className="py-4 text-xs text-[#6B7280]">Chưa có tài nguyên nào được kích hoạt.</p>
              ) : (
                <ul className="max-h-[300px] divide-y divide-[#F1F5F9] overflow-y-auto pr-1">
                  {activeGroup.resources.map((res) => (
                    <li key={res.connection.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setWebhookPickHint(false);
                          onManage(res.connection.id);
                        }}
                        data-testid={`portfolio-resource-${res.connection.id}`}
                        title={res.connection.pageId}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-[#F8FAFC] ${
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
                            <p className="mt-0.5 truncate text-[13px] text-[#6B7280]">{res.channel}</p>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[#6B7280]">
                          <span className={res.stageTone === 'success' ? 'font-medium text-[#0F8A5F]' : ''}>
                            {res.stageLabel}
                          </span>
                          <ChevronRight className="size-4 text-[#9CA3AF]" aria-hidden="true" />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
