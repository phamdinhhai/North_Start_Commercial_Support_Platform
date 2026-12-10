import { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Database,
  ExternalLink,
  Layers,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart } from '@/providers/north-start';
import { ConnectionJobsPanel, destinationForProvider, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import {
  CONNECTION_HEALTH_LABELS,
  EPX_PROVIDER_CAPABILITIES,
  formatSyncOutcomeSummary,
  resolveEpxErrorRecovery,
  type ConnectionHealthState,
} from './epx-profiles';
import { EpxErrorRecoveryCard, extractErrorCode, extractErrorMessage } from './EpxInlineAppConfig';

type WorkspaceTab = 'overview' | 'resources' | 'sync' | 'destinations' | 'settings';

export interface ConnectionStreamSnapshot {
  readonly state?: string;
  readonly failureCode?: string | null;
  readonly lastCommittedAt?: string | null;
  readonly localReceiptCount?: number | null;
  readonly quarantineCount?: number | null;
}

export function deriveConnectionHealth(
  connection: ConnectionJobsSummary,
  stream?: ConnectionStreamSnapshot,
): { readonly state: ConnectionHealthState; readonly tone: SemanticTone; readonly freshness: string } {
  if (connection.status === 'revoked') {
    return { state: 'disconnected', tone: 'neutral', freshness: 'Đã dừng thu thập dữ liệu mới' };
  }
  const st = (stream?.state ?? '').toUpperCase();
  if (st === 'REAUTHORIZATION_REQUIRED') {
    return { state: 'needs_reauthorization', tone: 'danger', freshness: 'Cần xác thực lại tài khoản để tiếp tục đồng bộ' };
  }
  if (st === 'PAUSED') {
    return { state: 'paused', tone: 'warning', freshness: 'Đang tạm dừng đồng bộ định kỳ' };
  }
  if (st === 'RUNNING' || st === 'SYNCING') {
    return { state: 'syncing', tone: 'info', freshness: 'Đang thu thập dữ liệu từ nền tảng nguồn' };
  }
  if (st === 'FAILED' || stream?.failureCode) {
    return { state: 'connection_failed', tone: 'danger', freshness: `Lần chạy gần nhất gặp lỗi (${stream?.failureCode ?? 'cần kiểm tra'})` };
  }
  if (st === 'PARTIAL') {
    return { state: 'partial_sync', tone: 'warning', freshness: 'Đồng bộ một phần — một số bản ghi cần kiểm tra' };
  }
  const receipts = connection.delivery?.receiptCount ?? stream?.localReceiptCount ?? 0;
  if (connection.route?.includes('synthetic')) {
    return {
      state: 'local_config',
      tone: 'neutral',
      freshness: receipts > 0
        ? `Cấu hình cục bộ · ${receipts} bản ghi thử nghiệm`
        : 'Cấu hình cục bộ · Chưa đồng bộ',
    };
  }
  if (receipts === 0) {
    return {
      state: 'not_synced',
      tone: 'info',
      freshness: 'Đã kết nối · Chưa chạy lượt đồng bộ đầu tiên',
    };
  }
  return {
    state: 'connected',
    tone: 'success',
    freshness: `Đã nhận ${receipts} bản ghi · Cập nhật gần nhất: ${connection.delivery?.lastReceiptAt ?? stream?.lastCommittedAt ?? 'Đã ghi nhận'}`,
  };
}

function resolveCapabilitiesForProvider(provider: string) {
  if (provider === 'meta-ads' || provider === 'meta-page' || provider === 'meta-lead-ads') return EPX_PROVIDER_CAPABILITIES.meta;
  if (provider === 'tiktok-ads' || provider === 'tiktok') return EPX_PROVIDER_CAPABILITIES['tiktok-ads'];
  return EPX_PROVIDER_CAPABILITIES[provider] ?? [];
}

const TAB_ITEMS: readonly { readonly id: WorkspaceTab; readonly label: string }[] = [
  { id: 'overview', label: 'Tổng quan' },
  { id: 'resources', label: 'Tài nguyên' },
  { id: 'sync', label: 'Đồng bộ' },
  { id: 'destinations', label: 'Dữ liệu & Điểm đến' },
  { id: 'settings', label: 'Cài đặt & Thu hồi' },
];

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
  const [tab, setTab] = useState<WorkspaceTab>('overview');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [errorState, setErrorState] = useState<{ readonly code?: string; readonly detail: string } | null>(null);

  const health = deriveConnectionHealth(connection, stream);
  const destination = destinationForProvider(connection.provider);
  const capabilities = resolveCapabilitiesForProvider(connection.provider);
  const receipts = connection.delivery?.receiptCount ?? stream?.localReceiptCount ?? 0;
  const quarantined = connection.delivery?.quarantineCount ?? stream?.quarantineCount ?? 0;
  const syncSummary = formatSyncOutcomeSummary({ fetched: receipts, persisted: receipts, quarantined });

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
              <h2 id="epx-conn-workspace-title" className="truncate text-base font-semibold text-foreground">
                {connection.provider} · {connection.pageId}
              </h2>
              <p className="text-xs text-muted-foreground">{health.freshness}</p>
            </div>
            <StatusChip label={CONNECTION_HEALTH_LABELS[health.state]} tone={health.tone} />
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
          <Button type="button" size="sm" variant="outline" onClick={() => setTab('sync')}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            Đồng bộ &amp; Lịch chạy
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Không gian quản lý kết nối"
        className="flex flex-wrap gap-1.5 border-b pb-2.5"
      >
        {TAB_ITEMS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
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

      {tab === 'overview' && (
        <div className="grid gap-4 md:grid-cols-2" data-testid="epx-conn-tab-overview">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <Activity className="size-4 text-primary" aria-hidden="true" />
                Tình trạng kết nối &amp; độ mới dữ liệu
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="font-medium text-foreground">{syncSummary}</p>
              <dl className="space-y-1 text-muted-foreground">
                <div><dt className="inline font-medium text-foreground">Trạng thái kết nối: </dt><dd className="inline">{CONNECTION_HEALTH_LABELS[health.state]}</dd></div>
                <div><dt className="inline font-medium text-foreground">Tài nguyên gắn kết: </dt><dd className="inline font-mono">{connection.pageId}</dd></div>
                <div><dt className="inline font-medium text-foreground">Tuyến thu thập: </dt><dd className="inline">{connection.route}</dd></div>
                <div><dt className="inline font-medium text-foreground">Vị trí chạy: </dt><dd className="inline">{connection.runtimeLocation === 'local-companion' ? 'Máy trạm cục bộ (Local Companion)' : 'Máy chủ North Start'}</dd></div>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <ShieldCheck className="size-4 text-emerald-600" aria-hidden="true" />
                Ranh giới bảo mật chỉ đọc
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>North Start chỉ đọc dữ liệu đã cấp phép từ tài nguyên này để phục vụ đối soát hội thoại, quảng cáo và khách hàng 360.</p>
              <p>Không tự động gửi tin nhắn ra ngoài, không sửa chiến dịch quảng cáo và không tự cộng doanh thu xác thực từ dữ liệu POS thô.</p>
              <p className="font-mono text-[11px]">Mã kết nối: #{connection.id.slice(0, 8)}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'resources' && (
        <div className="space-y-3 text-xs" data-testid="epx-conn-tab-resources">
          <div className="rounded-lg border bg-muted/15 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <Layers className="size-4 text-primary" aria-hidden="true" />
                <span>{connection.pageId}</span>
              </p>
              <StatusChip label={connection.status === 'active' ? 'Đang thu thập' : 'Đã dừng'} tone={connection.status === 'active' ? 'success' : 'neutral'} />
            </div>
            <dl className="mt-2 grid gap-2 text-muted-foreground sm:grid-cols-3">
              <div><dt className="font-medium text-foreground">Nền tảng</dt><dd>{connection.provider}</dd></div>
              <div><dt className="font-medium text-foreground">Bản ghi đã nhận</dt><dd>{receipts}</dd></div>
              <div><dt className="font-medium text-foreground">Bản ghi cần kiểm tra</dt><dd>{quarantined}</dd></div>
            </dl>
          </div>
          <p className="text-muted-foreground">
            Muốn thêm Trang, Cửa hàng hoặc Tài khoản quảng cáo khác cho nền tảng này? Hãy mở mục <strong>Khám phá nền tảng</strong> để tạo kết nối riêng biệt theo đúng phạm vi quyền.
          </p>
        </div>
      )}

      {tab === 'sync' && (
        <div data-testid="epx-conn-tab-sync">
          <ConnectionJobsPanel connection={connection} revision={revision} onSynced={onUpdated} />
        </div>
      )}

      {tab === 'destinations' && (
        <div className="space-y-3 text-xs" data-testid="epx-conn-tab-destinations">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <Database className="size-4 text-primary" aria-hidden="true" />
            Dữ liệu từ kết nối này hiển thị ở đâu trong North Start?
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(capabilities.length > 0 ? capabilities : [{
              id: 'default-dest',
              label: `Phân hệ đích của ${connection.provider}`,
              summary: 'Dữ liệu đồng bộ chỉ đọc sẽ hiển thị tại phân hệ nghiệp vụ tương ứng mà không làm thay đổi dữ liệu nguồn.',
              destinationLabel: destination.label.replace(/^Mở\s+/, ''),
              destinationRoute: destination.to,
            }]).map((cap) => (
              <div key={cap.id} className="rounded-lg border bg-background p-3">
                <p className="font-semibold text-foreground">{cap.label}</p>
                <p className="mt-1 leading-5 text-muted-foreground">{cap.summary}</p>
                <Link
                  to={cap.destinationRoute}
                  className="mt-2.5 inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  Mở {cap.destinationLabel} <ExternalLink className="size-3" aria-hidden="true" />
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'settings' && (
        <div className="space-y-4 text-xs" data-testid="epx-conn-tab-settings">
          <div className="rounded-lg border bg-muted/15 p-3.5">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <Settings2 className="size-4 text-primary" aria-hidden="true" />
              Cấp quyền lại &amp; Xoay vòng mã truy cập
            </p>
            <p className="mt-1 leading-5 text-muted-foreground">
              Nếu mã truy cập hết hạn hoặc bạn muốn mở rộng tài nguyên đọc, hãy khởi chạy lại trình hướng dẫn kết nối mà không làm mất lịch sử đã đồng bộ.
            </p>
            <Button type="button" size="sm" variant="outline" className="mt-2.5" onClick={onReconnect}>
              Kết nối lại / Cập nhật xác thực
            </Button>
          </div>

          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 text-rose-950">
            <p className="flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="size-4 shrink-0 text-rose-700" aria-hidden="true" />
              Ngắt kết nối &amp; Thu hồi quyền thu thập
            </p>
            <p className="mt-1 leading-5">
              <strong>Dừng thu thập dữ liệu mới — giữ nguyên toàn bộ lịch sử khách hàng &amp; CRM đã nhập.</strong>
            </p>
            {connection.status === 'revoked' ? (
              <p className="mt-2 font-medium text-muted-foreground">Kết nối này đã được thu hồi.</p>
            ) : !confirmDisconnect ? (
              <Button type="button" size="sm" variant="outline" className="mt-2.5 border-rose-300 text-rose-800 hover:bg-rose-100" onClick={() => setConfirmDisconnect(true)}>
                <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                Ngắt kết nối / Thu hồi
              </Button>
            ) : (
              <div className="mt-2.5 space-y-2 rounded-md border border-rose-300 bg-background p-3">
                <p className="font-medium text-foreground">
                  Xác nhận ngắt kết nối <strong>{connection.provider} ({connection.pageId})</strong>? Dừng thu thập dữ liệu mới — giữ nguyên toàn bộ lịch sử khách hàng &amp; CRM đã nhập.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="destructive" disabled={revoking} onClick={() => void handleDisconnect()}>
                    {revoking ? 'Đang thu hồi…' : 'Xác nhận ngắt kết nối'}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={revoking} onClick={() => setConfirmDisconnect(false)}>
                    Hủy
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
