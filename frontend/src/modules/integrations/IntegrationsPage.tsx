import { Activity, ChevronRight, ExternalLink, Plug, Plus, RefreshCw, Settings2, ShieldCheck, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { HttpError } from 'ra-core';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { PageHeader, StatusChip } from '@/design-system/components';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { IntegrationSyncResponse } from '@/api/types';
import { ConnectionJobsPanel, destinationForProvider } from './ConnectionJobsPanel';
import { SyntheticProviderReadPanel } from './SyntheticProviderReadPanel';
import { GovernedTagFixturePanel } from './GovernedTagFixturePanel';
import { MetaLeadQualificationPanel } from './MetaLeadQualificationPanel';
import { MetaPreLeadReview } from './MetaPreLeadReview';
import { ProviderCatalog } from './ProviderCatalog';
import { deriveConnectionHealth, EpxConnectionWorkspace } from './EpxConnectionWorkspace';
import { CONNECTION_HEALTH_LABELS, formatSyncOutcomeSummary } from './epx-profiles';
import {
  CATALOG_SHOWCASE_ITEMS,
  resolveRecommendedConnectorId,
  toConnectionSummariesFromEligibility,
  useIntegrationEligibility,
  useWorkspaceConnections,
} from './epx-eligibility';
import { IntegrationGuideDrawer, IntegrationGuideTrigger } from './IntegrationGuideDrawer';
import { ParentAccountsStrip } from './ParentAccountsStrip';
import { AdaptiveRouteCoverageSection } from './AdaptiveRouteCoverageCard';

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
type IntegrationTab = 'connections' | 'discover' | 'sync';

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
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') return 'Kết nối chưa được bật cho không gian này. Vui lòng liên hệ quản trị viên hệ thống.';
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') return 'Kết nối cần được cấp quyền lại trước khi đồng bộ.';
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') return '501 SYNC_NOT_SUPPORTED: Kết nối này chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.';
    return cause.message || 'Không thể kích hoạt đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi kích hoạt đồng bộ.';
}

function SyncHealthRow({ stream, isAdmin, onRefresh }: { readonly stream: SyncHealth; readonly isAdmin: boolean; readonly onRefresh: () => void }) {
  const [pending, setPending] = useState(false);
  const [syncResult, setSyncResult] = useState<IntegrationSyncResponse | null>(null);
  const [error, setError] = useState('');
  const action = stream.operatorControl;

  async function control(command: 'pause' | 'resume' | 'recover' | 'revoke') {
    if (pending || (command === 'revoke' && (!stream.canRevoke || !window.confirm('Thu hồi vĩnh viễn luồng đồng bộ này?')))) return;
    const ticket = northStart.generation; setPending(true); setError('');
    try {
      await northStart.request('/v1/source-integrations/sync-health/' + encodeURIComponent(stream.streamId) + '/control', {
        method: 'POST', body: JSON.stringify({ action: command }), redirectOnForbidden: false,
      });
      if (ticket === northStart.generation) onRefresh();
    } catch (cause) { if (ticket === northStart.generation) setError(cause instanceof Error ? cause.message : 'CONTROL_UNAVAILABLE'); }
    finally { if (ticket === northStart.generation) setPending(false); }
  }

  async function syncNow() {
    if (pending || !stream.connectionId) return;
    const ticket = northStart.generation; setPending(true); setError('');
    try {
      const res = await northStart.request<IntegrationSyncResponse>(`/v1/integrations/connections/${encodeURIComponent(stream.connectionId)}/sync`, {
        method: 'POST', body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), mode: 'manual' }), redirectOnForbidden: false,
      });
      if (ticket === northStart.generation) { setSyncResult(res); onRefresh(); }
    } catch (cause) { if (ticket === northStart.generation) setError(formatSyncFailure(cause)); }
    finally { if (ticket === northStart.generation) setPending(false); }
  }

  return (
    <div className="mb-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold"><PlatformLogo platform={stream.provider} size="sm" /><span>{stream.provider}</span></p>
        <StatusChip label={stream.state} tone={stream.state === 'ACTIVE' || stream.state === 'IDLE' ? 'success' : stream.state === 'REVOKED' || stream.failureCode ? 'danger' : 'info'} />
      </div>
      <dl className="mt-2 grid gap-1 break-words text-xs text-muted-foreground sm:grid-cols-2">
        {stream.configuredCadenceMs != null && <div><dt className="inline font-medium">Chu kỳ: </dt><dd className="inline">{stream.configuredCadenceMs / 1000}s</dd></div>}
        {stream.nextScheduledAt && <div><dt className="inline font-medium">Lịch sớm nhất: </dt><dd className="inline">{stream.nextScheduledAt}</dd></div>}
        <div><dt className="inline font-medium">Đồng bộ gần nhất: </dt><dd className="inline">{stream.lastAttemptedAt ?? 'Chưa ghi nhận'}</dd></div>
        <div><dt className="inline font-medium">Xác nhận gần nhất: </dt><dd className="inline">{stream.lastCommittedAt ?? 'Chưa ghi nhận'}</dd></div>
        <div><dt className="inline font-medium">Bản ghi / Cách ly: </dt><dd className="inline">{stream.localReceiptCount ?? 'Chưa xác định'} / {stream.quarantineCount ?? 'Chưa xác định'}</dd></div>
        <div><dt className="inline font-medium">Độ đầy đủ / Trễ: </dt><dd className="inline">{stream.completeness} / {stream.lag}</dd></div>
        {stream.failureCode && <div className="sm:col-span-2 text-rose-700"><dt className="inline font-medium">Lỗi gần nhất: </dt><dd className="inline">{stream.failureCode}</dd></div>}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        {isAdmin && stream.connectionId && stream.state !== 'REVOKED' && (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => void syncNow()}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />{pending ? 'Đang gửi…' : 'Đồng bộ ngay'}
          </Button>
        )}
        {action && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { void control(action); }}>{{ pause: 'Tạm dừng', resume: 'Tiếp tục', recover: 'Khôi phục' }[action]}</Button>}
        {stream.canRevoke && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => { void control('revoke'); }}>Thu hồi luồng</Button>}
      </div>
      {syncResult && (
        <p aria-live="polite" className="mt-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
          {formatSyncOutcomeSummary({
            fetched: syncResult.counts?.recordsAcquired ?? syncResult.recordsAcquired,
            persisted: syncResult.counts?.newlyAdmitted,
            duplicates: syncResult.counts?.duplicates,
            failed: syncResult.counts?.failedRecords,
          })} {syncResult.nextAction}
        </p>
      )}
      {error && <div className="mt-2"><ErrorNotice message={error} /></div>}
    </div>
  );
}

function EnrollmentRows({ enrollments }: { enrollments: readonly EnrollmentHealth[] }) {
  return enrollments.map(e => (
    <div key={e.enrollmentId} className="mt-3 rounded-lg border p-3 text-sm">
      <p className="flex items-center gap-2 font-semibold"><PlatformLogo platform={e.providerSurface} size="sm" /><span>{apiSurfaceNames.get(e.providerSurface) ?? e.providerSurface}</span></p>
      <p className="mt-2 text-xs text-muted-foreground">Enrollment {enrollmentStates[e.transport.state] ?? 'UNKNOWN'} · {e.delivery.receiptCount} receipt · Độ đầy đủ {e.completeness}</p>
    </div>
  ));
}

const PRIORITY_QUICK_CONNECT = CATALOG_SHOWCASE_ITEMS.filter((item) => item.group === 'priority');

export function IntegrationsPage() {
  const { generation, session } = useSession();
  const location = useLocation();
  const manage = NorthStartPermissionProvider.canManage(session);
  const admin = NorthStartPermissionProvider.canAdmin(session);
  const hasOAuthReturn = /[?&](oauthGrant|mcpGrant|oauthError)=/.test(location.search);

  const [revision, setRevision] = useState(0);
  const [activeTab, setActiveTab] = useState<IntegrationTab>(hasOAuthReturn ? 'discover' : 'connections');
  const [managedConnectionId, setManagedConnectionId] = useState<string | null>(null);
  const [discoverSelection, setDiscoverSelection] = useState<{ readonly providerId?: string; readonly connectorId?: string; readonly parentAccountId?: string; readonly expandAll?: boolean }>({});
  const [focusSearchToken, setFocusSearchToken] = useState(0);
  const [showGuideDrawer, setShowGuideDrawer] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showTagTools, setShowTagTools] = useState(false);

  const sourceEnabled = Boolean(session.sourceIntegration);
  const sync = useRemote<{ workspaceId: string; items: readonly SyncHealth[]; truncated: boolean }>(sourceEnabled && manage ? '/v1/source-integrations/sync-health' : null, revision);
  const syncReport = manage && sync.data?.workspaceId === session.context?.workspaceId ? sync.data : undefined;

  // Authoritative workspace-scoped projections shared across `Kết nối của tôi` and `Khám phá`
  const eligibility = useIntegrationEligibility(true, revision, session.context?.workspaceId);
  const connections = useWorkspaceConnections(admin, revision);
  const eligibilityConnections = toConnectionSummariesFromEligibility(eligibility.data);
  const connectionList = connections.items.length > 0 ? connections.items : eligibilityConnections;
  const activeConnections = connectionList.filter((item) => item.status === 'active');
  const truthfulConnectionCount = eligibility.data
    ? eligibility.data.workspaceActiveConnectionCount
    : (connections.loaded ? activeConnections.length : 0);

  useEffect(() => {
    setManagedConnectionId(null);
    setActiveTab(hasOAuthReturn ? 'discover' : 'connections');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only on session change; OAuth-return params are stripped by the catalog after it consumes them
  }, [generation]);

  useEffect(() => {
    if (hasOAuthReturn) setActiveTab('discover');
  }, [hasOAuthReturn]);

  const [hybridState, setHybridState] = useState<{ data?: ConnectorHealthReport; loading: boolean; disabled: boolean; error?: string }>({ loading: false, disabled: false });
  useEffect(() => {
    if (!sourceEnabled || !manage || !showDiagnostics) { setHybridState({ loading: false, disabled: false }); return; }
    let alive = true;
    const controller = new AbortController();
    setHybridState({ loading: true, disabled: false });
    northStart.request<ConnectorHealthReport>('/v1/integration/health', { signal: controller.signal, redirectOnForbidden: false })
      .then(data => { if (alive) setHybridState({ data, loading: false, disabled: false }); })
      .catch(cause => {
        if (!alive || (cause instanceof DOMException && cause.name === 'AbortError')) return;
        if (cause instanceof HttpError && cause.status === 404) { setHybridState({ loading: false, disabled: true }); return; }
        setHybridState({ loading: false, disabled: false, error: cause instanceof Error ? cause.message : 'Không thể tải báo cáo đo lường AIL.' });
      });
    return () => { alive = false; controller.abort(); };
  }, [sourceEnabled, manage, showDiagnostics, revision, generation]);

  const report = manage && hybridState.data?.workspaceId === session.context?.workspaceId ? hybridState.data : undefined;
  const enrollments = report?.enrollments ?? [];
  const apiEnrollments = enrollments.filter(e => apiSurfaceNames.has(e.providerSurface));
  const browserEnrollments = enrollments.filter(e => browserSurfaces.has(e.providerSurface));
  const otherEnrollments = enrollments.filter(e => !apiSurfaceNames.has(e.providerSurface) && !browserSurfaces.has(e.providerSurface));
  const managedConnection = connectionList.find(c => c.id === managedConnectionId) ?? null;

  const diagnosticMetrics = [
    { label: 'Tổng kết nối synthetic', value: admin ? (connections.loaded ? connectionList.length : connections.loading ? '…' : 'Chưa xác định') : 'Quyền Admin' },
    { label: 'Receipt API synthetic', value: report ? apiEnrollments.reduce((t, e) => t + e.delivery.receiptCount, 0) : manage ? (hybridState.disabled ? 'Tắt (Live)' : hybridState.loading ? '…' : 'Chưa xác định') : 'Quyền quản lý' },
    { label: 'Receipt Browser Companion', value: report ? browserEnrollments.reduce((t, e) => t + e.delivery.receiptCount, 0) : manage ? (hybridState.disabled ? 'Tắt (Live)' : hybridState.loading ? '…' : 'Chưa xác định') : 'Quyền quản lý' },
  ];

  const tabs: readonly { readonly id: IntegrationTab; readonly label: string; readonly count?: number }[] = [
    { id: 'connections', label: 'Kết nối của tôi', count: truthfulConnectionCount },
    { id: 'discover', label: 'Khám phá' },
    { id: 'sync', label: 'Lịch sử đồng bộ', count: syncReport?.items.length },
  ];

  function openNewConnection(selection?: { readonly providerId?: string; readonly connectorId?: string; readonly parentAccountId?: string; readonly expandAll?: boolean }) {
    setManagedConnectionId(null);
    setDiscoverSelection(selection ?? {});
    setActiveTab('discover');
    if (!selection?.providerId) setFocusSearchToken((n) => n + 1);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Kết nối"
        description="Quản lý các nền tảng và nguồn dữ liệu của bạn."
        actions={(
          <Button type="button" size="sm" onClick={() => openNewConnection()} data-testid="new-connection-cta">
            <Plus className="mr-1.5 size-4" aria-hidden="true" />
            Kết nối mới
          </Button>
        )}
      />

      <nav role="tablist" aria-label="Phân mục Kết nối" data-testid="epx-integration-tabs" className="flex gap-6 border-b border-border">
        {tabs.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { setActiveTab(item.id); if (item.id !== 'connections') setManagedConnectionId(null); }}
              className={`-mb-px inline-flex items-center gap-2 border-b-2 px-1 pb-2.5 text-sm transition-colors ${
                active
                  ? 'border-primary font-semibold text-primary'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${active ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {activeTab === 'connections' && (
        <section className="space-y-4" data-testid="epx-tab-connections">
          {managedConnection ? (
            <EpxConnectionWorkspace
              connection={managedConnection}
              stream={syncReport?.items.find(s => s.connectionId === managedConnection.id)}
              revision={revision}
              onBack={() => setManagedConnectionId(null)}
              onUpdated={() => setRevision(v => v + 1)}
              onReconnect={() => openNewConnection({ providerId: managedConnection.provider })}
            />
          ) : !admin ? (
            <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
              Cần quyền Quản trị viên để xem và quản lý kết nối của không gian làm việc.
            </p>
          ) : connections.error ? (
            <ErrorNotice message={connections.error} />
          ) : connections.loading && !connections.loaded ? (
            <p className="text-sm text-muted-foreground">Đang tải danh sách kết nối…</p>
          ) : connectionList.length === 0 ? (
            <div className="space-y-4">
              <ParentAccountsStrip enabled={admin} revision={revision} onManageAccount={(a) => openNewConnection({ providerId: a.providerFamily, connectorId: a.connectorId, parentAccountId: a.id })} onRevoked={() => setRevision(v => v + 1)} />
              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs" data-testid="quick-connect-list">
                <div className="border-b border-border/70 px-4 py-3">
                  <p className="text-sm font-semibold text-foreground">Bắt đầu bằng một nền tảng ưu tiên</p>
                  <p className="text-xs text-muted-foreground">Chưa có kết nối nào trong không gian làm việc. Chọn nền tảng để thiết lập trong vài bước.</p>
                </div>
                <ul className="divide-y divide-border/70">
                  {PRIORITY_QUICK_CONNECT.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => openNewConnection({ providerId: item.providerId, connectorId: resolveRecommendedConnectorId({ showcaseKey: item.key, providerId: item.providerId, defaultConnectorId: item.connectorId, eligibility: eligibility.data }) ?? item.connectorId })}
                        data-testid={`quick-connect-${item.key}`}
                        className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-muted/35"
                      >
                        <PlatformLogo platform={item.logoKey} size="md" framed className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-foreground">{item.name}</p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.subtitle}</p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary">Kết nối<ChevronRight className="size-4" aria-hidden="true" /></span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-muted/15 px-4 py-2.5 text-xs">
                  <button type="button" onClick={() => openNewConnection({ expandAll: true })} className="font-medium text-primary hover:underline">Khám phá tất cả nền tảng</button>
                  <IntegrationGuideTrigger onClick={() => setShowGuideDrawer(true)} />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <ParentAccountsStrip enabled={admin} revision={revision} onManageAccount={(a) => openNewConnection({ providerId: a.providerFamily, connectorId: a.connectorId, parentAccountId: a.id })} onRevoked={() => setRevision(v => v + 1)} />
              <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {activeConnections.length} kết nối đang hoạt động trên tổng số {connectionList.length} cấu hình trong không gian làm việc.
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => setRevision(v => v + 1)}>
                  <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />Làm mới
                </Button>
              </div>
              <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card shadow-xs">
                {connectionList.map((conn) => {
                  const health = deriveConnectionHealth(conn, syncReport?.items.find(s => s.connectionId === conn.id));
                  const dest = destinationForProvider(conn.provider);
                  return (
                    <li key={conn.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <PlatformLogo platform={conn.provider} size="md" framed />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-semibold text-foreground">{conn.provider} · {conn.pageId}</p>
                            <StatusChip label={CONNECTION_HEALTH_LABELS[health.state]} tone={health.tone} />
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">{health.freshness}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setManagedConnectionId(conn.id)}>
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
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'discover' && (
        <ProviderCatalog
          key={generation}
          initialProviderId={discoverSelection.providerId}
          initialConnectorId={discoverSelection.connectorId}
          initialParentAccountId={discoverSelection.parentAccountId}
          defaultExpandSecondary={Boolean(discoverSelection.expandAll)}
          focusSearchToken={focusSearchToken}
          workspaceConnections={connectionList}
          workspaceConnectionsLoaded={connections.loaded}
          eligibility={eligibility.data}
          eligibilityLoading={eligibility.loading}
          onRecheckEligibility={() => setRevision(v => v + 1)}
          onInitialProviderHandled={() => setDiscoverSelection((prev) => ({ expandAll: prev.expandAll }))}
          onConnected={() => setRevision(v => v + 1)}
        />
      )}

      {activeTab === 'sync' && (
        <section className="space-y-5" data-testid="epx-tab-sync">
          <div className="grid gap-5 lg:grid-cols-2">
            {admin && (
              <Card>
                <CardHeader><div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base"><Plug className="size-4" aria-hidden="true" />Tác vụ &amp; Lịch đồng bộ</CardTitle>
                  <Button type="button" variant="outline" size="sm" disabled={connections.loading} onClick={() => setRevision(v => v + 1)}>Làm mới</Button>
                </div></CardHeader>
                <CardContent>
                  {connections.error ? <ErrorNotice message={connections.error} />
                    : connections.loading && !connections.loaded ? <p className="text-sm text-muted-foreground">Đang tải danh sách kết nối…</p>
                      : connectionList.length > 0 ? connectionList.map(c => <ConnectionJobsPanel key={c.id} connection={c} revision={revision} onSynced={() => setRevision(v => v + 1)} />)
                        : <p className="text-sm text-muted-foreground">Chưa có kết nối nào để theo dõi tác vụ đồng bộ.</p>}
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader><div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base"><Activity className="size-4" aria-hidden="true" />Sức khỏe luồng đồng bộ</CardTitle>
                {manage && <Button type="button" variant="outline" size="sm" disabled={sync.loading} onClick={() => setRevision(v => v + 1)}>Làm mới</Button>}
              </div></CardHeader>
              <CardContent>
                {!manage ? <p className="text-sm text-muted-foreground">Cần quyền Manager hoặc Admin để xem luồng đồng bộ.</p>
                  : sync.error ? <ErrorNotice message={sync.error} />
                    : sync.loading ? <p className="text-sm text-muted-foreground">Đang tải luồng đồng bộ…</p>
                      : !syncReport ? <p className="text-sm text-muted-foreground">Chưa có dữ liệu đồng bộ trong không gian này.</p>
                        : syncReport.items.length ? syncReport.items.map(s => <SyncHealthRow key={s.streamId} stream={s} isAdmin={admin} onRefresh={() => setRevision(v => v + 1)} />)
                          : <p className="text-sm text-muted-foreground">Chưa có luồng đồng bộ trong không gian làm việc.</p>}
                {syncReport?.truncated && <p className="text-xs text-muted-foreground">Báo cáo đã giới hạn số luồng.</p>}
              </CardContent>
            </Card>
          </div>
          {sourceEnabled && manage && <MetaPreLeadReview receiptRevision={revision} />}
          <AdaptiveRouteCoverageSection />
          {sourceEnabled && manage && (
            <details className="rounded-xl border bg-card p-4" onToggle={event => setShowDiagnostics(event.currentTarget.open)}>
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                <Wrench className="size-4 text-muted-foreground" aria-hidden="true" />Chẩn đoán &amp; Công cụ môi trường cách ly (Quản trị viên)
              </summary>
              {showDiagnostics && (
                <div className="mt-4 space-y-5">
                  <div className="grid gap-4 md:grid-cols-3">
                    {diagnosticMetrics.map(m => <Card key={m.label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{m.label}</p><p className="mt-2 text-xl font-semibold">{m.value}</p></CardContent></Card>)}
                  </div>
                  {admin && session.context && <SyntheticProviderReadPanel workspaceId={session.context.workspaceId} onReceipt={() => setRevision(v => v + 1)} />}
                  {admin && (
                    <details className="rounded-xl border bg-background p-4" onToggle={event => setShowTagTools(event.currentTarget.open)}>
                      <summary className="cursor-pointer text-sm font-semibold">Công cụ gắn thẻ Pancake</summary>
                      {showTagTools && <div className="mt-3"><GovernedTagFixturePanel /></div>}
                    </details>
                  )}
                  {admin && session.context && <MetaLeadQualificationPanel workspaceId={session.context.workspaceId} />}
                  <div className="grid gap-5 lg:grid-cols-2">
                    <Card>
                      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Plug className="size-4" /> Đọc API synthetic</CardTitle></CardHeader>
                      <CardContent>
                        {hybridState.disabled ? (
                          <p role="status" aria-live="polite" data-testid="ail-telemetry-disabled" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                            Experimental AIL telemetry disabled (normal in live mode) · Đo lường thử nghiệm AIL đang tắt trong chế độ live.
                          </p>
                        ) : hybridState.error ? <ErrorNotice message={hybridState.error} />
                          : hybridState.loading ? <p aria-live="polite" className="text-sm text-muted-foreground">Đang tải receipt…</p>
                            : !report ? <p className="text-sm text-muted-foreground">Trạng thái báo cáo UNKNOWN.</p>
                              : <>
                                <p className="text-sm text-muted-foreground">Dữ liệu thử nghiệm. Kết nối live chưa được xác minh.</p>
                                {apiEnrollments.length ? <EnrollmentRows enrollments={apiEnrollments} /> : <p className="mt-3 text-sm text-muted-foreground">Chưa có enrollment đọc API synthetic trong báo cáo.</p>}
                                {otherEnrollments.length > 0 && <><h3 className="mt-4 text-sm font-semibold">Enrollment khác</h3><EnrollmentRows enrollments={otherEnrollments} /></>}
                              </>}
                      </CardContent>
                    </Card>
                    <Card>
                      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="size-4" /> Browser Companion</CardTitle></CardHeader>
                      <CardContent>
                        <p className="text-sm text-muted-foreground">Cài đặt extension: UNKNOWN.</p>
                        {hybridState.disabled ? (
                          <p role="status" aria-live="polite" data-testid="ail-telemetry-disabled-companion" className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                            Experimental AIL telemetry disabled (normal in live mode) · Đo lường thử nghiệm AIL đang tắt trong chế độ live.
                          </p>
                        ) : hybridState.error ? <div className="mt-3"><ErrorNotice message={hybridState.error} /></div>
                          : hybridState.loading ? <p aria-live="polite" className="mt-3 text-sm text-muted-foreground">Đang tải receipt…</p>
                            : report ? (browserEnrollments.length ? <EnrollmentRows enrollments={browserEnrollments} /> : <p className="mt-3 text-sm text-muted-foreground">Chưa có enrollment Browser Companion trong báo cáo.</p>)
                              : <p className="mt-3 text-sm text-muted-foreground">Trạng thái báo cáo UNKNOWN.</p>}
                        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-900">Gửi đi: P3 SEND_UNRESOLVED · P4 NOT_TESTED · P5 NOT_VERIFIED.</p>
                      </CardContent>
                    </Card>
                  </div>
                </div>
              )}
            </details>
          )}
        </section>
      )}

      <IntegrationGuideDrawer open={showGuideDrawer} onOpenChange={setShowGuideDrawer} />
    </div>
  );
}
