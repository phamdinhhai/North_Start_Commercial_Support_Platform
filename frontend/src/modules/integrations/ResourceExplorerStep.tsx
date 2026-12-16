import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Database, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { northStart } from '@/providers/north-start';
import {
  EPX_SYNC_WINDOWS,
  normalizeSyncWindowDays,
  resolveEpxErrorRecovery,
  validateCustomDateRange,
  type EpxErrorRecoveryGuide,
  type EpxHistoryMode,
} from './epx-profiles';
import { EpxErrorRecoveryCard, extractErrorCode, extractErrorMessage } from './EpxInlineAppConfig';
import { MultiResourcePicker, type SelectableExternalResource } from './MultiResourcePicker';
import { defaultSelectedIds, normalizeRawResource, resolveDatasetsForConnector } from './integration-onboarding-helpers';
import { runBatchedActivationAndSync, type BatchSyncProgress, type ExplorerSyncTriggeredItem } from './resource-batching';

export type { ExplorerSyncTriggeredItem };

export interface ExplorerActivationOutcome {
  readonly parentAccountId: string;
  readonly connectorId: string;
  readonly principalLabel: string;
  readonly selectedCount?: number;
  readonly batchCount?: number;
  readonly activated: readonly { readonly resourceId: string; readonly displayName: string; readonly connectionId: string; readonly reused?: boolean }[];
  readonly failed: readonly { readonly resourceId: string; readonly code: string; readonly message: string }[];
  readonly syncTriggered: readonly ExplorerSyncTriggeredItem[];
  readonly syncFailed: readonly { readonly connectionId: string; readonly resourceId: string; readonly code: string; readonly message: string }[];
  readonly syncWindowDays: number;
  readonly historyMode?: EpxHistoryMode;
  readonly sinceDate?: string;
  readonly untilDate?: string;
  readonly selectedDatasets: readonly string[];
}

export interface ResourceExplorerStepProps {
  readonly connectorId: string;
  readonly providerFamily: string;
  readonly platformName: string;
  readonly parentAccountId: string | null;
  readonly grantId: string | null;
  readonly initialPrincipalLabel?: string;
  readonly initialLifecycleState?: string;
  readonly initialResources?: readonly SelectableExternalResource[] | null;
  readonly onCompleted: (outcome: ExplorerActivationOutcome) => void;
  readonly onCancel: () => void;
}

export function ResourceExplorerStep({
  connectorId, providerFamily, platformName, parentAccountId, grantId,
  initialPrincipalLabel, initialLifecycleState, initialResources = null, onCompleted, onCancel,
}: ResourceExplorerStepProps) {
  const datasetOptions = useMemo(() => resolveDatasetsForConnector(connectorId, providerFamily), [connectorId, providerFamily]);
  const [principalLabel, setPrincipalLabel] = useState(initialPrincipalLabel || platformName);
  const [lifecycleState, setLifecycleState] = useState(initialLifecycleState || 'RESOURCE_SELECTION_REQUIRED');
  const [resources, setResources] = useState<readonly SelectableExternalResource[]>(() => initialResources ?? []);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>(() => defaultSelectedIds(initialResources ?? []));
  const [selectedDatasets, setSelectedDatasets] = useState<readonly string[]>(() => datasetOptions.map((d) => d.id));
  const [historyMode, setHistoryMode] = useState<EpxHistoryMode>('preset_30d');
  const [syncWindowDays, setSyncWindowDays] = useState<number>(30);
  const [sinceDate, setSinceDate] = useState<string>('');
  const [untilDate, setUntilDate] = useState<string>('');
  const [batchProgress, setBatchProgress] = useState<BatchSyncProgress | null>(null);
  const [busy, setBusy] = useState<'idle' | 'loading' | 'retry' | 'submitting'>(initialResources ? 'idle' : 'loading');
  const [errorState, setErrorState] = useState<{ readonly guide: EpxErrorRecoveryGuide; readonly detail?: string } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useEffect(() => { setSelectedDatasets(datasetOptions.map((d) => d.id)); }, [datasetOptions]);

  const loadResources = useCallback(async () => {
    const ticket = northStart.generation;
    setBusy('loading'); setErrorState(null);
    try {
      const isAccount = Boolean(parentAccountId);
      const path = isAccount
        ? `/v1/integrations/accounts/${encodeURIComponent(parentAccountId!)}/resources`
        : grantId ? `/v1/integrations/oauth/grants/${encodeURIComponent(grantId)}/discover` : null;
      if (!path) return;
      const res = await northStart.request<{
        principalLabel?: string; lifecycleState?: string; discoveryState?: string; resources?: readonly Record<string, unknown>[];
      }>(path, isAccount ? { redirectOnForbidden: false } : { method: 'POST', body: '{}', redirectOnForbidden: false });
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const normalized = (res.resources ?? []).map(normalizeRawResource);
      if (res.principalLabel) setPrincipalLabel(res.principalLabel);
      if (res.lifecycleState || res.discoveryState) setLifecycleState(res.lifecycleState ?? res.discoveryState ?? 'RESOURCE_SELECTION_REQUIRED');
      setResources(normalized);
      setSelectedIds(defaultSelectedIds(normalized));
    } catch (cause) {
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Không tải được danh sách nguồn dữ liệu.');
      setErrorState({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
    } finally {
      if (mountedRef.current && ticket === northStart.generation) setBusy('idle');
    }
  }, [parentAccountId, grantId]);

  useEffect(() => { if (initialResources === null) void loadResources(); }, [initialResources, loadResources]);

  async function retryDiscovery() {
    if (busy !== 'idle' || (!parentAccountId && !grantId)) return;
    const ticket = northStart.generation;
    setBusy('retry'); setErrorState(null);
    try {
      const path = parentAccountId
        ? `/v1/integrations/accounts/${encodeURIComponent(parentAccountId)}/discover`
        : `/v1/integrations/oauth/grants/${encodeURIComponent(grantId!)}/discover`;
      const res = await northStart.request<{
        principalLabel?: string; lifecycleState?: string; discoveryState?: string; resources?: readonly Record<string, unknown>[];
      }>(path, { method: 'POST', body: '{}', redirectOnForbidden: false });
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const normalized = (res.resources ?? []).map(normalizeRawResource);
      if (res.principalLabel) setPrincipalLabel(res.principalLabel);
      setLifecycleState(res.lifecycleState ?? res.discoveryState ?? 'RESOURCE_SELECTION_REQUIRED');
      setResources(normalized);
      setSelectedIds((prev) => {
        const valid = prev.filter((id) => normalized.some((r) => r.resourceId === id && r.isQueryable !== false));
        return valid.length > 0 ? valid : defaultSelectedIds(normalized);
      });
    } catch (cause) {
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Chưa thể làm mới danh sách nguồn dữ liệu.');
      setErrorState({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
    } finally {
      if (mountedRef.current && ticket === northStart.generation) setBusy('idle');
    }
  }

  function toggleDataset(id: string) {
    setSelectedDatasets((curr) => (curr.includes(id) ? (curr.length > 1 ? curr.filter((x) => x !== id) : curr) : [...curr, id]));
  }

  async function confirmAndSync() {
    if (busy !== 'idle' || selectedIds.length === 0) return;
    let effectiveWindow = 30;
    if (historyMode === 'custom_range') {
      const check = validateCustomDateRange(sinceDate.trim(), untilDate.trim());
      if (!check.ok) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_INVALID', check.message) }); return; }
      effectiveWindow = check.spanDays;
    } else if (historyMode === 'all_available') {
      effectiveWindow = 365;
    } else {
      const validWindow = normalizeSyncWindowDays(syncWindowDays);
      if (validWindow === null) { setErrorState({ guide: resolveEpxErrorRecovery('INPUT_INVALID', 'Khoảng thời gian đồng bộ phải nằm trong 1..365 ngày.') }); return; }
      effectiveWindow = validWindow;
    }

    const ticket = northStart.generation;
    setBusy('submitting'); setErrorState(null);
    try {
      const items = selectedIds.map((rid) => {
        const matched = resources.find((r) => r.resourceId === rid);
        return { resourceId: rid, ...(matched?.displayName ? { resourceName: matched.displayName } : {}), selectedDatasets, syncWindowDays: effectiveWindow };
      });
      const res = await runBatchedActivationAndSync({
        request: (p, init) => northStart.request(p, init),
        extractCode: extractErrorCode,
        extractMessage: extractErrorMessage,
        connectorId, parentAccountId, grantId, items, syncWindowDays: effectiveWindow, historyMode,
        sinceDate: sinceDate.trim(), untilDate: untilDate.trim(),
        isActive: () => mountedRef.current && ticket === northStart.generation,
        onProgress: setBatchProgress,
      });
      if (!res) return;
      if (res.activated.length === 0) {
        const firstFail = res.failed[0];
        setErrorState({ guide: resolveEpxErrorRecovery(firstFail?.code ?? 'ACTIVATION_FAILED', firstFail?.message), detail: firstFail?.message });
        return;
      }
      onCompleted({
        parentAccountId: res.effectiveAccountId, connectorId: res.resolvedConnectorId, principalLabel,
        selectedCount: selectedIds.length, batchCount: res.batchCount,
        activated: res.activated, failed: res.failed, syncTriggered: res.syncTriggered, syncFailed: res.syncFailed,
        syncWindowDays: effectiveWindow, historyMode,
        ...(historyMode === 'custom_range' ? { sinceDate: sinceDate.trim(), untilDate: untilDate.trim() } : {}),
        selectedDatasets,
      });
    } catch (cause) {
      if (!mountedRef.current || ticket !== northStart.generation) return;
      const detail = extractErrorMessage(cause, 'Không thể kích hoạt các nguồn dữ liệu đã chọn.');
      setErrorState({ guide: resolveEpxErrorRecovery(extractErrorCode(cause), detail), detail });
    } finally {
      if (mountedRef.current && ticket === northStart.generation) { setBusy('idle'); setBatchProgress(null); }
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 text-left" data-testid="resource-explorer-step">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-2.5 text-xs" data-testid="explorer-account-badge">
        <span className="flex items-center gap-2 font-semibold text-emerald-950">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{principalLabel}</span>
        </span>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-emerald-900 shadow-2xs">
          Đã tìm thấy {resources.length} nguồn dữ liệu
        </span>
      </div>

      {lifecycleState === 'DISCOVERY_FAILED_RETRYABLE' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="discovery-retry-banner">
          <span className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0 text-amber-700" aria-hidden="true" />
            Phiên xác thực đã được lưu an toàn nhưng tải danh sách nguồn gặp lỗi tạm thời.
          </span>
          <Button type="button" size="sm" variant="outline" disabled={busy !== 'idle'} onClick={() => void retryDiscovery()} data-testid="explorer-retry-discovery-btn">
            <RefreshCw className={`mr-1.5 size-3.5 ${busy === 'retry' ? 'animate-spin' : ''}`} aria-hidden="true" />Thử khám phá lại
          </Button>
        </div>
      )}

      {errorState && <EpxErrorRecoveryCard guide={errorState.guide} rawDetail={errorState.detail} />}

      <MultiResourcePicker
        resources={resources} selectedIds={selectedIds} onChangeSelected={setSelectedIds}
        disabled={busy !== 'idle'} loading={busy === 'loading'}
        onRetryDiscovery={() => void retryDiscovery()} retryingDiscovery={busy === 'retry'}
      />

      <div className="grid gap-3 rounded-lg border border-border/80 bg-muted/15 p-3.5 text-xs sm:grid-cols-2" data-testid="explorer-sync-policy">
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 font-semibold text-foreground"><Database className="size-3.5 text-primary" aria-hidden="true" />Dữ liệu đồng bộ (chỉ đọc)</p>
          <div className="space-y-1.5">
            {datasetOptions.map((ds) => (
              <label key={ds.id} className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                <input type="checkbox" checked={selectedDatasets.includes(ds.id)} disabled={busy !== 'idle'} onChange={() => toggleDataset(ds.id)} data-testid={`explorer-dataset-${ds.id}`} className="size-3.5 rounded border-input accent-primary" />
                <span>{ds.label}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <p className="font-semibold text-foreground">Khoảng lịch sử đồng bộ ban đầu</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Khoảng lịch sử đồng bộ">
            {EPX_SYNC_WINDOWS.map((win) => (
              <button
                key={win.value} type="button" role="radio" aria-checked={historyMode === win.mode} disabled={busy !== 'idle'}
                onClick={() => { setHistoryMode(win.mode); setSyncWindowDays(win.value); }} data-testid={`sync-window-${win.value}`}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${historyMode === win.mode ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground hover:border-primary/50'}`}
              >
                {win.shortLabel}
              </button>
            ))}
            <button
              type="button" role="radio" aria-checked={historyMode === 'custom_range'} disabled={busy !== 'idle'}
              onClick={() => setHistoryMode('custom_range')} data-testid="sync-window-custom"
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${historyMode === 'custom_range' ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground hover:border-primary/50'}`}
            >
              Tùy chỉnh
            </button>
            <button
              type="button" role="radio" aria-checked={historyMode === 'all_available'} disabled={busy !== 'idle'}
              onClick={() => { setHistoryMode('all_available'); setSyncWindowDays(365); }} data-testid="sync-window-all"
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${historyMode === 'all_available' ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground hover:border-primary/50'}`}
            >
              Toàn bộ khả dụng
            </button>
          </div>
          {historyMode === 'custom_range' && (
            <div className="grid grid-cols-2 gap-2 pt-1" data-testid="sync-custom-date-inputs">
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                <span>Từ ngày</span>
                <input type="date" value={sinceDate} onChange={(e) => setSinceDate(e.target.value)} disabled={busy !== 'idle'} data-testid="sync-since-date" className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground" />
              </label>
              <label className="space-y-0.5 text-[11px] text-muted-foreground">
                <span>Đến ngày</span>
                <input type="date" value={untilDate} onChange={(e) => setUntilDate(e.target.value)} disabled={busy !== 'idle'} data-testid="sync-until-date" className="w-full rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground" />
              </label>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            {historyMode === 'all_available'
              ? 'Chia lô lịch sử tối đa 365 ngày theo giới hạn API nhà cung cấp và ghi nhận rõ phạm vi ngày thực thu.'
              : 'Áp dụng đồng bộ ban đầu cho toàn bộ nguồn bạn chọn (tự động chia lô khi chọn trên 50 nguồn).'}
          </p>
        </div>
      </div>

      {batchProgress && (
        <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3.5 py-2 text-xs text-sky-950" data-testid="explorer-batch-progress">
          {batchProgress.phase === 'binding'
            ? `Đang kích hoạt lô ${batchProgress.currentBatch}/${batchProgress.totalBatches} (${batchProgress.processedCount}/${batchProgress.totalCount} nguồn)…`
            : `Đang khởi chạy đồng bộ lô ${batchProgress.currentBatch}/${batchProgress.totalBatches} (${batchProgress.processedCount}/${batchProgress.totalCount} nguồn)…`}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="button" className="flex-1" disabled={busy !== 'idle' || selectedIds.length === 0} onClick={() => void confirmAndSync()} data-testid="explorer-confirm-sync-btn">
          <RefreshCw className={`mr-1.5 size-4 ${busy === 'submitting' ? 'animate-spin' : ''}`} aria-hidden="true" />
          {busy === 'submitting' ? 'Đang kích hoạt & khởi chạy đồng bộ…' : selectedIds.length > 0 ? `Xác nhận & Đồng bộ ${selectedIds.length} nguồn đã chọn` : 'Chọn ít nhất 1 nguồn dữ liệu'}
        </Button>
        <Button type="button" variant="outline" disabled={busy !== 'idle'} onClick={onCancel}>
          <XCircle className="mr-1.5 size-3.5" aria-hidden="true" />Quay lại
        </Button>
      </div>
    </div>
  );
}
