import { useState } from 'react';
import { ArrowLeft, ExternalLink, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { Button } from '@/components/ui/button';
import { northStart } from '@/providers/north-start';
import { destinationForProvider, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import {
  CONNECTION_HEALTH_LABELS,
  resolveEpxErrorRecovery,
  type ConnectionHealthState,
} from './epx-profiles';
import { EpxErrorRecoveryCard, extractErrorCode, extractErrorMessage } from './EpxInlineAppConfig';
import {
  buildConnectionRouteBindings,
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers';
import {
  RESOURCE_DETAIL_TABS,
  ResourceDetailTabs,
  type ResourceDetailTabId,
  type ResourceStreamSnapshot,
} from './ResourceDetailTabs';

export type ConnectionStreamSnapshot = ResourceStreamSnapshot;

export function deriveConnectionHealth(
  connection: ConnectionJobsSummary,
  stream?: ConnectionStreamSnapshot,
): { readonly state: ConnectionHealthState; readonly tone: SemanticTone; readonly freshness: string } {
  if (connection.status === 'revoked') {
    return { state: 'disconnected', tone: 'neutral', freshness: 'Đã dừng thu thập dữ liệu mới' };
  }
  const st = (stream?.state ?? '').toUpperCase();
  if (st === 'PENDING_APPROVAL') {
    return { state: 'pending_approval', tone: 'warning', freshness: 'Đang chờ quản trị viên phê duyệt phạm vi đọc' };
  }
  if (st === 'REAUTHORIZATION_REQUIRED') {
    return { state: 'needs_reauthorization', tone: 'danger', freshness: 'Cần kết nối lại tài khoản để tiếp tục đồng bộ' };
  }
  if (st === 'PAUSED') {
    return { state: 'paused', tone: 'warning', freshness: 'Đang tạm dừng đồng bộ định kỳ' };
  }
  if (st === 'RUNNING' || st === 'SYNCING' || st === 'QUEUED' || st === 'REQUESTED') {
    return { state: 'syncing', tone: 'info', freshness: 'Đang chạy thu thập dữ liệu từ nền tảng nguồn' };
  }
  if (st === 'FAILED' || stream?.failureCode) {
    return { state: 'connection_failed', tone: 'danger', freshness: `Lần chạy gần nhất gặp lỗi (${stream?.failureCode ?? 'cần kiểm tra'})` };
  }
  if (st === 'PARTIAL') {
    return { state: 'partial_sync', tone: 'warning', freshness: 'Đồng bộ một phần · Có thể tiếp tục (PARTIAL) từ dấu mốc đã lưu' };
  }
  const receipts = connection.delivery?.receiptCount ?? stream?.localReceiptCount ?? 0;
  if (resolveConnectionDataOrigin(connection) === 'synthetic') {
    return {
      state: 'local_config',
      tone: 'warning',
      freshness: receipts > 0
        ? `Dữ liệu mẫu (Synthetic) · ${receipts} biên nhận thử nghiệm`
        : 'Dữ liệu mẫu (Synthetic) · Chưa chạy đồng bộ',
    };
  }
  if (receipts === 0 && !stream?.lastCommittedAt) {
    return {
      state: 'not_synced',
      tone: 'info',
      freshness: 'Đã xác thực · Chưa hoàn tất lượt đồng bộ đầu tiên',
    };
  }
  return {
    state: 'connected',
    tone: 'success',
    freshness: `Số biên nhận đã ghi nhận: ${receipts} · Thành công gần nhất: ${connection.delivery?.lastReceiptAt ?? stream?.lastCommittedAt ?? 'Đã ghi nhận'}`,
  };
}

export function EpxConnectionWorkspace({
  connection,
  stream,
  revision,
  onBack,
  onUpdated,
  onReconnect,
}: {
  readonly connection: ConnectionJobsSummary;
  readonly stream?: ConnectionStreamSnapshot;
  readonly revision: number;
  readonly onBack: () => void;
  readonly onUpdated: () => void;
  readonly onReconnect: () => void;
}) {
  const [tab, setTab] = useState<ResourceDetailTabId>('overview');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [errorState, setErrorState] = useState<{ readonly code?: string; readonly detail: string } | null>(null);

  const health = deriveConnectionHealth(connection, stream);
  const destination = destinationForProvider(connection.provider);
  const displayName = resolveConnectionDisplayName(connection);
  const nativeChannel = resolveConnectionNativeChannel(connection);
  const origin = resolveConnectionDataOrigin(connection);
  const activeRouteCount = connection.activeRouteCount ?? buildConnectionRouteBindings(connection).filter((r) => r.active).length;

  async function handleDisconnect() {
    if (revoking || connection.status === 'revoked') return;
    const ticket = northStart.generation;
    setRevoking(true);
    setErrorState(null);
    setActionNotice('');
    try {
      await northStart.request(`/v1/source-integrations/connections/${encodeURIComponent(connection.id)}/revoke`, {
        method: 'POST',
        body: '{}',
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setConfirmDisconnect(false);
      setActionNotice('Đã ngắt kết nối và thu hồi thu thập dữ liệu mới. Toàn bộ lịch sử khách hàng & CRM đã nhập vẫn được bảo toàn.');
      onUpdated();
    } catch (cause) {
      if (ticket !== northStart.generation) return;
      setErrorState({
        code: extractErrorCode(cause),
        detail: extractErrorMessage(cause, 'Không thể thu hồi kết nối lúc này.'),
      });
    } finally {
      if (ticket === northStart.generation) setRevoking(false);
    }
  }

  return (
    <section
      data-testid="epx-connection-workspace"
      aria-labelledby="epx-conn-workspace-title"
      className="space-y-4 rounded-xl border bg-card p-4 shadow-panel sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <div className="min-w-0 space-y-1">
          <Button type="button" variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-xs" onClick={onBack}>
            <ArrowLeft className="mr-1 size-3.5" aria-hidden="true" />
            Quay lại Kết nối của tôi
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <PlatformLogo platform={connection.provider} size="md" framed />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="epx-conn-workspace-title" className="truncate text-base font-semibold text-foreground">
                  {displayName}
                </h2>
                <StatusChip label={origin === 'live' ? 'Dữ liệu thật (Live)' : 'Dữ liệu mẫu (Synthetic)'} tone={origin === 'live' ? 'success' : 'warning'} />
                <StatusChip label={CONNECTION_HEALTH_LABELS[health.state]} tone={health.tone} />
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {nativeChannel} · {activeRouteCount} tuyến hoạt động · {health.freshness}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={destination.to}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {destination.label}
          </Link>
          <Button type="button" size="sm" variant="outline" onClick={() => setTab('sync-history')}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            Đồng bộ &amp; Bù lịch sử
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Chi tiết tài nguyên kết nối"
        data-testid="resource-detail-tabs"
        className="flex flex-wrap gap-1.5 border-b pb-2.5"
      >
        {RESOURCE_DETAIL_TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`resource-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {actionNotice && (
        <p aria-live="polite" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
          {actionNotice}
        </p>
      )}
      {errorState && (
        <EpxErrorRecoveryCard
          guide={resolveEpxErrorRecovery(errorState.code, errorState.detail)}
          rawDetail={errorState.detail}
        />
      )}

      <ResourceDetailTabs
        tab={tab}
        connection={connection}
        stream={stream}
        healthState={health.state}
        freshness={health.freshness}
        revision={revision}
        confirmDisconnect={confirmDisconnect}
        revoking={revoking}
        onSelectTab={setTab}
        onReconnect={onReconnect}
        onSetConfirmDisconnect={setConfirmDisconnect}
        onDisconnect={() => void handleDisconnect()}
        onUpdated={onUpdated}
      />
    </section>
  );
}
