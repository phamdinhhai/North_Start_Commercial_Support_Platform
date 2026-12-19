import { useMemo, useState } from 'react';
import { Building2, CheckCircle2, ChevronLeft, ChevronRight, Lock, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatNativeChannelLabel, formatResourceCapabilities, summarizeResourceEligibility } from './integration-onboarding-helpers';

export { formatResourceCapabilities };

export interface SelectableExternalResource {
  readonly resourceId: string; readonly displayName: string; readonly resourceType?: string; readonly nativeChannel?: string | null;
  readonly subtitle?: string; readonly parentOrgName?: string | null; readonly currency?: string | null; readonly timezone?: string | null;
  readonly status?: string | null; readonly isQueryable?: boolean; readonly unavailableReason?: string | null;
  readonly capabilities?: readonly string[]; readonly alreadyBound?: boolean; readonly connectionId?: string | null;
}

export interface MultiResourcePickerProps {
  readonly resources: readonly SelectableExternalResource[]; readonly selectedIds: readonly string[];
  readonly onChangeSelected: (nextIds: readonly string[]) => void; readonly disabled?: boolean; readonly loading?: boolean;
  readonly onRetryDiscovery?: () => void; readonly retryingDiscovery?: boolean; readonly emptyMessage?: string; readonly ariaLabel?: string;
}

const PAGE_SIZE = 20;

export function MultiResourcePicker({
  resources, selectedIds, onChangeSelected, disabled = false, loading = false,
  onRetryDiscovery, retryingDiscovery = false,
  emptyMessage = 'Chưa tìm thấy nguồn dữ liệu khả dụng từ tài khoản này.',
  ariaLabel = 'Danh sách nguồn dữ liệu được cấp quyền',
}: MultiResourcePickerProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'eligible' | 'unavailable'>('all');
  const [page, setPage] = useState(0);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const eligibleResources = useMemo(() => resources.filter((r) => r.isQueryable !== false), [resources]);
  const eligibilityBreakdown = useMemo(() => summarizeResourceEligibility(resources), [resources]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return resources.filter((r) => {
      if (statusFilter === 'eligible' && r.isQueryable === false) return false;
      if (statusFilter === 'unavailable' && r.isQueryable !== false) return false;
      if (!q) return true;
      const ch = r.nativeChannel ? formatNativeChannelLabel(r.nativeChannel).toLowerCase() : '';
      return r.displayName.toLowerCase().includes(q) || r.resourceId.toLowerCase().includes(q)
        || (r.parentOrgName ?? '').toLowerCase().includes(q) || (r.subtitle ?? '').toLowerCase().includes(q)
        || (r.currency ?? '').toLowerCase().includes(q) || ch.includes(q) || (r.status ?? '').toLowerCase().includes(q);
    });
  }, [resources, query, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = useMemo(() => filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE), [filtered, safePage]);

  const grouped = useMemo(() => {
    if (!pageItems.some((r) => Boolean(r.parentOrgName?.trim()))) return [{ groupName: null as string | null, items: pageItems }];
    const map = new Map<string, SelectableExternalResource[]>();
    for (const item of pageItems) {
      const key = item.parentOrgName?.trim() || 'Nguồn trực tiếp';
      const bucket = map.get(key) ?? [];
      bucket.push(item);
      map.set(key, bucket);
    }
    return [...map.entries()].map(([groupName, items]) => ({ groupName, items }));
  }, [pageItems]);

  const filteredEligible = useMemo(() => filtered.filter((r) => r.isQueryable !== false), [filtered]);

  function toggleOne(resource: SelectableExternalResource) {
    if (disabled || resource.isQueryable === false) return;
    onChangeSelected(selectedSet.has(resource.resourceId)
      ? selectedIds.filter((item) => item !== resource.resourceId)
      : [...selectedIds, resource.resourceId]);
  }

  function selectAllEligible() {
    if (disabled || filteredEligible.length === 0) return;
    const next = new Set(selectedIds);
    for (const item of filteredEligible) next.add(item.resourceId);
    onChangeSelected([...next]);
  }

  if (loading) return <p className="text-xs text-muted-foreground">Đang tải danh sách nguồn dữ liệu được cấp quyền…</p>;

  if (resources.length === 0) {
    return (
      <div className="space-y-2.5 rounded-lg border border-dashed bg-muted/20 p-3 text-xs" data-testid="multi-resource-empty">
        <p className="text-muted-foreground">{emptyMessage}</p>
        {onRetryDiscovery && (
          <Button type="button" size="sm" variant="outline" disabled={disabled || retryingDiscovery} onClick={onRetryDiscovery} data-testid="retry-discovery-btn">
            <RefreshCw className={`mr-1.5 size-3.5 ${retryingDiscovery ? 'animate-spin' : ''}`} aria-hidden="true" />
            {retryingDiscovery ? 'Đang tải lại danh sách…' : 'Thử khám phá lại'}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5" data-testid="multi-resource-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          Đã chọn <strong className="text-foreground">{selectedIds.length}</strong> / {eligibleResources.length} nguồn đủ điều kiện
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled || filteredEligible.length === 0} onClick={selectAllEligible} data-testid="multi-resource-select-all">
            Chọn tất cả đủ điều kiện
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled || selectedIds.length === 0} onClick={() => onChangeSelected([])} data-testid="multi-resource-clear-all">
            Bỏ chọn tất cả
          </Button>
          {onRetryDiscovery && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled || retryingDiscovery} onClick={onRetryDiscovery} data-testid="retry-discovery-btn">
              <RefreshCw className={`mr-1 size-3 ${retryingDiscovery ? 'animate-spin' : ''}`} aria-hidden="true" />Làm mới
            </Button>
          )}
        </div>
      </div>

      {eligibilityBreakdown.unavailableCount > 0 && (
        <div className="rounded-lg border border-amber-200/90 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950" data-testid="resource-eligibility-summary">
          <p className="font-medium">{eligibilityBreakdown.summaryText}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search" value={query} disabled={disabled}
            onChange={(e) => { setQuery(e.target.value); setPage(0); }}
            placeholder="Tìm theo tên, kênh, tổ chức hoặc mã nguồn…" className="h-8 pl-8 text-xs" data-testid="multi-resource-search"
          />
        </div>
        {eligibilityBreakdown.unavailableCount > 0 && (
          <div className="inline-flex rounded-md border border-border bg-muted/30 p-0.5 text-[11px]" role="group" aria-label="Lọc trạng thái nguồn">
            {([['all', `Tất cả (${resources.length})`], ['eligible', `Khả dụng (${eligibleResources.length})`], ['unavailable', `Chưa khả dụng (${eligibilityBreakdown.unavailableCount})`]] as const).map(([key, label]) => (
              <button key={key} type="button" onClick={() => { setStatusFilter(key); setPage(0); }} aria-pressed={statusFilter === key} className={`rounded px-2 py-1 font-medium ${statusFilter === key ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'}`}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="max-h-72 space-y-2.5 overflow-y-auto pr-0.5" role="group" aria-label={ariaLabel}>
        {grouped.map(({ groupName, items }) => (
          <div key={groupName ?? '__flat__'} className="space-y-1.5">
            {groupName && (
              <p className="flex items-center gap-1.5 px-1 text-[11px] font-semibold text-muted-foreground">
                <Building2 className="size-3" aria-hidden="true" />{groupName} ({items.length})
              </p>
            )}
            {items.map((resource) => {
              const queryable = resource.isQueryable !== false;
              const checked = selectedSet.has(resource.resourceId);
              const caps = formatResourceCapabilities(resource.capabilities, resource.resourceType);
              const metaParts = [resource.currency, resource.timezone, resource.subtitle].filter(Boolean);
              return (
                <label
                  key={resource.resourceId}
                  data-testid={`resource-option-${resource.resourceId}`}
                  className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                    !queryable ? 'cursor-not-allowed border-border/60 bg-muted/35 opacity-75' : checked ? 'cursor-pointer border-primary bg-primary/5' : 'cursor-pointer bg-background hover:border-primary/50'
                  }`}
                >
                  <input
                    type="checkbox" checked={checked} disabled={disabled || !queryable}
                    onChange={() => toggleOne(resource)} data-testid={`resource-checkbox-${resource.resourceId}`}
                    className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary"
                  />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium text-foreground">{resource.displayName}</span>
                      {resource.nativeChannel && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                          {formatNativeChannelLabel(resource.nativeChannel)}
                        </span>
                      )}
                      {resource.alreadyBound && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                          <CheckCircle2 className="size-2.5" aria-hidden="true" />Đã kết nối
                        </span>
                      )}
                      {!queryable && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                          <Lock className="size-2.5" aria-hidden="true" />Không đủ điều kiện
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="font-mono">{resource.resourceId}</span>
                      {metaParts.length > 0 && <span>· {metaParts.join(' · ')}</span>}
                    </span>
                    {!queryable && resource.unavailableReason && <span className="block text-[11px] text-amber-800">{resource.unavailableReason}</span>}
                    {caps.length > 0 && (
                      <span className="flex flex-wrap gap-1 pt-0.5">
                        {caps.map((cap) => <span key={cap} className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">{cap}</span>)}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        ))}
        {filtered.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">Không tìm thấy nguồn dữ liệu khớp với “{query}”.</p>}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground" data-testid="multi-resource-pagination">
          <span>Trang {safePage + 1} / {totalPages} ({filtered.length} nguồn)</span>
          <div className="flex items-center gap-1">
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
              <ChevronLeft className="size-3.5" aria-hidden="true" />Trước
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>
              Sau<ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
