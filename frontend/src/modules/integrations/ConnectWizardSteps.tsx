import { useState } from 'react';
import { AlertCircle, BookOpen, Check, CheckCircle2, ChevronDown, ExternalLink, HelpCircle, Lock, Plus, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { northStart } from '@/providers/north-start';
import type { ConnectorManifest, ProviderCatalogEntry } from './ProviderCatalog';
import { ConnectPreparationPanel, type PreparationMethodOption } from './ConnectPreparationPanel';
import { destinationRouteByModule, syncStateLabel, type IntegrationSyncResult } from './connect-wizard-helpers';
import { formatSyncOutcomeSummary, type EpxBusinessCapability } from './epx-profiles';
import type { ConnectorBlockerSummary } from './epx-recommendation';
import type { ExplorerActivationOutcome } from './ResourceExplorerStep';
import { PLATFORM_COPY, resolvePlatformCopy, resolveProviderCapabilities } from './integration-onboarding-helpers';
import { summarizeAccountActivationOutcome } from './resource-batching';

export { PLATFORM_COPY, resolvePlatformCopy, resolveProviderCapabilities };

const WIZARD_STAGES = [
  { stage: 1, title: '1. Kết nối', subtitle: 'Xác thực tài khoản nền tảng' },
  { stage: 2, title: '2. Chọn dữ liệu', subtitle: 'Chọn tài khoản, Trang & phạm vi' },
  { stage: 3, title: '3. Hoàn tất', subtitle: 'Trạng thái kích hoạt & đồng bộ' },
] as const;

export function WizardStepper({ activeStage }: { readonly activeStage: 1 | 2 | 3 }) {
  return (
    <ol aria-label="Tiến trình thiết lập kết nối" data-testid="epx-wizard-stepper" className="grid gap-3 sm:grid-cols-3">
      {WIZARD_STAGES.map((item) => {
        const done = activeStage > item.stage;
        const current = activeStage === item.stage;
        return (
          <li
            key={item.stage}
            aria-current={current ? 'step' : undefined}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
              current ? 'border-primary/40 bg-primary/5' : done ? 'border-emerald-200/80 bg-emerald-50/40' : 'border-border/60 bg-background'
            }`}
          >
            <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${done ? 'bg-emerald-600 text-white' : current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
              {done ? <Check className="size-3" aria-hidden="true" /> : item.stage}
            </span>
            <div className="min-w-0">
              <p className={`text-xs font-semibold ${current || done ? 'text-foreground' : 'text-muted-foreground'}`}>{item.title}</p>
              <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{item.subtitle}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function CalmUnavailableView({
  platformName, logoKey, connectorId, setupSteps, isAdmin, appConfigRevision, workspaceId,
  primaryBlocker = null, allMethods = [], selectedFields = [],
  eligibleAlternatives = [], onSwitchMethod, onRecheckEligibility, rechecking = false,
  onAppConfigSaved, onOpenGuide, onClose,
}: {
  readonly platformName: string; readonly logoKey: string; readonly connectorId?: string;
  readonly setupSteps: readonly string[]; readonly isAdmin: boolean; readonly appConfigRevision: number;
  readonly workspaceId?: string; readonly primaryBlocker?: ConnectorBlockerSummary | null;
  readonly allMethods?: readonly PreparationMethodOption[]; readonly selectedFields?: ConnectorManifest['fields'];
  readonly eligibleAlternatives?: readonly { readonly connectorId: string; readonly label: string }[];
  readonly onSwitchMethod?: (connectorId: string) => void; readonly onRecheckEligibility?: () => void;
  readonly rechecking?: boolean; readonly onAppConfigSaved: () => void; readonly onOpenGuide: () => void; readonly onClose: () => void;
}) {
  const [showSteps, setShowSteps] = useState(false);
  return (
    <div data-testid="epx-calm-unavailable-card" className="mx-auto max-w-lg space-y-4 py-4 text-center">
      <div className="flex flex-col items-center gap-2.5">
        <PlatformLogo platform={logoKey} size="lg" framed />
        <h4 className="text-lg font-semibold text-foreground">Kết nối {platformName}</h4>
      </div>
      <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/90 px-5 py-4 text-sm">
        <p className="font-semibold text-slate-900">Kết nối chưa được bật cho không gian này</p>
        <p className="text-xs leading-5 text-slate-600">Quản trị viên hệ thống cần cho phép kết nối {platformName} trước khi bạn tiếp tục.</p>
        <p className="text-xs text-slate-500">Dữ liệu hiện có không bị ảnh hưởng.</p>
      </div>
      {eligibleAlternatives.length > 0 && onSwitchMethod && (
        <div data-testid="epx-eligible-alternative-box" className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
          <p className="font-semibold">Phương thức khác cho {platformName} đang sẵn sàng</p>
          <div className="flex flex-wrap justify-center gap-2">
            {eligibleAlternatives.map((alt) => (
              <Button key={alt.connectorId} type="button" size="sm" onClick={() => onSwitchMethod(alt.connectorId)} data-testid={`epx-switch-eligible-${alt.connectorId}`}>
                Chuyển sang {alt.label}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {onRecheckEligibility && (
          <Button type="button" variant="outline" size="sm" disabled={rechecking} onClick={onRecheckEligibility} data-testid="epx-recheck-eligibility-btn">
            <RefreshCw className={`mr-1.5 size-3.5 ${rechecking ? 'animate-spin' : ''}`} aria-hidden="true" />
            {rechecking ? 'Đang kiểm tra…' : 'Kiểm tra lại trạng thái'}
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => setShowSteps((v) => !v)}>
          <BookOpen className="mr-1.5 size-3.5" aria-hidden="true" />Xem hướng dẫn thiết lập
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Đóng</Button>
      </div>
      {showSteps && (
        <div className="space-y-2 rounded-lg border bg-background p-4 text-left text-xs">
          <p className="font-semibold text-foreground">Các bước chuẩn bị cho {platformName}</p>
          <ol className="list-decimal space-y-1.5 pl-4 text-muted-foreground">
            {setupSteps.map((step) => <li key={step} className="leading-5">{step}</li>)}
          </ol>
          <button type="button" onClick={onOpenGuide} className="inline-flex items-center gap-1 pt-1 font-medium text-primary hover:underline">
            Mở tài liệu hướng dẫn đầy đủ <ExternalLink className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}
      {isAdmin && (
        <details open data-testid="admin-prepare-config-disclosure" className="group rounded-lg border border-border/80 bg-background text-left text-xs">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 font-medium text-muted-foreground select-none hover:text-foreground">
            <span>Chuẩn bị cấu hình trước (Quản trị viên)</span>
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="border-t border-border/70 p-3.5">
            <ConnectPreparationPanel
              platformName={platformName} connectorId={connectorId} workspaceId={workspaceId}
              appConfigRevision={appConfigRevision} primaryBlocker={primaryBlocker}
              allMethods={allMethods} selectedFields={selectedFields}
              onSwitchMethod={onSwitchMethod} onAppConfigSaved={onAppConfigSaved} onOpenGuide={onOpenGuide}
            />
          </div>
        </details>
      )}
    </div>
  );
}

export function ConnectWizardDoneStep({
  platformName, logoKey, provider, selectedCapability, syncResult, accountOutcome, onAddMoreResources, onClose,
}: {
  readonly platformName: string; readonly logoKey: string; readonly provider: ProviderCatalogEntry;
  readonly selectedCapability?: EpxBusinessCapability; readonly syncResult: IntegrationSyncResult | null;
  readonly accountOutcome?: ExplorerActivationOutcome | null;
  readonly onAddMoreResources?: () => void; readonly onClose: () => void;
}) {
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retriedMap, setRetriedMap] = useState<Readonly<Record<string, string>>>({});
  const outcomeSummary = syncResult
    ? formatSyncOutcomeSummary({ fetched: syncResult.counts?.recordsAcquired ?? syncResult.recordsAcquired, persisted: syncResult.counts?.newlyAdmitted, duplicates: syncResult.counts?.duplicates, failed: syncResult.counts?.failedRecords })
    : null;

  const destinationLinks = new Map<string, string>();
  if (selectedCapability) destinationLinks.set(selectedCapability.destinationRoute, selectedCapability.destinationRoute === '/ads' ? 'Mở Hiệu suất Quảng cáo' : `Mở ${selectedCapability.destinationLabel}`);
  for (const mod of provider.destinationModules) {
    const route = destinationRouteByModule[mod];
    if (route && !destinationLinks.has(route)) destinationLinks.set(route, route === '/ads' ? 'Mở Hiệu suất Quảng cáo' : `Mở ${mod}`);
  }

  async function retrySingleConnectionSync(connectionId: string) {
    if (retryingId) return;
    setRetryingId(connectionId);
    try {
      const res = await northStart.request<IntegrationSyncResult>(`/v1/integrations/connections/${encodeURIComponent(connectionId)}/sync`, {
        method: 'POST', body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), mode: 'initial', syncWindowDays: accountOutcome?.syncWindowDays ?? 30 }), redirectOnForbidden: false,
      });
      setRetriedMap((m) => ({ ...m, [connectionId]: syncStateLabel[res.state] ?? res.state }));
    } catch { setRetriedMap((m) => ({ ...m, [connectionId]: 'Lỗi thử lại' })); }
    finally { setRetryingId(null); }
  }

  const triggeredByConn = new Map((accountOutcome?.syncTriggered ?? []).map((t) => [t.connectionId, t]));
  const failedByConn = new Map((accountOutcome?.syncFailed ?? []).map((f) => [f.connectionId, f]));
  const overview = accountOutcome
    ? summarizeAccountActivationOutcome({
        platformName,
        selectedCount: accountOutcome.selectedCount,
        activatedCount: accountOutcome.activated.length,
        bindFailedCount: accountOutcome.failed.length,
        syncTriggered: accountOutcome.syncTriggered,
        syncFailedCount: accountOutcome.syncFailed.length,
      })
    : null;
  const headerTone = overview?.overallPhase === 'completed'
    ? 'text-emerald-700'
    : overview?.overallPhase === 'failed'
      ? 'text-rose-700'
      : 'text-amber-700';

  return (
    <div className="mx-auto max-w-xl space-y-4 py-4 text-center text-sm" data-testid="epx-wizard-done-step">
      <div className="flex flex-col items-center gap-2">
        <PlatformLogo platform={logoKey} size="lg" framed />
        <p className={`flex items-center gap-1.5 text-base font-semibold ${overview ? headerTone : 'text-emerald-700'}`} data-testid="done-status-headline">
          {overview && overview.overallPhase !== 'completed'
            ? <AlertCircle className="size-5" aria-hidden="true" />
            : <CheckCircle2 className="size-5" aria-hidden="true" />}
          {overview ? overview.headline : `Đã kết nối ${platformName}`}
        </p>
        {accountOutcome && (
          <p className="text-xs text-muted-foreground">
            {accountOutcome.principalLabel} · Đã chọn {overview?.selectedCount ?? accountOutcome.activated.length} · Kích hoạt {accountOutcome.activated.length} nguồn
            {accountOutcome.historyMode === 'custom_range' && accountOutcome.sinceDate && accountOutcome.untilDate
              ? ` (${accountOutcome.sinceDate} → ${accountOutcome.untilDate})`
              : accountOutcome.historyMode === 'all_available'
                ? ' (Toàn bộ khả dụng · tối đa 365 ngày)'
                : ` (${accountOutcome.syncWindowDays} ngày)`}
          </p>
        )}
      </div>

      {overview && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/20 p-2.5 text-left text-[11px] sm:grid-cols-4" data-testid="done-truthful-counts">
          <div><span className="text-muted-foreground">Hoàn tất đồng bộ</span><p className="font-semibold text-emerald-700">{overview.completedSyncCount}</p></div>
          <div><span className="text-muted-foreground">Đang chạy / Chờ</span><p className="font-semibold text-sky-700">{overview.inProgressSyncCount}</p></div>
          <div><span className="text-muted-foreground">Một phần / Lỗi</span><p className="font-semibold text-amber-800">{overview.partialSyncCount + overview.failedSyncCount + overview.bindFailedCount}</p></div>
          <div><span className="text-muted-foreground">Bản ghi thu / lưu</span><p className="font-semibold text-foreground">{overview.totalRecordsAcquired} / {overview.totalRecordsPersisted}</p></div>
        </div>
      )}

      {accountOutcome && (
        <ul className="max-h-72 divide-y divide-border/70 overflow-y-auto rounded-lg border bg-background text-left text-xs" data-testid="done-resource-list">
          {accountOutcome.activated.map((item) => {
            const triggered = triggeredByConn.get(item.connectionId);
            const syncErr = failedByConn.get(item.connectionId);
            const retried = retriedMap[item.connectionId];
            const jobState = String(triggered?.state ?? '').toUpperCase();
            const isComplete = jobState === 'COMPLETED';
            const isPartialOrActive = jobState === 'PARTIAL' || jobState === 'RUNNING' || jobState === 'QUEUED' || jobState === 'REQUESTED';
            const isErrorState = Boolean(syncErr) || jobState === 'FAILED' || jobState === 'RETRY_SCHEDULED' || jobState === 'REAUTHORIZATION_REQUIRED';
            const pillClass = isErrorState && !retried
              ? 'bg-rose-100 text-rose-900'
              : isComplete
                ? 'bg-emerald-100 text-emerald-800'
                : isPartialOrActive
                  ? 'bg-amber-100 text-amber-900'
                  : 'bg-slate-100 text-slate-800';
            return (
              <li key={item.connectionId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">{item.displayName}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">{item.resourceId}</p>
                  {triggered && (triggered.recordsAcquired != null || triggered.recordsPersisted != null) && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Thu được {triggered.recordsAcquired ?? 0} · Đã lưu {triggered.recordsPersisted ?? 0}
                      {triggered.dateCoverage ? ` · ${triggered.dateCoverage.effectiveSince} → ${triggered.dateCoverage.effectiveUntil}` : ''}
                    </p>
                  )}
                  {syncErr && !retried && <p className="mt-0.5 text-[11px] text-amber-800">{syncErr.message}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${pillClass}`}>
                    {retried ?? (triggered ? (syncStateLabel[triggered.state as IntegrationSyncResult['state']] ?? triggered.state) : syncErr ? 'Chưa đồng bộ' : 'Đã gắn (Chờ đồng bộ)')}
                  </span>
                  {isErrorState && (
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={retryingId === item.connectionId} onClick={() => void retrySingleConnectionSync(item.connectionId)} data-testid={`done-retry-sync-${item.connectionId}`}>
                      <RefreshCw className={`mr-1 size-3 ${retryingId === item.connectionId ? 'animate-spin' : ''}`} aria-hidden="true" />Thử lại
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
          {accountOutcome.failed.map((fail) => (
            <li key={fail.resourceId} className="flex items-start gap-2 bg-rose-50/60 px-3 py-2 text-rose-900">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <div><span className="font-mono font-medium">{fail.resourceId}</span>: {fail.message}</div>
            </li>
          ))}
        </ul>
      )}

      {outcomeSummary && (
        <p className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${syncResult?.state === 'COMPLETED' ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950' : 'bg-muted/20'}`} data-testid="epx-sync-outcome-summary">{outcomeSummary}</p>
      )}
      {syncResult && (
        <div className="rounded-lg border bg-muted/20 px-3.5 py-2.5 text-left text-xs text-muted-foreground">
          <p><strong className="text-foreground">Trạng thái:</strong> {syncStateLabel[syncResult.state]}</p>
          <p className="mt-1"><strong className="text-foreground">Tiếp theo:</strong> {syncResult.nextAction}</p>
        </div>
      )}

      <div className="flex flex-wrap justify-center gap-2 pt-1">
        {Array.from(destinationLinks.entries()).map(([route, label]) => (
          <Link key={route} to={route} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90">
            {label} <ExternalLink className="size-3.5" aria-hidden="true" />
          </Link>
        ))}
        {onAddMoreResources && (
          <Button type="button" variant="outline" size="sm" className="h-9" onClick={onAddMoreResources} data-testid="done-add-more-resources-btn">
            <Plus className="mr-1.5 size-3.5" aria-hidden="true" />Thêm nguồn khác từ tài khoản này
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" className="h-9" onClick={onClose}>Hoàn tất &amp; Đóng</Button>
      </div>
    </div>
  );
}

export function WizardFooter({ onOpenHelp }: { readonly onOpenHelp: () => void }) {
  return (
    <div className="mt-6 flex items-center justify-between border-t border-border/70 pt-3 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5"><Lock className="size-3.5 text-emerald-600" aria-hidden="true" />✓ Đồng bộ chỉ đọc</span>
      <button type="button" onClick={onOpenHelp} className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground">
        <HelpCircle className="size-3.5" aria-hidden="true" />Trợ giúp
      </button>
    </div>
  );
}
