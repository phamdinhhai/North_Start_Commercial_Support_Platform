import { useMemo, useState } from 'react';
import { CheckSquare, RefreshCw, Search, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface SelectableExternalResource {
  readonly resourceId: string;
  readonly displayName: string;
  readonly resourceType?: string;
  readonly subtitle?: string;
}

export interface MultiResourcePickerProps {
  readonly resources: readonly SelectableExternalResource[];
  readonly selectedIds: readonly string[];
  readonly onChangeSelected: (nextIds: readonly string[]) => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly onRetryDiscovery?: () => void;
  readonly retryingDiscovery?: boolean;
  readonly emptyMessage?: string;
  readonly ariaLabel?: string;
}

export function MultiResourcePicker({
  resources,
  selectedIds,
  onChangeSelected,
  disabled = false,
  loading = false,
  onRetryDiscovery,
  retryingDiscovery = false,
  emptyMessage = 'Chưa tìm thấy nguồn dữ liệu khả dụng từ tài khoản này.',
  ariaLabel = 'Danh sách nguồn dữ liệu được cấp quyền',
}: MultiResourcePickerProps) {
  const [query, setQuery] = useState('');
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return resources;
    return resources.filter(
      (r) => r.displayName.toLowerCase().includes(q) || r.resourceId.toLowerCase().includes(q) || (r.subtitle ?? '').toLowerCase().includes(q),
    );
  }, [resources, query]);

  const allFilteredSelected = filtered.length > 0 && filtered.every((r) => selectedSet.has(r.resourceId));

  function toggleOne(id: string) {
    if (disabled) return;
    if (selectedSet.has(id)) {
      onChangeSelected(selectedIds.filter((item) => item !== id));
    } else {
      onChangeSelected([...selectedIds, id]);
    }
  }

  function toggleAllFiltered() {
    if (disabled || filtered.length === 0) return;
    if (allFilteredSelected) {
      const filteredSet = new Set(filtered.map((r) => r.resourceId));
      onChangeSelected(selectedIds.filter((id) => !filteredSet.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const item of filtered) next.add(item.resourceId);
      onChangeSelected([...next]);
    }
  }

  if (loading) {
    return <p className="text-xs text-muted-foreground">Đang tải danh sách nguồn dữ liệu được cấp quyền…</p>;
  }

  if (resources.length === 0) {
    return (
      <div className="space-y-2.5 rounded-lg border border-dashed bg-muted/20 p-3 text-xs" data-testid="multi-resource-empty">
        <p className="text-muted-foreground">{emptyMessage}</p>
        {onRetryDiscovery && (
          <Button type="button" size="sm" variant="outline" disabled={disabled || retryingDiscovery} onClick={onRetryDiscovery} data-testid="retry-discovery-btn">
            <RefreshCw className={`mr-1.5 size-3.5 ${retryingDiscovery ? 'animate-spin' : ''}`} aria-hidden="true" />
            {retryingDiscovery ? 'Đang tải lại danh sách…' : 'Tải lại danh sách nguồn'}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5" data-testid="multi-resource-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          Đã chọn <strong className="text-foreground">{selectedIds.length}</strong> / {resources.length} nguồn
        </span>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={toggleAllFiltered} data-testid="multi-resource-toggle-all">
            {allFilteredSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
          </Button>
          {onRetryDiscovery && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled || retryingDiscovery} onClick={onRetryDiscovery} data-testid="retry-discovery-btn">
              <RefreshCw className={`mr-1 size-3 ${retryingDiscovery ? 'animate-spin' : ''}`} aria-hidden="true" />
              Làm mới
            </Button>
          )}
        </div>
      </div>

      {resources.length > 4 && (
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên hoặc mã tài nguyên…"
            className="h-8 pl-8 text-xs"
            disabled={disabled}
          />
        </div>
      )}

      <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5" role="group" aria-label={ariaLabel}>
        {filtered.map((resource) => {
          const checked = selectedSet.has(resource.resourceId);
          return (
            <button
              key={resource.resourceId}
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={disabled}
              onClick={() => toggleOne(resource.resourceId)}
              data-testid={`resource-option-${resource.resourceId}`}
              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                checked ? 'border-primary bg-primary/5' : 'bg-background hover:border-primary/50'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {checked
                  ? <CheckSquare className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  : <Square className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">{resource.displayName}</span>
                  {resource.subtitle && <span className="block truncate text-[11px] text-muted-foreground">{resource.subtitle}</span>}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{resource.resourceId}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
