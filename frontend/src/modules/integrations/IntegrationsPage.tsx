import { Activity, Plug, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { HttpError } from 'ra-core';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { MetricStrip, PageHeader, StatusChip } from '@/design-system/components';
import { formatUnavailableState } from '@/design-system/terminology';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { IntegrationSyncResponse } from '@/api/types';
import { ConnectionJobsPanel, type ConnectionJobsSummary } from './ConnectionJobsPanel';
import { SyntheticProviderReadPanel } from './SyntheticProviderReadPanel';
import { GovernedTagFixturePanel } from './GovernedTagFixturePanel';
import { MetaLeadQualificationPanel } from './MetaLeadQualificationPanel';
import { MetaPreLeadReview } from './MetaPreLeadReview';
import { ProviderCatalog } from './ProviderCatalog';

const apiSurfaceNames: ReadonlyMap<string, string> = new Map([
  ['tiktok-marketing', 'TikTok Marketing'], ['google-ads', 'Google Ads'], ['pancake-pos', 'Pancake POS'],
  ['zalo-oa', 'Zalo OA'], ['meta-lead-ads', 'Meta Lead Ads'], ['tiktok-campaigns', 'TikTok Campaigns'],
  ['tiktok-ad-groups', 'TikTok Ad Groups'], ['tiktok-ads', 'TikTok Ads'],
  ['meta-page-conversations', 'Meta Messenger · Hội thoại'], ['meta-page-message-history', 'Meta Messenger · Lịch sử tin nhắn'],
  ['meta-lead-forms', 'Meta Lead Forms'], ['google-ads-ad-groups', 'Google Ads Ad Groups'],
  ['pancake-pos-orders', 'Pancake POS Orders'], ['pancake-pos-product-variations', 'Pancake POS Product Variations'],
]);
const browserSurfaces = new Set(['pancake-conversations', 'meta-ads', 'hubspot-crm']);
const enrollmentStates = { active: 'Còn hiệu lực', expired: 'Hết hạn', revoked: 'Đã thu hồi' };

interface EnrollmentHealth {
  readonly enrollmentId: string; readonly providerSurface: string;
  readonly transport: { readonly state: keyof typeof enrollmentStates };
  readonly delivery: { readonly receiptCount: number }; readonly completeness: 'UNKNOWN';
}
interface ConnectorHealthReport { readonly workspaceId: string; readonly enrollments: readonly EnrollmentHealth[]; readonly truncated: boolean; }
interface SyncHealth {
  readonly streamId: string; readonly connectionId?: string; readonly provider: string; readonly state: string;
  readonly localReceiptCount: number | null; readonly quarantineCount: number | null;
  readonly lastAttemptedAt: string | null; readonly lastCommittedAt: string | null; readonly lastObservationCommittedAt?: string | null;
  readonly retryCount: number; readonly nextRetryAt: string | null; readonly failureCode: string | null; readonly gapStatus: string;
  readonly lag: 'UNKNOWN'; readonly completeness: 'UNKNOWN'; readonly replayAvailability: 'AUTHORIZED_PAGE_KEY_REPLAY_ONLY';
  readonly operatorControl?: 'pause' | 'resume' | 'recover' | null; readonly canRevoke?: boolean;
  readonly accessState?: string | null; readonly configuredCadenceMs?: number | null; readonly nextScheduledAt?: string | null;
}

function formatSyncFailure(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') return '403 PROVIDER_EXECUTION_DISABLED: Thực thi nhà cung cấp đang tắt trong môi trường này.';
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') return '409 REAUTHORIZATION_REQUIRED: Kết nối cần được cấp quyền lại trước khi đồng bộ.';
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') return '501 SYNC_NOT_SUPPORTED: Kết nối này chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.';
    return cause.message || 'Không thể kích hoạt đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi kích hoạt đồng bộ.';
}

function SyncHealthRow({
  stream,
  isAdmin,
  onRefresh,
}: {
  readonly stream: SyncHealth;
  readonly isAdmin: boolean;
  readonly onRefresh: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [syncResult, setSyncResult] = useState<IntegrationSyncResponse | null>(null);
  const [error, setError] = useState('');
  const action = stream.operatorControl;

  async function control(command: 'pause' | 'resume' | 'recover' | 'revoke') {
    if (pending || (command === 'revoke' && (!stream.canRevoke || !window.confirm('Thu hồi vĩnh viễn luồng đồng bộ này?')))) return;
    const session = northStart.generation;
    setPending(true);
    setError('');
    try {
      await northStart.request('/v1/source-integrations/sync-health/' + encodeURIComponent(stream.streamId) + '/control', {
        method: 'POST', body: JSON.stringify({ action: command }), redirectOnForbidden: false,
      });
      if (session === northStart.generation) onRefresh();
    } catch (cause) {
      if (session === northStart.generation) setError(cause instanceof Error ? cause.message : 'CONTROL_UNAVAILABLE');
    } finally {
      if (session === northStart.generation) setPending(false);
    }
  }

  async function syncNow() {
    if (pending || !stream.connectionId) return;
    const session = northStart.generation;
    setPending(true);
    setError('');
    try {
      const response = await northStart.request<IntegrationSyncResponse>(
        `/v1/integrations/connections/${encodeURIComponent(stream.connectionId)}/sync`,
        {
          method: 'POST',
          body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), mode: 'manual' }),
          redirectOnForbidden: false,
        },
      );
      if (session === northStart.generation) {
        setSyncResult(response);
        onRefresh();
      }
    } catch (cause) {
      if (session === northStart.generation) setError(formatSyncFailure(cause));
    } finally {
      if (session === northStart.generation) setPending(false);
    }
  }

  return (
    <div className="mb-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <PlatformLogo platform={stream.provider} size="sm" />
          <span>{stream.provider}</span>
        </p>
        <StatusChip
          label={stream.state}
          tone={stream.state === 'ACTIVE' || stream.state === 'IDLE' ? 'success' : stream.state === 'REVOKED' || stream.failureCode ? 'danger' : 'info'}
        />
      </div>
      <dl className="mt-2 space-y-1 break-words text-xs text-muted-foreground">
        {stream.configuredCadenceMs != null &&
          <div><dt className="inline font-medium">Chu kỳ đã cấu hình </dt><dd className="inline">{stream.configuredCadenceMs / 1000} s</dd></div>}
        {stream.nextScheduledAt &&
          <div><dt className="inline font-medium">Lịch chạy sớm nhất </dt><dd className="inline">{stream.nextScheduledAt}</dd></div>}
        {stream.accessState &&
          <div><dt className="inline font-medium">Trạng thái quyền </dt><dd className="inline">{stream.accessState}</dd></div>}
        <div><dt className="inline font-medium">Lần đồng bộ gần nhất </dt><dd className="inline">{stream.lastAttemptedAt ?? 'Chưa ghi nhận'}</dd></div>
        <div><dt className="inline font-medium">Dữ liệu xác nhận gần nhất </dt><dd className="inline">{stream.lastCommittedAt ?? 'Chưa ghi nhận'}</dd></div>
        <div><dt className="inline font-medium">Quan sát gần nhất </dt><dd className="inline">{stream.lastObservationCommittedAt ?? 'Chưa ghi nhận'}</dd></div>
        <div><dt className="inline font-medium">Số lần thử lại </dt><dd className="inline">{stream.retryCount}</dd></div>
        {stream.nextRetryAt && <div><dt className="inline font-medium">Có thể thử lại từ </dt><dd className="inline">{stream.nextRetryAt}</dd></div>}
        {stream.failureCode && <div><dt className="inline font-medium">Lỗi gần nhất </dt><dd className="inline">{stream.failureCode}</dd></div>}
        {stream.failureCode && stream.replayAvailability === 'AUTHORIZED_PAGE_KEY_REPLAY_ONLY' &&
          <div><dt className="inline font-medium">Khôi phục </dt><dd className="inline">Phát lại theo khóa trang với quyền phù hợp</dd></div>}
        <div><dt className="inline font-medium">Độ đầy đủ / độ trễ </dt><dd className="inline">Chưa xác định ({stream.completeness}) / {stream.lag}</dd></div>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        Bản ghi đã nhận: {stream.localReceiptCount ?? 'Chưa xác định'} · Cách ly: {stream.quarantineCount ?? 'Chưa xác định'} · Khoảng trống: {stream.gapStatus}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {isAdmin && stream.connectionId && stream.state !== 'REVOKED' && (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => void syncNow()}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pending ? 'Đang gửi…' : 'Đồng bộ ngay'}
          </Button>
        )}
        {action && (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { void control(action); }}>
            {{ pause: 'Tạm dừng', resume: 'Tiếp tục', recover: 'Khôi phục sau khi kết nối lại' }[action]}
          </Button>
        )}
        {stream.canRevoke && (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { void control('revoke'); }}>
            Thu hồi luồng
          </Button>
        )}
      </div>
      {syncResult && (
        <p role="status" aria-live="polite" className="mt-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
          Trạng thái: <strong>{syncResult.state}</strong> · Chế độ: <strong>{syncResult.executionMode}</strong>
          {' · '}Bản ghi: <strong>{syncResult.recordsAcquired ?? 'UNKNOWN'}</strong> (độ đầy đủ {syncResult.completeness}). {syncResult.nextAction}
        </p>
      )}
      {error && <div className="mt-2"><ErrorNotice message={error} /></div>}
    </div>
  );
}

function EnrollmentRows({ enrollments }: { enrollments: readonly EnrollmentHealth[] }) {
  return enrollments.map(enrollment => (
    <div key={enrollment.enrollmentId} className="mt-3 rounded-lg border p-3 text-sm">
      <p className="flex items-center gap-2 font-semibold"><PlatformLogo platform={enrollment.providerSurface} size="sm" /><span>{apiSurfaceNames.get(enrollment.providerSurface) ?? enrollment.providerSurface}</span></p>
      <p className="mt-2 text-xs text-muted-foreground">
        Enrollment {enrollmentStates[enrollment.transport.state] ?? 'UNKNOWN'}
        {' · '}{enrollment.delivery.receiptCount} receipt
        {' · '}Độ đầy đủ {enrollment.completeness}
      </p>
    </div>
  ));
}

export function IntegrationsPage() {
  const { generation, session } = useSession();
  const [catalogRevision, setCatalogRevision] = useState(0);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quản trị · Kênh kết nối"
        title="Trung tâm tích hợp"
        description="Kết nối kênh hội thoại, nền tảng quảng cáo và đơn hàng POS vào North Start. Mọi kết nối được kiểm soát quyền chỉ đọc và theo dõi trạng thái tập trung."
      />
      <ProviderCatalog key={generation} onConnected={() => setCatalogRevision(v => v + 1)} />
      {session.sourceIntegration && <WorkspaceIntegrations key={`${generation}-${catalogRevision}`} />}
    </div>
  );
}

function WorkspaceIntegrations() {
  const { session, generation } = useSession();
  const manage = NorthStartPermissionProvider.canManage(session);
  const admin = NorthStartPermissionProvider.canAdmin(session);
  const [receiptRevision, setReceiptRevision] = useState(0);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showTagTools, setShowTagTools] = useState(false);
  const sync = useRemote<{ workspaceId: string; items: readonly SyncHealth[]; truncated: boolean }>(
    manage ? '/v1/source-integrations/sync-health' : null, receiptRevision);
  const syncReport = manage && sync.data?.workspaceId === session.context?.workspaceId ? sync.data : undefined;
  const connections = useRemote<{ items: readonly ConnectionJobsSummary[] }>(
    admin ? '/v1/source-integrations/connections' : null, receiptRevision);
  const [hybridState, setHybridState] = useState<{
    data?: ConnectorHealthReport;
    loading: boolean;
    disabled: boolean;
    error?: string;
  }>({ loading: false, disabled: false });

  useEffect(() => {
    if (!manage || !showDiagnostics) {
      setHybridState({ loading: false, disabled: false });
      return;
    }
    let alive = true;
    const controller = new AbortController();
    setHybridState({ loading: true, disabled: false });
    northStart
      .request<ConnectorHealthReport>('/v1/integration/health', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(data => {
        if (alive) setHybridState({ data, loading: false, disabled: false });
      })
      .catch(cause => {
        if (!alive) return;
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        if (cause instanceof HttpError && cause.status === 404) {
          setHybridState({ loading: false, disabled: true });
          return;
        }
        setHybridState({
          loading: false,
          disabled: false,
          error: cause instanceof Error ? cause.message : 'Không thể tải báo cáo đo lường AIL.',
        });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [manage, showDiagnostics, receiptRevision, generation]);

  const report = manage && hybridState.data?.workspaceId === session.context?.workspaceId ? hybridState.data : undefined;
  const enrollments = report?.enrollments ?? [];
  const apiEnrollments = enrollments.filter(enrollment => apiSurfaceNames.has(enrollment.providerSurface));
  const browserEnrollments = enrollments.filter(enrollment => browserSurfaces.has(enrollment.providerSurface));
  const otherEnrollments = enrollments.filter(enrollment =>
    !apiSurfaceNames.has(enrollment.providerSurface) && !browserSurfaces.has(enrollment.providerSurface));
  const activeConnections = (connections.data?.items ?? []).filter(item => item.status === 'active');

  const summaryMetrics = [
    {
      key: 'active-connections',
      label: 'Nền tảng đã kết nối',
      value: admin ? activeConnections.length : formatUnavailableState('permission_restricted'),
      hint: admin
        ? (activeConnections.length > 0 ? 'Đang hoạt động trong không gian làm việc' : formatUnavailableState('not_connected'))
        : 'Cần quyền Quản trị viên',
      tone: (admin && activeConnections.length > 0 ? 'success' : 'neutral') as 'success' | 'neutral',
    },
    {
      key: 'sync-streams',
      label: 'Luồng đồng bộ đang theo dõi',
      value: manage
        ? (syncReport ? syncReport.items.length : sync.loading ? '…' : formatUnavailableState('not_synced'))
        : formatUnavailableState('permission_restricted'),
      hint: manage ? 'Phản ánh tình trạng đồng bộ dữ liệu nguồn' : 'Cần quyền Quản lý hoặc Quản trị viên',
      tone: 'info' as const,
    },
  ];

  const diagnosticMetrics = [
    { label: 'Tổng kết nối synthetic', value: admin ? connections.data?.items?.length ?? (connections.loading ? '…' : 'Chưa xác định') : 'Quyền Admin' },
    { label: 'Receipt API synthetic', value: report
      ? apiEnrollments.reduce((total, enrollment) => total + enrollment.delivery.receiptCount, 0)
      : manage ? (hybridState.disabled ? 'Tắt (Live)' : hybridState.loading ? '…' : 'Chưa xác định') : 'Quyền quản lý' },
    { label: 'Receipt Browser Companion', value: report
      ? browserEnrollments.reduce((total, enrollment) => total + enrollment.delivery.receiptCount, 0)
      : manage ? (hybridState.disabled ? 'Tắt (Live)' : hybridState.loading ? '…' : 'Chưa xác định') : 'Quyền quản lý' },
  ];

  return (
    <div className="space-y-6">
      <MetricStrip items={summaryMetrics} className="lg:grid-cols-2" />

      <div className="grid gap-5 lg:grid-cols-2">
        {admin && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Plug className="size-4" aria-hidden="true" /> Kết nối trong không gian làm việc
                </CardTitle>
                <Button type="button" variant="outline" size="sm" disabled={connections.loading}
                  onClick={() => setReceiptRevision(value => value + 1)}>Làm mới</Button>
              </div>
            </CardHeader>
            <CardContent>
              {connections.error ? <ErrorNotice message={connections.error} />
                : connections.loading ? <p className="text-sm text-muted-foreground">Đang tải danh sách kết nối…</p>
                  : (connections.data?.items ?? []).length > 0
                    ? <>
                      {activeConnections.length > 0 && (
                        <div className="mb-3 flex flex-wrap items-center gap-1.5" aria-label="Nền tảng đã kết nối">
                          {activeConnections.filter((c, i, list) => list.findIndex(x => x.provider === c.provider) === i).map(connection => (
                            <span key={connection.id} className="inline-flex items-center gap-1.5 rounded-full border bg-muted/30 px-2 py-0.5 text-xs font-medium"><PlatformLogo platform={connection.provider} size="sm" />{connection.provider}</span>
                          ))}
                        </div>
                      )}
                      {(connections.data?.items ?? []).map(connection => <ConnectionJobsPanel key={connection.id} connection={connection} revision={receiptRevision} onSynced={() => setReceiptRevision(value => value + 1)} />)}
                    </>
                    : <p className="text-sm text-muted-foreground">Chưa có kết nối nào trong workspace. Chọn một nền tảng phía trên để bắt đầu.</p>}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="size-4" aria-hidden="true" /> Trạng thái luồng đồng bộ
              </CardTitle>
              {manage && <Button type="button" variant="outline" size="sm" disabled={sync.loading}
                onClick={() => setReceiptRevision(value => value + 1)}>Làm mới</Button>}
            </div>
          </CardHeader>
          <CardContent>
            {!manage ? <p className="text-sm text-muted-foreground">Cần quyền Manager hoặc Admin để xem luồng đồng bộ.</p>
              : sync.error ? <ErrorNotice message={sync.error} />
                : sync.loading ? <p className="text-sm text-muted-foreground">Đang tải luồng đồng bộ…</p>
                  : !syncReport ? <p className="text-sm text-muted-foreground">Trạng thái đồng bộ UNKNOWN.</p>
                    : syncReport.items.length ? syncReport.items.map(stream => (
                      <SyncHealthRow
                        key={stream.streamId}
                        stream={stream}
                        isAdmin={admin}
                        onRefresh={() => setReceiptRevision(value => value + 1)}
                      />
                    ))
                      : <p className="text-sm text-muted-foreground">Chưa có luồng đồng bộ trong workspace.</p>}
            {syncReport?.truncated && <p className="text-xs text-muted-foreground">Báo cáo đã giới hạn số luồng.</p>}
            <p className="mt-4 text-xs text-muted-foreground">Số liệu vận hành chỉ mô tả tình trạng đồng bộ.</p>
          </CardContent>
        </Card>
      </div>

      {manage && <MetaPreLeadReview receiptRevision={receiptRevision} />}

      {manage && (
        <details
          className="rounded-xl border bg-card p-4"
          onToggle={event => setShowDiagnostics(event.currentTarget.open)}
        >
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <Wrench className="size-4 text-muted-foreground" aria-hidden="true" />
            Chẩn đoán &amp; Công cụ môi trường cách ly (Quản trị viên)
          </summary>
          {showDiagnostics && (
            <div className="mt-4 space-y-5">
              <div className="grid gap-4 md:grid-cols-3">
                {diagnosticMetrics.map(metric => (
                  <Card key={metric.label}>
                    <CardContent className="p-4">
                      <p className="text-xs text-muted-foreground">{metric.label}</p>
                      <p className="mt-2 text-xl font-semibold">{metric.value}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>

              {admin && session.context && (
                <SyntheticProviderReadPanel
                  workspaceId={session.context.workspaceId}
                  onReceipt={() => setReceiptRevision(value => value + 1)}
                />
              )}

              {admin && (
                <details
                  className="rounded-xl border bg-background p-4"
                  onToggle={event => setShowTagTools(event.currentTarget.open)}
                >
                  <summary className="cursor-pointer text-sm font-semibold">Công cụ gắn thẻ Pancake</summary>
                  {showTagTools && <div className="mt-3"><GovernedTagFixturePanel /></div>}
                </details>
              )}

              {admin && session.context && (
                <MetaLeadQualificationPanel workspaceId={session.context.workspaceId} />
              )}

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base"><Plug className="size-4" /> Đọc API synthetic</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {hybridState.disabled ? (
                      <p
                        role="status"
                        aria-live="polite"
                        data-testid="ail-telemetry-disabled"
                        className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"
                      >
                        Experimental AIL telemetry disabled (normal in live mode) · Đo lường thử nghiệm AIL đang tắt trong chế độ live.
                      </p>
                    ) : hybridState.error ? <ErrorNotice message={hybridState.error} />
                      : hybridState.loading ? <p aria-live="polite" className="text-sm text-muted-foreground">Đang tải receipt…</p>
                        : !report ? <p className="text-sm text-muted-foreground">Trạng thái báo cáo UNKNOWN.</p>
                          : <>
                            <p className="text-sm text-muted-foreground">Dữ liệu thử nghiệm. Kết nối live chưa được xác minh.</p>
                            {report.truncated && <p className="mt-3 text-xs text-muted-foreground">Báo cáo đã giới hạn số enrollment.</p>}
                            {apiEnrollments.length
                              ? <EnrollmentRows enrollments={apiEnrollments} />
                              : <p className="mt-3 text-sm text-muted-foreground">Chưa có enrollment đọc API synthetic trong báo cáo.</p>}
                            {otherEnrollments.length > 0 && <>
                              <h3 className="mt-4 text-sm font-semibold">Enrollment khác</h3>
                              <EnrollmentRows enrollments={otherEnrollments} />
                            </>}
                          </>}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="size-4" /> Browser Companion</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">Cài đặt extension: UNKNOWN.</p>
                    {hybridState.disabled ? (
                      <p
                        role="status"
                        aria-live="polite"
                        data-testid="ail-telemetry-disabled-companion"
                        className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"
                      >
                        Experimental AIL telemetry disabled (normal in live mode) · Đo lường thử nghiệm AIL đang tắt trong chế độ live.
                      </p>
                    ) : hybridState.error ? (
                      <div className="mt-3"><ErrorNotice message={hybridState.error} /></div>
                    ) : hybridState.loading ? (
                      <p aria-live="polite" className="mt-3 text-sm text-muted-foreground">Đang tải receipt…</p>
                    ) : report ? <>
                      <p className="mt-3 text-sm text-muted-foreground">Các enrollment có thể dùng Browser Companion. Tổng receipt tính theo enrollment.</p>
                      {browserEnrollments.length
                        ? <EnrollmentRows enrollments={browserEnrollments} />
                        : <p className="mt-3 text-sm text-muted-foreground">Chưa có enrollment Browser Companion trong báo cáo.</p>}
                    </> : (
                      <p className="mt-3 text-sm text-muted-foreground">Trạng thái báo cáo UNKNOWN.</p>
                    )}
                    <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-900">
                      Gửi đi: P3 SEND_UNRESOLVED · P4 NOT_TESTED · P5 NOT_VERIFIED.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </details>
      )}
    </div>
  );
}
