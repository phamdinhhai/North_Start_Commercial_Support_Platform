import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, RefreshCw, Rows3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type GridDensity = 'comfortable' | 'compact';

export interface EnterpriseGridColumn<T> {
  readonly key: string;
  readonly label: string;
  readonly align?: 'left' | 'right';
  readonly sortable?: boolean;
  readonly sortValue?: (row: T) => string | number;
  readonly defaultVisible?: boolean;
  readonly render: (row: T) => ReactNode;
}

/**
 * Reusable North Start Enterprise DataGrid (PDX-01 / PDX-03).
 * Provides column visibility picker, compact (36px) vs comfortable (44px) density toggle,
 * accessible aria-sort headers, row selection with explicit visible-vs-total scope disclosure,
 * and loading / empty / error+retry recovery states.
 */
export function EnterpriseDataGrid<T>({
  rows,
  rowKey,
  columns,
  ariaLabel,
  totalScopeCount,
  loading = false,
  error,
  onRetry,
  emptyMessage = 'Chưa có bản ghi phù hợp trong phạm vi hiển thị.',
  selectable = false,
  selectedKeys = [],
  onSelectionChange,
  onRowActivate,
  toolbarExtra,
  testId = 'enterprise-data-grid',
}: {
  readonly rows: readonly T[];
  readonly rowKey: (row: T) => string;
  readonly columns: readonly EnterpriseGridColumn<T>[];
  readonly ariaLabel: string;
  readonly totalScopeCount?: number;
  readonly loading?: boolean;
  readonly error?: string;
  readonly onRetry?: () => void;
  readonly emptyMessage?: string;
  readonly selectable?: boolean;
  readonly selectedKeys?: readonly string[];
  readonly onSelectionChange?: (next: string[]) => void;
  readonly onRowActivate?: (row: T) => void;
  readonly toolbarExtra?: ReactNode;
  readonly testId?: string;
}) {
  const [density, setDensity] = useState<GridDensity>('comfortable');
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [hiddenCols, setHiddenCols] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const c of columns) {
      if (c.defaultVisible === false) init[c.key] = true;
    }
    return init;
  });
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols[c.key]),
    [columns, hiddenCols],
  );

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const extract = col.sortValue;
    return [...rows].sort((a, b) => {
      const av = extract(a);
      const bv = extract(b);
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv), 'vi');
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, columns, sortKey, sortDir]);

  function toggleSort(key: string) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
    }
  }

  function toggleColumn(key: string) {
    setHiddenCols((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const allVisibleKeys = useMemo(() => sortedRows.map(rowKey), [sortedRows, rowKey]);
  const allSelected = selectable && allVisibleKeys.length > 0 && allVisibleKeys.every((k) => selectedKeys.includes(k));

  function toggleAllVisible() {
    if (!onSelectionChange) return;
    onSelectionChange(allSelected ? [] : allVisibleKeys);
  }

  function toggleOne(key: string) {
    if (!onSelectionChange) return;
    onSelectionChange(selectedKeys.includes(key) ? selectedKeys.filter((k) => k !== key) : [...selectedKeys, key]);
  }

  const totalLabel = typeof totalScopeCount === 'number' && totalScopeCount > rows.length
    ? `${rows.length} dòng hiển thị / ${totalScopeCount} toàn phạm vi`
    : `${rows.length} bản ghi`;

  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 shadow-xs" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {toolbarExtra}
          {selectable && selectedKeys.length > 0 && (
            <span className="rounded-md bg-[#EEF4FF] px-2.5 py-1 text-xs font-semibold text-[#2457D6]" data-testid={`${testId}-selection-scope`}>
              Đã chọn {selectedKeys.length} dòng trên trang hiện tại
              {typeof totalScopeCount === 'number' && totalScopeCount > rows.length ? ` (trong ${totalScopeCount} toàn phạm vi)` : ''}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              aria-expanded={colMenuOpen}
              onClick={() => setColMenuOpen((v) => !v)}
              data-testid={`${testId}-columns-btn`}
            >
              <Columns3 className="size-3.5" aria-hidden="true" /> Cột hiển thị
            </Button>
            {colMenuOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-lg border border-border bg-card p-2 text-xs shadow-lg space-y-1">
                {columns.map((col) => (
                  <label key={col.key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-muted/50">
                    <input
                      type="checkbox"
                      checked={!hiddenCols[col.key]}
                      onChange={() => toggleColumn(col.key)}
                    />
                    <span className="truncate">{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
            data-testid={`${testId}-density-btn`}
          >
            <Rows3 className="size-3.5" aria-hidden="true" />
            {density === 'compact' ? 'Compact' : 'Thoải mái'}
          </Button>
          <span className="ml-1 text-xs text-muted-foreground tabular-nums">{totalLabel}</span>
        </div>
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
          <span>{error}</span>
          {onRetry && (
            <Button type="button" size="sm" variant="outline" className="h-7 bg-white text-xs" onClick={onRetry}>
              <RefreshCw className="mr-1 size-3" aria-hidden="true" /> Thử lại
            </Button>
          )}
        </div>
      ) : loading && rows.length === 0 ? (
        <div aria-live="polite" className="space-y-2 py-4">
          <div className="h-9 animate-pulse rounded-md bg-muted/60" />
          <div className="h-9 animate-pulse rounded-md bg-muted/40" />
          <div className="h-9 animate-pulse rounded-md bg-muted/30" />
        </div>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-xs text-muted-foreground">{emptyMessage}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border" role="region" aria-label={ariaLabel} tabIndex={0}>
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                {selectable && (
                  <th scope="col" className="w-9 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả dòng đang hiển thị"
                      checked={allSelected}
                      onChange={toggleAllVisible}
                    />
                  </th>
                )}
                {visibleColumns.map((col) => {
                  const isSorted = sortKey === col.key;
                  const ariaSort = col.sortable
                    ? (isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none')
                    : undefined;
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={ariaSort}
                      className={cn('px-3 py-2.5 font-medium whitespace-nowrap', col.align === 'right' && 'text-right')}
                    >
                      {col.sortable && col.sortValue ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          className={cn(
                            'inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground',
                            col.align === 'right' && 'flex-row-reverse',
                          )}
                          data-testid={`${testId}-sort-${col.key}`}
                        >
                          <span>{col.label}</span>
                          {isSorted ? (
                            sortDir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                          ) : (
                            <ArrowUpDown className="size-3 opacity-50" />
                          )}
                        </button>
                      ) : (
                        col.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {sortedRows.map((row) => {
                const key = rowKey(row);
                const checked = selectedKeys.includes(key);
                return (
                  <tr
                    key={key}
                    tabIndex={onRowActivate ? 0 : undefined}
                    onClick={onRowActivate ? () => onRowActivate(row) : undefined}
                    onKeyDown={onRowActivate ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onRowActivate(row);
                      }
                    } : undefined}
                    className={cn(
                      density === 'compact' ? 'h-9' : 'h-11',
                      checked && 'bg-[#EEF4FF]/50',
                      onRowActivate && 'cursor-pointer hover:bg-muted/25 focus-visible:outline-2 focus-visible:outline-primary',
                    )}
                  >
                    {selectable && (
                      <td className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Chọn dòng ${key}`}
                          checked={checked}
                          onChange={() => toggleOne(key)}
                        />
                      </td>
                    )}
                    {visibleColumns.map((col) => (
                      <td
                        key={col.key}
                        className={cn(
                          'px-3',
                          density === 'compact' ? 'py-1.5' : 'py-2.5',
                          col.align === 'right' && 'text-right tabular-nums',
                        )}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
