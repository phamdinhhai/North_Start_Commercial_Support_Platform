import { useEffect, useState } from 'react';
import {
  Activity, AlertTriangle, Check, Copy, Database, ExternalLink, KeyRound, Pause, Play,
  RefreshCw, RotateCw, ShieldAlert, ShieldCheck, Trash2, Webhook, Wrench,
} from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusChip } from '@/design-system/components';
import { northStart } from '@/providers/north-start';
import { ConnectionJobsPanel, destinationForProvider, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import { CONNECTION_HEALTH_LABELS, EPX_PROVIDER_CAPABILITIES, type ConnectionHealthState } from './epx-profiles';
import { extractErrorMessage } from './EpxInlineAppConfig';
import {
  buildConnectionRouteBindings,
  buildConnectionTypedCounts,
  friendlyProviderLabel,
  isPancakeProvider,
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  resolveConnectionNativeChannel,
} from './integration-overview-helpers';

export type ResourceDetailTabId =
  | 'overview'
  | 'data-coverage'
  | 'routes-auth'
  | 'sync-history'
  | 'webhooks'
  | 'diagnostics';

export const RESOURCE_DETAIL_TABS: readonly { readonly id: ResourceDetailTabId; readonly label: string }[] = [
  { id: 'overview', label: 'Tổng quan' },
  { id: 'data-coverage', label: 'Dữ liệu & Độ phủ' },
  { id: 'routes-auth', label: 'Tuyến & Quyền' },
  { id: 'sync-history', label: 'Đồng bộ & Lịch sử' },
  { id: 'webhooks', label: 'Webhook & Sự kiện' },
  { id: 'diagnostics', label: 'Chẩn đoán' },
];

export interface ResourceStreamSnapshot {
  readonly state?: string;
  readonly failureCode?: string | null;
  readonly lastAttemptedAt?: string | null;
  readonly lastCommittedAt?: string | null;
  readonly localReceiptCount?: number | null;
  readonly quarantineCount?: number | null;
}

function resolveCapabilities(provider: string) {
  if (provider === 'meta-ads' || provider === 'meta-page' || provider === 'meta-lead-ads') return EPX_PROVIDER_CAPABILITIES.meta;
  if (provider === 'tiktok-ads' || provider === 'tiktok') return EPX_PROVIDER_CAPABILITIES['tiktok-ads'];
  return EPX_PROVIDER_CAPABILITIES[provider] ?? [];
}

export function ResourceDetailTabs({
  tab,
  connection,
  stream,
  healthState,
  freshness,
  revision,
  confirmDisconnect,
  revoking,
  onSelectTab,
  onReconnect,
  onSetConfirmDisconnect,
  onDisconnect,
  onUpdated,
}: {
  readonly tab: ResourceDetailTabId;
  readonly connection: ConnectionJobsSummary;
  readonly stream?: ResourceStreamSnapshot;
  readonly healthState: ConnectionHealthState;
  readonly freshness: string;
  readonly revision: number;
  readonly confirmDisconnect: boolean;
  readonly revoking: boolean;
  readonly onSelectTab: (next: ResourceDetailTabId) => void;
  readonly onReconnect: () => void;
  readonly onSetConfirmDisconnect: (next: boolean) => void;
  readonly onDisconnect: () => void;
  readonly onUpdated: () => void;
}) {
  const [webhookConfirmSafe, setWebhookConfirmSafe] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookNotice, setWebhookNotice] = useState('');
  const [webhookError, setWebhookError] = useState('');
  const [webhookBinding, setWebhookBinding] = useState<{
    readonly status: 'active' | 'paused' | 'revoked';
    readonly allowedSourceIps: readonly string[];
    readonly subscribedEvents: readonly string[];
    readonly updatedAt?: string;
  } | null>(null);
  const [generatedCallbackUrl, setGeneratedCallbackUrl] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const origin = resolveConnectionDataOrigin(connection);
  const displayName = resolveConnectionDisplayName(connection);
  const nativeChannel = resolveConnectionNativeChannel(connection);
  const typedCounts = buildConnectionTypedCounts(connection, stream?.localReceiptCount);
  const routeBindings = buildConnectionRouteBindings(connection);
  const destination = destinationForProvider(connection.provider);
  const capabilities = resolveCapabilities(connection.provider);
  const isPancake = isPancakeProvider(connection.provider);
  const quarantined = connection.delivery?.quarantineCount ?? stream?.quarantineCount ?? 0;

  useEffect(() => {
    if (tab !== 'webhooks' || !isPancake) return;
    let alive = true;
    const controller = new AbortController();
    northStart
      .request<{
        readonly items?: readonly {
          readonly connectionId: string;
          readonly status: 'active' | 'paused' | 'revoked';
          readonly allowedSourceIps: readonly string[];
          readonly subscribedEvents: readonly string[];
          readonly updatedAt?: string;
        }[];
      }>('/v1/integrations/pancake/webhooks', { signal: controller.signal, redirectOnForbidden: false })
      .then((res) => {
        if (!alive) return;
        const found = (res.items ?? []).find((item) => item.connectionId === connection.id) ?? null;
        setWebhookBinding(found);
      })
      .catch(() => {
        if (alive) setWebhookBinding(null);
      });
    return () => { alive = false; controller.abort(); };
  }, [tab, isPancake, connection.id, revision]);

  async function mutatePancakeWebhook(action: 'register' | 'pause' | 'resume' | 'rotate' | 'revoke') {
    if (webhookBusy || connection.status !== 'active') return;
    if ((action === 'register' || action === 'rotate') && !webhookConfirmSafe) {
      setWebhookError('Vui lòng xác nhận đã kiểm tra và không ghi đè callback n8n/chatbot hiện có trước khi đăng ký.');
      return;
    }
    if (action === 'revoke' && typeof window !== 'undefined' && !window.confirm('Thu hồi đường dẫn Webhook Pancake hiện tại? Bạn sẽ cần đăng ký lại để cấp secret mới.')) {
      return;
    }
    const ticket = northStart.generation;
    setWebhookBusy(true);
    setWebhookError('');
    setWebhookNotice('');
    setCopiedCallback(false);
    try {
      const endpoint = action === 'pause'
        ? `/v1/integrations/pancake/webhooks/${encodeURIComponent(connection.id)}/pause`
        : action === 'resume'
          ? `/v1/integrations/pancake/webhooks/${encodeURIComponent(connection.id)}/resume`
          : action === 'revoke'
            ? `/v1/integrations/pancake/webhooks/${encodeURIComponent(connection.id)}/revoke`
            : action === 'rotate'
              ? `/v1/integrations/pancake/webhooks/${encodeURIComponent(connection.id)}/rotate`
              : `/v1/integrations/pancake/webhooks/${encodeURIComponent(connection.id)}/register`;
      const body = action === 'register' || action === 'rotate'
        ? JSON.stringify({ pageId: connection.pageId, confirmNoOverwrite: webhookConfirmSafe })
        : '{}';
      const res = await northStart.request<{
        readonly binding?: {
          readonly status: 'active' | 'paused' | 'revoked';
          readonly allowedSourceIps: readonly string[];
          readonly subscribedEvents: readonly string[];
          readonly updatedAt?: string;
        };
        readonly callbackPath?: string;
      }>(endpoint, {
        method: 'POST',
        body,
        redirectOnForbidden: false,
      });
      if (ticket === northStart.generation) {
        if (res.binding) setWebhookBinding(res.binding);
        if (res.callbackPath) {
          const fullUrl = typeof window !== 'undefined' ? `${window.location.origin}${res.callbackPath}` : res.callbackPath;
          setGeneratedCallbackUrl(fullUrl);
        } else if (action === 'pause' || action === 'revoke') {
          setGeneratedCallbackUrl(null);
        }
        setWebhookNotice(
          action === 'pause'
            ? 'Đã tạm dừng nhận sự kiện Webhook Pancake cho kết nối này.'
            : action === 'resume'
              ? 'Đã tiếp tục nhận sự kiện Webhook Pancake cho kết nối này.'
              : action === 'revoke'
                ? 'Đã thu hồi Webhook Pancake. Secret cũ không còn hiệu lực; hãy đăng ký lại nếu cần cấp URL mới.'
                : action === 'rotate'
                  ? 'Đã xoay vòng đường dẫn bí mật Webhook Pancake mới. Hãy dán URL mới vào cài đặt Trang trên Pancake (chỉ hiển thị 1 lần).'
                  : 'Đã đăng ký Webhook Pancake với đường dẫn bí mật riêng. Hãy sao chép và dán URL bên dưới vào Pancake (chỉ hiển thị 1 lần).',
        );
        onUpdated();
      }
    } catch (cause) {
      if (ticket === northStart.generation) {
        setWebhookError(extractErrorMessage(cause, 'Không thể cập nhật trạng thái Webhook Pancake lúc này.'));
      }
    } finally {
      if (ticket === northStart.generation) setWebhookBusy(false);
    }
  }

  if (tab === 'overview') {
    return (
      <div className="space-y-4" data-testid="epx-conn-tab-overview">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {typedCounts.map((chip) => (
            <div key={chip.key} className="rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-[11px] font-medium text-muted-foreground">{chip.label}</p>
              <p className="mt-1 text-base font-semibold tabular-nums text-foreground">{chip.value}</p>
            </div>
          ))}
          <div className="rounded-lg border border-border bg-muted/20 p-3">
            <p className="text-[11px] font-medium text-muted-foreground">Bản ghi cách ly / cần kiểm tra</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-foreground">{quarantined}</p>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <Activity className="size-4 text-primary" aria-hidden="true" />
                Định danh nguồn &amp; Độ mới dữ liệu
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="font-medium text-foreground">{freshness}</p>
              <dl className="grid gap-1 text-muted-foreground sm:grid-cols-2">
                <div><dt className="inline font-medium text-foreground">Tên nguồn: </dt><dd className="inline">{displayName}</dd></div>
                <div><dt className="inline font-medium text-foreground">Kênh / Nền tảng: </dt><dd className="inline">{nativeChannel}</dd></div>
                <div><dt className="inline font-medium text-foreground">Nguồn dữ liệu: </dt><dd className="inline">{origin === 'live' ? 'Dữ liệu thật (Live)' : 'Dữ liệu mẫu (Synthetic)'}</dd></div>
                <div><dt className="inline font-medium text-foreground">Trạng thái: </dt><dd className="inline">{CONNECTION_HEALTH_LABELS[healthState]}</dd></div>
                <div><dt className="inline font-medium text-foreground">Thử đồng bộ gần nhất: </dt><dd className="inline">{stream?.lastAttemptedAt ?? 'Chưa ghi nhận'}</dd></div>
                <div><dt className="inline font-medium text-foreground">Thành công gần nhất: </dt><dd className="inline">{connection.delivery?.lastReceiptAt ?? stream?.lastCommittedAt ?? 'Chưa ghi nhận'}</dd></div>
              </dl>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button type="button" size="sm" onClick={() => onSelectTab('sync-history')}>
                  <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />Đồng bộ ngay / Bù lịch sử
                </Button>
                <Link to={destination.to} className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent">
                  <ExternalLink className="size-3.5" aria-hidden="true" />{destination.label}
                </Link>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <ShieldCheck className="size-4 text-emerald-600" aria-hidden="true" />
                Ranh giới bảo mật chỉ đọc &amp; Kiểm toán
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>North Start chỉ đọc dữ liệu đã cấp phép cho <strong>{friendlyProviderLabel(connection.provider)}</strong> để phục vụ Hộp thư, Quảng cáo và Khách hàng 360.</p>
              <p>Số biên nhận phản ánh số lượt ghi nhận tại lớp thu thập, tách biệt hoàn toàn với số hội thoại/chiến dịch đã hợp nhất (không đánh đồng biên nhận với tổng bản ghi nguồn).</p>
              <p>Vị trí thực thi: <strong>{connection.runtimeLocation === 'local-companion' ? 'Máy trạm cục bộ (Local Companion)' : 'Máy chủ North Start'}</strong>.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  if (tab === 'data-coverage') {
    const datasets = connection.selectedDatasets?.length ? connection.selectedDatasets : ['Cốt lõi mặc định (chỉ đọc)'];
    const cov = connection.dateCoverage;
    return (
      <div className="space-y-4 text-xs" data-testid="epx-conn-tab-data-coverage">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border bg-muted/15 p-3.5 space-y-2">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <Database className="size-4 text-primary" aria-hidden="true" />Tập dữ liệu đã chọn &amp; Phạm vi ngày thực thu
            </p>
            <div className="flex flex-wrap gap-1.5">
              {datasets.map((ds) => <span key={ds} className="rounded bg-primary/10 px-2 py-0.5 font-medium text-primary">{ds}</span>)}
            </div>
            <dl className="space-y-1 text-muted-foreground pt-1">
              <div><dt className="inline font-medium text-foreground">Khoảng ngày thực thu (dateCoverage): </dt><dd className="inline">{cov?.effectiveSince && cov?.effectiveUntil ? `${cov.effectiveSince} → ${cov.effectiveUntil}` : 'Chưa ghi nhận khoảng ngày (chờ lượt đồng bộ)'}</dd></div>
              <div><dt className="inline font-medium text-foreground">Chế độ lịch sử: </dt><dd className="inline">{cov?.historyMode ?? 'Mặc định theo cấu hình'}</dd></div>
              {cov?.boundedByProviderLimit && <div className="text-amber-800">Lưu ý: Nền tảng nguồn giới hạn độ sâu lịch sử tối đa cho lượt thu thập này.</div>}
            </dl>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 space-y-1.5 text-amber-950">
            <p className="font-semibold">Giải thích độ phủ nguồn: UNKNOWN</p>
            <p className="leading-5">
              API nhà cung cấp không cung cấp mẫu số tổng thực tế một cách đáng tin cậy theo thời gian thực. Do đó North Start luôn hiển thị độ phủ đối soát là <strong>UNKNOWN</strong> thay vì tự tính phần trăm giả, cho đến khi đối soát với báo cáo xuất gốc (CSV / kiểm toán).
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {(capabilities.length > 0 ? capabilities : [{ id: 'default', label: `Phân hệ đích ${friendlyProviderLabel(connection.provider)}`, summary: 'Dữ liệu chỉ đọc hiển thị tại phân hệ nghiệp vụ tương ứng.', destinationLabel: destination.label.replace(/^Mở\s+/, ''), destinationRoute: destination.to }]).map((cap) => (
            <div key={cap.id} className="rounded-lg border bg-background p-3">
              <p className="font-semibold text-foreground">{cap.label}</p>
              <p className="mt-1 leading-5 text-muted-foreground">{cap.summary}</p>
              <Link to={cap.destinationRoute} className="mt-2 inline-flex items-center gap-1 font-medium text-primary hover:underline">
                Mở {cap.destinationLabel} <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (tab === 'routes-auth') {
    return (
      <div className="space-y-4 text-xs" data-testid="epx-conn-tab-routes-auth">
        <div className="rounded-lg border bg-background p-3.5 space-y-2.5">
          <p className="font-semibold text-foreground">Liên kết đa tuyến (REST API · MCP · Webhook · Export)</p>
          <ul className="divide-y divide-border/70">
            {routeBindings.map((rb) => (
              <li key={rb.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{rb.family} — {rb.title}</p>
                  <p className="text-[11px] text-muted-foreground">{rb.toggleDisclosure}</p>
                </div>
                <StatusChip label={rb.active ? 'Đang bật' : 'Chưa kích hoạt'} tone={rb.active ? 'success' : 'neutral'} />
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border bg-muted/15 p-3.5 space-y-2">
            <p className="flex items-center gap-1.5 font-semibold text-foreground"><KeyRound className="size-4 text-primary" aria-hidden="true" />Phiên bản thông tin xác thực &amp; Hết hạn</p>
            <dl className="space-y-1 text-muted-foreground">
              <div><dt className="inline font-medium text-foreground">Phiên bản credential: </dt><dd className="inline">{connection.credentialVersion != null ? `v${connection.credentialVersion}` : 'Đang lưu mã hóa trên máy chủ'}</dd></div>
              <div><dt className="inline font-medium text-foreground">Thời hạn dự kiến: </dt><dd className="inline">{connection.credentialExpiresAt ?? 'Chưa rõ / Không có hạn cố định'}</dd></div>
              <div><dt className="inline font-medium text-foreground">Bảo mật: </dt><dd className="inline">Mã truy cập không bao giờ hiển thị lại trên trình duyệt.</dd></div>
            </dl>
            <Button type="button" size="sm" variant="outline" onClick={onReconnect}>Kết nối lại / Xoay vòng mã truy cập</Button>
          </div>
          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 text-rose-950 space-y-2">
            <p className="flex items-center gap-1.5 font-semibold"><ShieldAlert className="size-4 shrink-0 text-rose-700" aria-hidden="true" />Ngắt kết nối &amp; Thu hồi quyền thu thập</p>
            <p className="leading-5"><strong>Dừng thu thập dữ liệu mới — giữ nguyên toàn bộ lịch sử khách hàng &amp; CRM đã nhập.</strong></p>
            {connection.status === 'revoked' ? (
              <p className="font-medium text-muted-foreground">Kết nối này đã được thu hồi.</p>
            ) : !confirmDisconnect ? (
              <Button type="button" size="sm" variant="outline" className="border-rose-300 text-rose-800 hover:bg-rose-100" onClick={() => onSetConfirmDisconnect(true)}>
                <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />Ngắt kết nối / Thu hồi
              </Button>
            ) : (
              <div className="space-y-2 rounded-md border border-rose-300 bg-background p-3">
                <p className="font-medium text-foreground">Xác nhận ngắt kết nối <strong>{displayName}</strong>?</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="destructive" disabled={revoking} onClick={onDisconnect}>{revoking ? 'Đang thu hồi…' : 'Xác nhận ngắt kết nối'}</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={revoking} onClick={() => onSetConfirmDisconnect(false)}>Hủy</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (tab === 'sync-history') {
    return (
      <div data-testid="epx-conn-tab-sync">
        <ConnectionJobsPanel connection={connection} revision={revision} onSynced={onUpdated} />
      </div>
    );
  }

  if (tab === 'webhooks') {
    return (
      <div className="space-y-3 text-xs" data-testid="epx-conn-tab-webhooks">
        {isPancake ? (
          <>
            <div className="rounded-lg border border-amber-300 bg-amber-50/80 p-3.5 text-amber-950 space-y-1.5" data-testid="pancake-webhook-warning">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="size-4 shrink-0 text-amber-700" aria-hidden="true" />
                Cảnh báo quan trọng: KHÔNG ghi đè callback n8n / chatbot đang chạy
              </p>
              <p className="leading-5">
                Mỗi Trang Pancake chỉ hỗ trợ <strong>1 slot bổ sung/Trang</strong>. Trước khi đăng ký Webhook cho North Start, quản trị viên cần đảm bảo không ghi đè hoặc làm gián đoạn callback hiện có của n8n, chatbot hoặc hệ thống tự động khác.
              </p>
            </div>
            <div className="rounded-lg border bg-background p-3.5 space-y-2" data-testid="pancake-webhook-checklist">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 font-semibold text-foreground"><Webhook className="size-4 text-primary" aria-hidden="true" />Danh sách kiểm tra Webhook Pancake Chat</p>
                <StatusChip
                  label={
                    webhookBinding?.status === 'active'
                      ? 'Webhook đang bật'
                      : webhookBinding?.status === 'paused'
                        ? 'Webhook đang tạm dừng'
                        : webhookBinding?.status === 'revoked'
                          ? 'Webhook đã thu hồi'
                          : 'Chưa đăng ký Webhook'
                  }
                  tone={webhookBinding?.status === 'active' ? 'success' : webhookBinding?.status === 'paused' ? 'warning' : webhookBinding?.status === 'revoked' ? 'danger' : 'neutral'}
                />
              </div>
              {webhookBinding && (
                <p className="text-[11px] text-muted-foreground">
                  Sự kiện đăng ký: <strong>{webhookBinding.subscribedEvents.join(', ')}</strong> · IP cho phép:{' '}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">{webhookBinding.allowedSourceIps.join(', ')}</code>
                </p>
              )}
              <ul className="list-disc space-y-1.5 pl-4 text-muted-foreground">
                <li><strong>Điểm cuối HTTPS công khai:</strong> Tên miền triển khai North Start phải truy cập được công khai qua HTTPS hợp lệ.</li>
                <li><strong>IP nguồn cố định của Pancake:</strong> Chỉ tiếp nhận yêu cầu đến từ IP chính thức <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">203.171.22.6</code>.</li>
                <li><strong>Cơ chế xác thực (không có HMAC):</strong> Pancake Chat không gửi chữ ký HMAC; North Start bảo vệ bằng <strong>đường dẫn bí mật riêng theo từng kết nối (per-connection path secret)</strong> và chỉ hiển thị 1 lần ngay khi tạo/xoay secret.</li>
                <li><strong>Giới hạn slot:</strong> Tối đa <strong>1 slot bổ sung/Trang</strong> — chỉ bật cho các Trang cần đồng bộ thời gian thực.</li>
              </ul>
              <label className="mt-2 flex cursor-pointer items-start gap-2 rounded-md border border-border/80 bg-muted/20 p-2.5">
                <input type="checkbox" checked={webhookConfirmSafe} onChange={(e) => setWebhookConfirmSafe(e.target.checked)} data-testid="pancake-webhook-confirm-safe" className="mt-0.5 size-3.5 accent-primary" />
                <span className="text-foreground">Tôi đã kiểm tra cài đặt Trang trên Pancake và xác nhận việc đăng ký sẽ <strong>không ghi đè callback n8n / chatbot hiện có</strong>.</span>
              </label>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button type="button" size="sm" disabled={webhookBusy || connection.status !== 'active'} onClick={() => void mutatePancakeWebhook('register')} data-testid="pancake-webhook-register-btn">
                  <Play className="mr-1.5 size-3.5" aria-hidden="true" />{webhookBusy ? 'Đang gửi…' : 'Đăng ký Webhook Pancake'}
                </Button>
                {webhookBinding?.status === 'active' && (
                  <Button type="button" size="sm" variant="outline" disabled={webhookBusy || connection.status !== 'active'} onClick={() => void mutatePancakeWebhook('rotate')} data-testid="pancake-webhook-rotate-btn">
                    <RotateCw className="mr-1.5 size-3.5" aria-hidden="true" />Xoay URL bí mật
                  </Button>
                )}
                {webhookBinding?.status === 'paused' && (
                  <Button type="button" size="sm" variant="outline" disabled={webhookBusy || connection.status !== 'active'} onClick={() => void mutatePancakeWebhook('resume')} data-testid="pancake-webhook-resume-btn">
                    <Play className="mr-1.5 size-3.5" aria-hidden="true" />Tiếp tục Webhook
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" disabled={webhookBusy || connection.status !== 'active' || !webhookBinding || webhookBinding.status !== 'active'} onClick={() => void mutatePancakeWebhook('pause')} data-testid="pancake-webhook-pause-btn">
                  <Pause className="mr-1.5 size-3.5" aria-hidden="true" />Tạm dừng Webhook
                </Button>
                {webhookBinding && webhookBinding.status !== 'revoked' && (
                  <Button type="button" size="sm" variant="outline" className="text-rose-700 hover:text-rose-800" disabled={webhookBusy || connection.status !== 'active'} onClick={() => void mutatePancakeWebhook('revoke')} data-testid="pancake-webhook-revoke-btn">
                    <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />Thu hồi Webhook
                  </Button>
                )}
              </div>
              {generatedCallbackUrl && (
                <div className="space-y-1.5 rounded-md border border-emerald-300 bg-emerald-50/70 p-2.5" data-testid="pancake-webhook-callback-box">
                  <p className="font-semibold text-emerald-950">Callback URL (chỉ hiển thị 1 lần — dán vào Cài đặt → Công cụ → Webhook trên Pancake):</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 overflow-x-auto rounded border border-emerald-200 bg-white px-2 py-1 font-mono text-[11px] text-foreground">{generatedCallbackUrl}</code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard?.writeText(generatedCallbackUrl);
                        setCopiedCallback(true);
                      }}
                    >
                      {copiedCallback ? <Check className="mr-1 size-3.5 text-emerald-700" /> : <Copy className="mr-1 size-3.5" />}
                      {copiedCallback ? 'Đã chép' : 'Sao chép'}
                    </Button>
                  </div>
                </div>
              )}
              {webhookNotice && <p role="status" className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-emerald-900">{webhookNotice}</p>}
              {webhookError && <p role="alert" className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-800">{webhookError}</p>}
            </div>
          </>
        ) : (
          <div className="rounded-lg border bg-muted/15 p-3.5 text-muted-foreground">
            <p className="font-semibold text-foreground">Sự kiện Webhook · {friendlyProviderLabel(connection.provider)}</p>
            <p className="mt-1">Kết nối hiện vận hành theo chế độ đọc định kỳ (polling chỉ đọc) có lưu dấu mốc tiếp tục. Không mở điểm nhận Webhook công khai khi nền tảng không yêu cầu.</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs" data-testid="epx-conn-tab-diagnostics">
      <div className="rounded-lg border bg-muted/15 p-3.5 space-y-2">
        <p className="flex items-center gap-1.5 font-semibold text-foreground"><Wrench className="size-4 text-muted-foreground" aria-hidden="true" />Chẩn đoán kỹ thuật (Tách khỏi tổng quan vận hành)</p>
        <dl className="grid gap-1.5 font-mono text-[11px] text-muted-foreground sm:grid-cols-2">
          <div><dt className="inline font-sans font-medium text-foreground">Connection ID: </dt><dd className="inline break-all">{connection.id}</dd></div>
          <div><dt className="inline font-sans font-medium text-foreground">Native Resource / Page ID: </dt><dd className="inline break-all">{connection.pageId}</dd></div>
          <div><dt className="inline font-sans font-medium text-foreground">Provider: </dt><dd className="inline">{connection.provider}</dd></div>
          <div><dt className="inline font-sans font-medium text-foreground">Route ID: </dt><dd className="inline">{connection.route}</dd></div>
          <div><dt className="inline font-sans font-medium text-foreground">Data Origin: </dt><dd className="inline">{origin}</dd></div>
          <div><dt className="inline font-sans font-medium text-foreground">Stream State / Failure Code: </dt><dd className="inline">{stream?.state ?? 'NONE'} / {stream?.failureCode ?? 'NONE'}</dd></div>
        </dl>
      </div>
    </div>
  );
}
