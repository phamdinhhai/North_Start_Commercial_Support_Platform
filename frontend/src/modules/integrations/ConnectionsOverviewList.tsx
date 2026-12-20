import { useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Settings2 } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { StatusChip } from '@/design-system/components';
import { destinationForProvider, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import { deriveConnectionHealth, type ConnectionStreamSnapshot } from './EpxConnectionWorkspace';
import { CONNECTION_HEALTH_LABELS } from './epx-profiles';
import { ProviderResourcePortfolio } from './ProviderResourcePortfolio';
import type { PortfolioInventoryApiResponse, PortfolioInventoryResource } from './provider-portfolio-model';
import {
  buildConnectionRouteBindings,
  buildConnectionTypedCounts,
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers';

type OriginFilter = 'all' | 'live' | 'synthetic';
type ProviderFilter = 'all' | 'pancake' | 'meta' | 'tiktok';

const INVENTORY_STAGE_MAP: Readonly<Record<string, { readonly label: string; readonly tone: 'success' | 'warning' | 'info' | 'neutral' }>> = {
  qualified: { label: 'Đạt chuẩn', tone: 'success' },
  reconciled: { label: 'Đã đối soát', tone: 'success' },
  synced: { label: 'Đã đồng bộ · Cần đối soát', tone: 'info' },
  partial: { label: 'Đồng bộ một phần (PARTIAL)', tone: 'warning' },
  connected: { label: 'Đã kết nối · Chờ đồng bộ', tone: 'neutral' },
  paused: { label: 'Đang tạm dừng', tone: 'warning' },
  revoked: { label: 'Đã thu hồi', tone: 'neutral' },
};

function providerBucketOf(provider: string): ProviderFilter {
  if (provider === 'pancake') return 'pancake';
  if (provider === 'meta-ads' || provider === 'meta-page') return 'meta';
  if (provider === 'tiktok-ads') return 'tiktok';
  return 'all';
}

export function ConnectionsOverviewList({
  connections,
  streams,
  revision = 0,
  onManage,
  onRefresh,
  onAddRoute,
  onAddRouteForResource,
}: {
  readonly connections: readonly ConnectionJobsSummary[];
  readonly streams?: readonly (ConnectionStreamSnapshot & { readonly connectionId?: string })[];
  readonly revision?: number;
  readonly onManage: (connectionId: string) => void;
  readonly onRefresh: () => void;
  readonly onAddRoute?: (providerId: string, connectorId?: string) => void;
  readonly onAddRouteForResource?: (providerId: string, resourceId: string, connectorId?: string) => void;
}) {
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [inventory, setInventory] = useState<PortfolioInventoryApiResponse | null>(null);

  const inventoryByConnId = useMemo(() => {
    const map = new Map<string, PortfolioInventoryResource>();
    if (!inventory) return map;
    for (const provider of inventory.providers) {
      for (const resource of provider.resources) {
        if (resource.primaryConnectionId) map.set(resource.primaryConnectionId, resource);
        for (const rt of resource.routes) map.set(rt.connectionId, resource);
      }
    }
    return map;
  }, [inventory]);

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
    return connections.filter((c) => {
      if (originFilter !== 'all' && resolveConnectionDataOrigin(c) !== originFilter) return false;
      if (providerFilter !== 'all' && providerBucketOf(c.provider) !== providerFilter) return false;
      return true;
    });
  }, [connections, originFilter, providerFilter]);

  const providerOrdinal = useMemo(() => {
    const seq = new Map<string, number>();
    const byId = new Map<string, number>();
    for (const c of connections) {
      if (resolveConnectionDataOrigin(c) !== 'live') continue;
      const n = seq.get(c.provider) ?? 0;
      byId.set(c.id, n);
      seq.set(c.provider, n + 1);
    }
    return byId;
  }, [connections]);

  return (
    <div className="space-y-4" data-testid="connections-overview-list">
      {originFilter !== 'synthetic' && (
        <ProviderResourcePortfolio
          connections={connections}
          revision={revision}
          activeProviderFilter={providerFilter}
          onSelectProviderFilter={setProviderFilter}
          onManage={onManage}
          onAddRoute={onAddRoute}
          onAddRouteForResource={onAddRouteForResource}
          onInventoryLoaded={setInventory}
        />
      )}

      <section className="overflow-hidden rounded-[10px] border border-border bg-card shadow-[0_1px_2px_rgb(15_36_67/0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E8EDF3] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[15px] font-bold text-[#18273A]">
              Tài nguyên kết nối ({filtered.length})
            </h2>
            <div
              className="inline-flex rounded-lg border border-border bg-[#F4F7FB] p-0.5 text-xs"
              role="group"
              aria-label="Lọc theo nguồn dữ liệu"
              data-testid="connections-origin-filter"
            >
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
                    originFilter === key ? 'bg-card font-semibold text-[#18273A] shadow-2xs' : 'text-[#52657A] hover:text-[#18273A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Lọc theo nền tảng"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value as ProviderFilter)}
              className="h-8 rounded-md border border-[#CCD8E5] bg-card px-2.5 text-xs font-medium text-[#24364E]"
            >
              <option value="all">Tất cả nguồn</option>
              <option value="pancake">Pancake Chat</option>
              <option value="meta">Meta Ads</option>
              <option value="tiktok">TikTok Ads</option>
            </select>
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={onRefresh}>
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />Làm mới
            </Button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="p-6 text-center text-xs text-[#52657A]">
            Không có kết nối nào thuộc nhóm lọc hiện tại.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tài nguyên</TableHead>
                <TableHead>Nguồn &amp; Tuyến</TableHead>
                <TableHead>Trạng thái đồng bộ</TableHead>
                <TableHead>Dữ liệu đã ghi nhận</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((conn) => {
                const stream = streams?.find((s) => s.connectionId === conn.id);
                const invRes = inventoryByConnId.get(conn.id);
                const enrichedConn: ConnectionJobsSummary = invRes
                  ? {
                      ...conn,
                      resourceName: invRes.nameResolved ? invRes.displayName : conn.resourceName,
                      typedCounts: {
                        ...conn.typedCounts,
                        conversations: invRes.typedCounts.conversations ?? conn.typedCounts?.conversations ?? null,
                        adRecords: invRes.typedCounts.adRecords ?? conn.typedCounts?.adRecords ?? null,
                        receipts: Math.max(invRes.typedCounts.receipts, conn.delivery?.receiptCount ?? 0),
                      },
                    }
                  : conn;
                const health = deriveConnectionHealth(enrichedConn, stream);
                const canonicalStage = invRes ? INVENTORY_STAGE_MAP[invRes.stage] : null;
                const statusLabel = canonicalStage?.label ?? CONNECTION_HEALTH_LABELS[health.state];
                const statusTone = canonicalStage?.tone ?? health.tone;
                const lastSyncAt = invRes?.routes.find((r) => r.connectionId === conn.id)?.lastSyncAt ?? null;
                const dest = destinationForProvider(conn.provider);
                const origin = resolveConnectionDataOrigin(conn);
                const displayName = resolveConnectionDisplayName(enrichedConn, providerOrdinal.get(conn.id));
                const nativeChannel = invRes?.nativeChannel ?? resolveConnectionNativeChannel(conn);
                const activeRoutes = invRes
                  ? invRes.routes.filter((r) => r.status === 'active').length
                  : (conn.activeRouteCount ?? buildConnectionRouteBindings(conn).filter((r) => r.active).length);
                const typedCounts = buildConnectionTypedCounts(enrichedConn, stream?.localReceiptCount);
                return (
                  <TableRow key={conn.id} data-testid={`connection-row-${conn.id}`}>
                    <TableCell className="whitespace-normal">
                      <div className="flex items-center gap-2.5">
                        <PlatformLogo platform={conn.provider} size="sm" framed className="shrink-0" />
                        <div className="min-w-0">
                          <p className="max-w-[260px] truncate font-semibold text-[#18273A]" title={displayName}>
                            {displayName}
                          </p>
                          <p className="text-[11px] text-[#52657A]">{nativeChannel}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusChip
                          label={origin === 'live' ? 'Dữ liệu thật (Live)' : 'Dữ liệu mẫu (Synthetic)'}
                          tone={origin === 'live' ? 'success' : 'warning'}
                        />
                        <span className="rounded bg-[#F0F4F8] px-1.5 py-0.5 text-[11px] font-medium text-[#52657A]">
                          {activeRoutes} tuyến
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[260px] whitespace-normal">
                      <div className="space-y-0.5">
                        <StatusChip label={statusLabel} tone={statusTone} />
                        <p className="text-[11px] leading-snug text-[#52657A]">
                          {lastSyncAt ? `Lần đồng bộ gần nhất: ${new Date(lastSyncAt).toLocaleString('vi-VN')}` : health.freshness}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[#52657A]">
                        {typedCounts.map((chip) => (
                          <span key={chip.key}>
                            {chip.label}: <strong className="font-semibold text-[#18273A] tabular-nums">{chip.value}</strong>
                          </span>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => onManage(conn.id)}>
                          <Settings2 className="mr-1 size-3.5" aria-hidden="true" />Quản lý
                        </Button>
                        <Link
                          to={dest.to}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CCD8E5] px-2 text-xs font-medium text-[#24364E] hover:bg-[#F0F4F8]"
                        >
                          <ExternalLink className="size-3" aria-hidden="true" />{dest.label}
                        </Link>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
