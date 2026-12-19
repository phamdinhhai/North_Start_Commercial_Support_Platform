import { useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Settings2 } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/design-system/components';
import { destinationForProvider, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import { deriveConnectionHealth, type ConnectionStreamSnapshot } from './EpxConnectionWorkspace';
import { CONNECTION_HEALTH_LABELS } from './epx-profiles';
import { ProviderResourcePortfolio } from './ProviderResourcePortfolio';
import {
  buildConnectionRouteBindings,
  buildConnectionTypedCounts,
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers';

type OriginFilter = 'all' | 'live' | 'synthetic';

export function ConnectionsOverviewList({
  connections,
  streams,
  revision = 0,
  onManage,
  onRefresh,
  onAddRoute,
}: {
  readonly connections: readonly ConnectionJobsSummary[];
  readonly streams?: readonly (ConnectionStreamSnapshot & { readonly connectionId?: string })[];
  readonly revision?: number;
  readonly onManage: (connectionId: string) => void;
  readonly onRefresh: () => void;
  readonly onAddRoute?: (providerId: string, connectorId?: string) => void;
}) {
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');

  const counts = useMemo(() => {
    let live = 0;
    let synthetic = 0;
    for (const c of connections) {
      if (resolveConnectionDataOrigin(c) === 'live') live += 1;
      else synthetic += 1;
    }
    return { all: connections.length, live, synthetic };
  }, [connections]);

  const filtered = useMemo(() => {
    if (originFilter === 'all') return connections;
    return connections.filter((c) => resolveConnectionDataOrigin(c) === originFilter);
  }, [connections, originFilter]);

  const activeCount = connections.filter((c) => c.status === 'active').length;

  return (
    <div className="space-y-4" data-testid="connections-overview-list">
      {originFilter !== 'synthetic' && (
        <ProviderResourcePortfolio
          connections={connections}
          revision={revision}
          onManage={onManage}
          onAddRoute={onAddRoute}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted-foreground">
            {activeCount} kết nối đang hoạt động trên tổng số {connections.length} cấu hình
            {' '}({counts.live} Dữ liệu thật · {counts.synthetic} Dữ liệu mẫu).
          </p>
          <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs" role="group" aria-label="Lọc theo nguồn dữ liệu" data-testid="connections-origin-filter">
            {([
              ['all', `Tất cả (${counts.all})`],
              ['live', `Dữ liệu thật (Live) · ${counts.live}`],
              ['synthetic', `Dữ liệu mẫu (Synthetic) · ${counts.synthetic}`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={originFilter === key}
                data-testid={`connections-origin-${key}`}
                onClick={() => setOriginFilter(key)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  originFilter === key ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />Làm mới
        </Button>
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-card p-5 text-center text-xs text-muted-foreground">
          Không có kết nối nào thuộc nhóm lọc hiện tại.
        </p>
      ) : (
        <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card shadow-xs">
          {filtered.map((conn) => {
            const stream = streams?.find((s) => s.connectionId === conn.id);
            const health = deriveConnectionHealth(conn, stream);
            const dest = destinationForProvider(conn.provider);
            const origin = resolveConnectionDataOrigin(conn);
            const displayName = resolveConnectionDisplayName(conn);
            const nativeChannel = resolveConnectionNativeChannel(conn);
            const activeRoutes = conn.activeRouteCount ?? buildConnectionRouteBindings(conn).filter((r) => r.active).length;
            const typedCounts = buildConnectionTypedCounts(conn, stream?.localReceiptCount);
            return (
              <li key={conn.id} data-testid={`connection-row-${conn.id}`} className="flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <PlatformLogo platform={conn.provider} size="md" framed className="shrink-0" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-sm font-semibold text-foreground">{displayName}</p>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                        {nativeChannel}
                      </span>
                      <StatusChip
                        label={origin === 'live' ? 'Dữ liệu thật (Live)' : 'Dữ liệu mẫu (Synthetic)'}
                        tone={origin === 'live' ? 'success' : 'warning'}
                      />
                      <StatusChip label={CONNECTION_HEALTH_LABELS[health.state]} tone={health.tone} />
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {activeRoutes} tuyến hoạt động
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">{health.freshness}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                      {typedCounts.map((chip) => (
                        <span key={chip.key}>
                          {chip.label}: <strong className="text-foreground tabular-nums">{chip.value}</strong>
                        </span>
                      ))}
                      {stream?.lastAttemptedAt && <span>Thử gần nhất: {stream.lastAttemptedAt}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => onManage(conn.id)}>
                    <Settings2 className="mr-1.5 size-3.5" aria-hidden="true" />Quản lý
                  </Button>
                  <Link to={dest.to} className="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium text-foreground hover:bg-muted">
                    <ExternalLink className="size-3.5" aria-hidden="true" />{dest.label}
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
