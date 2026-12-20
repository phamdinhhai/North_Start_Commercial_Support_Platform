import { useMemo, useState } from 'react';
import { ChevronRight, Plug, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PlatformLogo } from '@/components/PlatformLogo';
import { ErrorNotice } from '@/app/shared';
import { ConnectionJobsPanel, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import {
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
} from './integration-overview-helpers';

export function SyncHistoryWorkbench({
  connections,
  loading,
  loaded,
  error,
  revision,
  onRefresh,
}: {
  readonly connections: readonly ConnectionJobsSummary[];
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error?: string | null;
  readonly revision: number;
  readonly onRefresh: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'live' | 'synthetic'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return connections.filter((c, idx) => {
      const origin = resolveConnectionDataOrigin(c);
      if (originFilter !== 'all' && origin !== originFilter) return false;
      if (!q) return true;
      const name = resolveConnectionDisplayName(c, idx).toLowerCase();
      return name.includes(q) || c.provider.toLowerCase().includes(q) || c.route.toLowerCase().includes(q);
    });
  }, [connections, search, originFilter]);

  const activeConnection = useMemo(() => {
    if (filtered.length === 0) return null;
    if (selectedId) {
      const match = filtered.find((c) => c.id === selectedId);
      if (match) return match;
    }
    return filtered.find((c) => resolveConnectionDataOrigin(c) === 'live') ?? filtered[0]!;
  }, [filtered, selectedId]);

  return (
    <Card data-testid="sync-history-workbench">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Plug className="size-4" aria-hidden="true" />
          Tác vụ &amp; Lịch đồng bộ ({connections.length})
        </CardTitle>
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={onRefresh}>
          <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Làm mới
        </Button>
      </CardHeader>
      <CardContent>
        {error ? (
          <ErrorNotice message={error} />
        ) : loading && !loaded ? (
          <p className="text-sm text-muted-foreground">Đang tải danh sách kết nối…</p>
        ) : connections.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có kết nối nào để theo dõi tác vụ đồng bộ.</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Compact navigable master list */}
            <div className="space-y-2.5 lg:col-span-5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[160px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm nguồn, Page, tài khoản…"
                    aria-label="Tìm nguồn đồng bộ"
                    className="h-8 pl-8 text-xs"
                    data-testid="sync-history-search"
                  />
                </div>
                <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-[11px]" role="group" aria-label="Lọc nguồn dữ liệu">
                  {(['all', 'live', 'synthetic'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={originFilter === mode}
                      onClick={() => setOriginFilter(mode)}
                      className={`rounded-md px-2 py-1 font-medium transition-colors ${
                        originFilter === mode ? 'bg-background text-primary shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {mode === 'all' ? 'Tất cả' : mode === 'live' ? 'Live' : 'Mẫu'}
                    </button>
                  ))}
                </div>
              </div>

              {filtered.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                  Không có nguồn nào khớp bộ lọc.
                </p>
              ) : (
                <ul
                  role="listbox"
                  aria-label="Danh sách nguồn đồng bộ"
                  className="max-h-[540px] divide-y divide-border/70 overflow-y-auto rounded-lg border border-border bg-background"
                >
                  {filtered.map((conn, idx) => {
                    const selected = activeConnection?.id === conn.id;
                    const origin = resolveConnectionDataOrigin(conn);
                    const label = resolveConnectionDisplayName(conn, idx);
                    const receipts = conn.delivery?.receiptCount;
                    return (
                      <li key={conn.id} role="option" aria-selected={selected}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(conn.id)}
                          data-testid={`sync-history-item-${conn.id}`}
                          className={`flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-colors ${
                            selected
                              ? 'bg-[#EEF4FF]/80 text-[#17233B]'
                              : 'hover:bg-muted/35 text-foreground'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <PlatformLogo platform={conn.provider} size="sm" className="shrink-0" />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold">{label}</p>
                              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                {conn.route}
                                {typeof receipts === 'number' ? ` · ${receipts.toLocaleString('vi-VN')} biên nhận` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Badge variant={origin === 'live' ? 'secondary' : 'outline'} className="text-[10px]">
                              {origin === 'live' ? 'Live' : 'Mẫu'}
                            </Badge>
                            <ChevronRight className={`size-3.5 ${selected ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden="true" />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Selected connection detail pane */}
            <div className="min-w-0 lg:col-span-7" data-testid="sync-history-detail-pane">
              {activeConnection ? (
                <ConnectionJobsPanel
                  key={activeConnection.id}
                  connection={activeConnection}
                  revision={revision}
                  onSynced={onRefresh}
                />
              ) : (
                <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  Chọn một nguồn bên trái để xem lịch sử đồng bộ, bộ đếm bản ghi và lịch định kỳ.
                </p>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
