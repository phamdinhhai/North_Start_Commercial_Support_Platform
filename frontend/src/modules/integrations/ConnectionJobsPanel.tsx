import { useEffect, useRef, useState } from 'react';
import { CalendarClock, ExternalLink, History, Pause, Play, RefreshCw, RotateCcw, X } from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PlatformLogo } from '@/components/PlatformLogo';
import { ErrorNotice, useRemote } from '@/app/shared';
import { formatDateTimeVi } from '@/api/w4-types';
import { northStart } from '@/providers/north-start';
import type {
  IntegrationSyncJobListResponse,
  IntegrationSyncJobRecord,
  IntegrationSyncJobState,
  IntegrationSyncResponse,
  IntegrationSyncTriggerMode,
} from '@/api/types';
import { ConnectionBackfillBar, type BackfillTriggerPayload } from './ConnectionBackfillBar';
import {
  resolveConnectionDataOrigin,
  resolveConnectionDisplayName,
  type ConnectionJobsSummary,
  type ConnectorRuntimeLocation,
} from './integration-overview-helpers';

export type { ConnectionJobsSummary, ConnectorRuntimeLocation };

export interface ConnectionScheduleRecord {
  readonly enabled?: boolean; readonly paused?: boolean; readonly state?: string;
  readonly intervalMinutes?: number | null; readonly intervalSeconds?: number | null;
  readonly lastRunAt?: string | null; readonly nextRunAt?: string | null;
  readonly consecutiveFailures?: number; readonly pauseReason?: string | null;
}

const SCHEDULE_PRESETS = [
  { label: '5 phút', minutes: 5 }, { label: '15 phút', minutes: 15 },
  { label: '60 phút', minutes: 60 }, { label: '6 giờ', minutes: 360 },
] as const;

type ScheduleStatus = 'enabled' | 'paused' | 'unscheduled';

const SCHEDULE_STATUS_LABELS: Readonly<Record<ScheduleStatus, string>> = {
  enabled: 'Đang bật', paused: 'Đang tạm dừng', unscheduled: 'Chưa lên lịch',
};

function resolveScheduleStatus(schedule: ConnectionScheduleRecord | null): ScheduleStatus {
  if (!schedule) return 'unscheduled';
  if (schedule.paused || schedule.state === 'PAUSED' || schedule.enabled === false) return 'paused';
  return 'enabled';
}

function resolveScheduleIntervalMinutes(schedule: ConnectionScheduleRecord | null): number | null {
  if (!schedule) return null;
  if (typeof schedule.intervalMinutes === 'number' && schedule.intervalMinutes > 0) return schedule.intervalMinutes;
  if (typeof schedule.intervalSeconds === 'number' && schedule.intervalSeconds > 0) return Math.round(schedule.intervalSeconds / 60);
  return null;
}

export const SYNC_JOB_STATE_LABELS: Readonly<Record<IntegrationSyncJobState, string>> = {
  REQUESTED: 'Đã yêu cầu', QUEUED: 'Đã xếp hàng', RUNNING: 'Đang chạy',
  PARTIAL: 'Đồng bộ một phần · Có thể tiếp tục', COMPLETED: 'Hoàn tất',
  FAILED: 'Thất bại', RETRY_SCHEDULED: 'Chờ thử lại',
  REAUTHORIZATION_REQUIRED: 'Cần kết nối lại', PAUSED: 'Tạm dừng',
};

const RETRYABLE_STATES: ReadonlySet<IntegrationSyncJobState> = new Set([
  'FAILED', 'RETRY_SCHEDULED', 'REAUTHORIZATION_REQUIRED', 'PARTIAL',
]);

function badgeVariantForState(state: IntegrationSyncJobState): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (state === 'COMPLETED') return 'secondary';
  if (state === 'FAILED' || state === 'REAUTHORIZATION_REQUIRED') return 'destructive';
  if (state === 'RUNNING' || state === 'QUEUED' || state === 'REQUESTED') return 'default';
  return 'outline';
}

export function destinationForProvider(provider: string): { readonly label: string; readonly to: string } {
  if (provider === 'google-ads' || provider === 'meta-ads' || provider === 'tiktok-ads') return { label: 'Mở Quảng cáo & Chiến dịch', to: '/ads' };
  if (provider === 'meta-lead-ads' || provider === 'hubspot') return { label: 'Mở CRM · Khách tiềm năng', to: '/leads' };
  return { label: 'Mở Hộp thư đa kênh', to: '/inbox' };
}

export function formatSyncJobError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') return '403 PROVIDER_EXECUTION_DISABLED: Thực thi nhà cung cấp đang tắt trong môi trường này.';
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') return '409 REAUTHORIZATION_REQUIRED: Kết nối cần được cấp quyền lại trước khi đồng bộ.';
    if (cause.status === 409 && code === 'IDEMPOTENCY_CONFLICT') return '409 IDEMPOTENCY_CONFLICT: Khóa đồng bộ đã được dùng với tham số khác.';
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') return '501 SYNC_NOT_SUPPORTED: Kết nối này chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.';
    return cause.message || 'Không thể kích hoạt đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi kích hoạt đồng bộ.';
}

function JobCountsSummary({ job }: { readonly job: IntegrationSyncJobRecord }) {
  const cursor = job.continuationCursor ?? job.checkpointCursor;
  return (
    <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
      <p>
        Trang đã quét: <strong>{job.counts.pagesProcessed}</strong>
        {' · '}Thu thập: <strong>{job.counts.recordsAcquired ?? 'UNKNOWN'}</strong>
        {' · '}Đã lưu: <strong>{job.counts.recordsPersisted ?? 'UNKNOWN'}</strong>
        {' · '}Mới tiếp nhận: <strong>{job.counts.newlyAdmitted ?? 'UNKNOWN'}</strong>
        {' · '}Trùng lặp: <strong>{job.counts.duplicates ?? 'UNKNOWN'}</strong>
        {' · '}Lỗi bản ghi: <strong>{job.counts.failedRecords}</strong>
        {' · '}Độ đầy đủ: <strong>{job.completeness}</strong>
      </p>
      {cursor && <p className="font-mono text-[11px]">Con trỏ tiếp tục: {cursor}</p>}
    </div>
  );
}

function ConnectionScheduleSection({
  connectionId, connectionStatus, runtimeLocation, revision,
}: {
  readonly connectionId: string;
  readonly connectionStatus: 'active' | 'revoked';
  readonly runtimeLocation: ConnectorRuntimeLocation;
  readonly revision: number;
}) {
  const [schedule, setSchedule] = useState<ConnectionScheduleRecord | null>(null);
  const [loading, setLoading] = useState(runtimeLocation === 'server');
  const [busy, setBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const scheduleBase = `/v1/integrations/connections/${encodeURIComponent(connectionId)}/schedule`;

  useEffect(() => {
    if (runtimeLocation === 'local-companion') return;
    let alive = true;
    const controller = new AbortController();
    const ticket = northStart.generation;
    setLoading(true);
    setScheduleError('');
    northStart
      .request<ConnectionScheduleRecord>(scheduleBase, { signal: controller.signal, redirectOnForbidden: false })
      .then((data) => { if (alive && ticket === northStart.generation) setSchedule(data); })
      .catch((cause: unknown) => {
        if (!alive || ticket !== northStart.generation) return;
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        if (cause instanceof HttpError && cause.status === 404) { setSchedule(null); return; }
        setScheduleError(cause instanceof Error ? cause.message : 'Không thể tải lịch đồng bộ định kỳ.');
      })
      .finally(() => { if (alive && ticket === northStart.generation) setLoading(false); });
    return () => { alive = false; controller.abort(); };
  }, [scheduleBase, runtimeLocation, revision]);

  if (runtimeLocation === 'local-companion') {
    return (
      <div className="mt-2.5 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-xs text-amber-950" data-testid="companion-schedule-notice">
        <p className="font-medium">Không hỗ trợ lịch đồng bộ nền phía máy chủ (Local Companion)</p>
        <p className="mt-0.5">
          Kết nối Local Companion yêu cầu máy trạm cục bộ đang trực tuyến và không thể chạy đồng bộ định kỳ nền liên tục trên máy chủ.
        </p>
      </div>
    );
  }

  const status = resolveScheduleStatus(schedule);
  const activeMinutes = resolveScheduleIntervalMinutes(schedule);

  async function mutateSchedule(path: string, method: 'PUT' | 'POST', body: string, fallbackError: string) {
    if (busy || connectionStatus !== 'active') return;
    const ticket = northStart.generation;
    setBusy(true);
    setScheduleError('');
    try {
      const updated = await northStart.request<ConnectionScheduleRecord>(path, { method, body, redirectOnForbidden: false });
      if (ticket === northStart.generation) setSchedule(updated);
    } catch (cause) {
      if (ticket === northStart.generation) setScheduleError(cause instanceof Error ? cause.message : fallbackError);
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div className="mt-2.5 rounded-md border bg-muted/30 px-2.5 py-2 text-xs" data-testid="connection-schedule-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <CalendarClock className="size-3.5" aria-hidden="true" />
          Lịch đồng bộ định kỳ{activeMinutes ? ` · Mỗi ${activeMinutes === 360 ? '6 giờ' : `${activeMinutes} phút`}` : ''}
        </span>
        <Badge variant={status === 'enabled' ? 'secondary' : 'outline'}>
          {loading ? 'Đang tải…' : SCHEDULE_STATUS_LABELS[status]}
        </Badge>
      </div>
      {connectionStatus === 'active' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {SCHEDULE_PRESETS.map((preset) => (
            <Button
              key={preset.minutes}
              type="button"
              size="sm"
              variant={activeMinutes === preset.minutes && status !== 'unscheduled' ? 'default' : 'outline'}
              disabled={busy}
              onClick={() => void mutateSchedule(scheduleBase, 'PUT', JSON.stringify({ intervalSeconds: preset.minutes * 60 }), 'Không thể cập nhật lịch đồng bộ.')}
            >
              {preset.label}
            </Button>
          ))}
          {status === 'enabled' && (
            <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => void mutateSchedule(`${scheduleBase}/pause`, 'POST', '{}', 'Không thể tạm dừng lịch đồng bộ.')}>
              <Pause className="mr-1 size-3" aria-hidden="true" /> Tạm dừng lịch
            </Button>
          )}
          {status === 'paused' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              title={schedule?.pauseReason ? `Lịch đang tạm dừng: ${schedule.pauseReason}` : 'Tiếp tục lịch đồng bộ định kỳ'}
              onClick={() => {
                if (schedule?.pauseReason && !window.confirm(`Lịch đang tạm dừng (${schedule.pauseReason}). Chỉ tiếp tục khi đã được phê duyệt mở đồng bộ định kỳ. Tiếp tục?`)) return;
                void mutateSchedule(`${scheduleBase}/resume`, 'POST', '{}', 'Không thể tiếp tục lịch đồng bộ.');
              }}
            >
              <Play className="mr-1 size-3" aria-hidden="true" /> Tiếp tục lịch
            </Button>
          )}
        </div>
      )}
      <dl className="mt-2 grid gap-1 text-muted-foreground sm:grid-cols-2">
        <div><dt className="inline font-medium text-foreground">Chạy gần nhất: </dt><dd className="inline tabular-nums">{schedule?.lastRunAt ? formatDateTimeVi(schedule.lastRunAt) : 'Chưa có'}</dd></div>
        <div>
          <dt className="inline font-medium text-foreground">Chạy tiếp theo: </dt>
          <dd className="inline tabular-nums" data-testid="schedule-next-run">
            {status === 'paused'
              ? 'Đang tạm dừng (không tự chạy)'
              : (schedule?.nextRunAt ? formatDateTimeVi(schedule.nextRunAt) : 'Chưa lên lịch')}
          </dd>
        </div>
        <div><dt className="inline font-medium text-foreground">Lỗi liên tiếp: </dt><dd className="inline">{schedule?.consecutiveFailures ?? 0}</dd></div>
        {schedule?.pauseReason && (
          <div><dt className="inline font-medium text-foreground">Lý do tạm dừng: </dt><dd className="inline text-amber-800">{schedule.pauseReason}</dd></div>
        )}
      </dl>
      {scheduleError && <div className="mt-2"><ErrorNotice message={scheduleError} /></div>}
    </div>
  );
}

export function ConnectionJobsPanel({
  connection,
  revision = 0,
  runtimeLocation = 'server',
  onSynced,
}: {
  readonly connection: ConnectionJobsSummary;
  readonly revision?: number;
  readonly runtimeLocation?: ConnectorRuntimeLocation;
  readonly onSynced: () => void;
}) {
  const effectiveRuntimeLocation: ConnectorRuntimeLocation =
    runtimeLocation === 'local-companion' || connection.runtimeLocation === 'local-companion'
      ? 'local-companion'
      : 'server';
  const [localRevision, setLocalRevision] = useState(0);
  const [pendingMode, setPendingMode] = useState<IntegrationSyncTriggerMode | null>(null);
  const [lastTriggered, setLastTriggered] = useState<IntegrationSyncResponse | null>(null);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const syncAbortRef = useRef<AbortController | null>(null);

  const jobs = useRemote<IntegrationSyncJobListResponse>(
    `/v1/integrations/connections/${encodeURIComponent(connection.id)}/jobs?limit=10`,
    revision + localRevision,
  );

  const items = jobs.data?.items ?? [];
  const latestJob = items[0] ?? null;
  const latestSuccessful = jobs.data?.latestSuccessful ?? null;
  const latestFailed = jobs.data?.latestFailed ?? null;
  const destination = destinationForProvider(connection.provider);
  const isInitial = !jobs.loading && items.length === 0;
  const canRetryLatest = latestJob !== null && RETRYABLE_STATES.has(latestJob.state);
  const canResumeLatest = latestJob !== null && (latestJob.state === 'PARTIAL' || latestJob.state === 'PAUSED' || latestJob.state === 'RETRY_SCHEDULED');
  const origin = resolveConnectionDataOrigin(connection);
  const displayName = resolveConnectionDisplayName(connection);

  async function runSync(mode: IntegrationSyncTriggerMode, backfill?: BackfillTriggerPayload, resume?: { readonly continuationCursor?: string | null; readonly dateCoverage?: IntegrationSyncResponse['dateCoverage'] }) {
    if (pendingMode !== null || connection.status !== 'active') return;
    const ticket = northStart.generation;
    const controller = new AbortController();
    syncAbortRef.current = controller;
    setPendingMode(mode);
    setError('');
    try {
      const payload: Record<string, unknown> = { idempotencyKey: crypto.randomUUID(), mode };
      if (backfill) {
        payload.historyMode = backfill.historyMode;
        payload.syncWindowDays = backfill.syncWindowDays;
        if (backfill.historyMode === 'custom_range' && backfill.sinceDate && backfill.untilDate) {
          payload.sinceDate = backfill.sinceDate; payload.untilDate = backfill.untilDate;
        }
      }
      if (resume) {
        payload.resumeFromCheckpoint = true;
        if (resume.continuationCursor) payload.continuationCursor = resume.continuationCursor;
        if (resume.dateCoverage) {
          payload.historyMode = resume.dateCoverage.historyMode; payload.syncWindowDays = resume.dateCoverage.effectiveWindowDays;
          if (resume.dateCoverage.historyMode === 'custom_range') {
            const since = resume.dateCoverage.effectiveSince;
            const until = resume.dateCoverage.effectiveUntil;
            if (since && until) { payload.sinceDate = since; payload.untilDate = until; }
          }
        } else {
          // Legacy pre-Migration-105 job without persisted dateCoverage: use explicit bounded 90d recovery path
          payload.historyMode = 'preset_90d';
          payload.syncWindowDays = 90;
        }
      }
      const response = await northStart.request<IntegrationSyncResponse>(
        `/v1/integrations/connections/${encodeURIComponent(connection.id)}/sync`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
          signal: controller.signal,
          redirectOnForbidden: false,
        },
      );
      if (ticket === northStart.generation) {
        setLastTriggered(response);
        setLocalRevision((value) => value + 1);
        onSynced();
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        if (ticket === northStart.generation) setError('Đã hủy yêu cầu đồng bộ đang gửi.');
      } else if (ticket === northStart.generation) {
        setError(formatSyncJobError(cause));
        setLocalRevision((value) => value + 1);
      }
    } finally {
      syncAbortRef.current = null;
      if (ticket === northStart.generation) setPendingMode(null);
    }
  }

  function cancelActiveRequest() {
    syncAbortRef.current?.abort();
  }

  return (
    <div className="mb-3 rounded-lg border p-3" data-testid="connection-sync-jobs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <PlatformLogo platform={connection.provider} size="sm" />
            <span className="truncate">{displayName}</span>
            <Badge variant={origin === 'live' ? 'secondary' : 'outline'}>
              {origin === 'live' ? 'Dữ liệu thật (Live)' : 'Dữ liệu mẫu (Synthetic)'}
            </Badge>
          </p>
          <p className="text-xs text-muted-foreground">
            Số biên nhận: <strong>{connection.delivery?.receiptCount ?? 'UNKNOWN'}</strong>
            {' · '}Tuyến: {connection.route}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={connection.status === 'active' ? 'secondary' : 'outline'}>
            {connection.status === 'active' ? 'Đang hoạt động' : 'Đã thu hồi'}
          </Badge>
          {latestJob ? (
            <Badge variant={badgeVariantForState(latestJob.state)}>
              {SYNC_JOB_STATE_LABELS[latestJob.state]}
            </Badge>
          ) : (
            <Badge variant="outline">Đã xác thực · Chưa đồng bộ</Badge>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {connection.status === 'active' && isInitial && (
          <Button type="button" variant="default" size="sm" disabled={pendingMode !== null} onClick={() => void runSync('initial')}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pendingMode === 'initial' ? 'Đang đồng bộ ban đầu…' : 'Đồng bộ ban đầu'}
          </Button>
        )}
        {connection.status === 'active' && canResumeLatest && (
          <Button type="button" variant="default" size="sm" disabled={pendingMode !== null} onClick={() => void runSync('manual', undefined, { continuationCursor: latestJob.continuationCursor ?? latestJob.checkpointCursor ?? lastTriggered?.continuationCursor ?? null, dateCoverage: latestJob.dateCoverage ?? lastTriggered?.dateCoverage })} data-testid="resume-sync-btn">
            <Play className="mr-1.5 size-3.5" aria-hidden="true" />
            Tiếp tục (Resume)
          </Button>
        )}
        {connection.status === 'active' && canRetryLatest && !canResumeLatest && (
          <Button type="button" variant="default" size="sm" disabled={pendingMode !== null} onClick={() => void runSync('manual')}>
            <RotateCcw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pendingMode === 'manual' ? 'Đang thử lại…' : 'Thử lại đồng bộ'}
          </Button>
        )}
        {connection.status === 'active' && !isInitial && (
          <Button type="button" variant="outline" size="sm" disabled={pendingMode !== null} onClick={() => void runSync('manual')}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pendingMode === 'manual' ? 'Đang gửi…' : 'Đồng bộ ngay'}
          </Button>
        )}
        {pendingMode !== null && (
          <Button type="button" variant="destructive" size="sm" onClick={cancelActiveRequest} data-testid="cancel-sync-btn">
            <X className="mr-1 size-3.5" aria-hidden="true" />
            Hủy
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" disabled={jobs.loading} onClick={() => setLocalRevision((value) => value + 1)}>
          <History className="mr-1.5 size-3.5" aria-hidden="true" />
          Làm mới lịch sử
        </Button>
        <Link to={destination.to} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted">
          <ExternalLink className="size-3.5" aria-hidden="true" />
          {destination.label}
        </Link>
      </div>

      {connection.status === 'active' && (
        <ConnectionBackfillBar
          disabled={pendingMode !== null}
          onTriggerBackfill={(bf) => runSync('manual', bf)}
        />
      )}

      <dl className="mt-2.5 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
        <div>
          <dt className="inline font-medium text-foreground">Thành công gần nhất: </dt>
          <dd className="inline tabular-nums">{latestSuccessful ? formatDateTimeVi(latestSuccessful.finishedAt ?? latestSuccessful.requestedAt) : 'Chưa có'}</dd>
        </div>
        <div>
          <dt className="inline font-medium text-foreground">Thất bại gần nhất: </dt>
          <dd className="inline tabular-nums">
            {latestFailed ? `${formatDateTimeVi(latestFailed.finishedAt ?? latestFailed.requestedAt)}${latestFailed.errorCode ? ` (${latestFailed.errorCode})` : ''}` : 'Chưa có'}
          </dd>
        </div>
      </dl>

      {latestJob && (
        <div className="mt-2 rounded-md bg-muted/50 px-2.5 py-2 text-xs">
          <p className="font-medium text-foreground">
            Phiên gần nhất #{latestJob.syncJobId.slice(0, 8)} · Chế độ {latestJob.mode} ({latestJob.executionMode}) ·
            Lần thử {latestJob.attemptCount}
          </p>
          <JobCountsSummary job={latestJob} />
          <p className="mt-1 text-foreground">{latestJob.nextAction}</p>
          {latestJob.errorCode && (
            <p className="mt-1 text-destructive">Mã lỗi: {latestJob.errorCode}</p>
          )}
          {latestJob.nextRetryAt && (
            <p className="mt-1 text-muted-foreground">Thời điểm thử lại tiếp theo: {formatDateTimeVi(latestJob.nextRetryAt)}</p>
          )}
        </div>
      )}

      {!latestJob && lastTriggered && (
        <p className="mt-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
          Trạng thái: <strong>{SYNC_JOB_STATE_LABELS[lastTriggered.state]}</strong> ({lastTriggered.state}) · Chế độ:{' '}
          <strong>{lastTriggered.executionMode}</strong> · Bản ghi:{' '}
          <strong>{lastTriggered.recordsAcquired ?? 'UNKNOWN'}</strong> (độ đầy đủ {lastTriggered.completeness}).{' '}
          {lastTriggered.nextAction}
        </p>
      )}

      {error && <div className="mt-2"><ErrorNotice message={error} /></div>}
      {jobs.error && <div className="mt-2"><ErrorNotice message={jobs.error} /></div>}

      <ConnectionScheduleSection
        connectionId={connection.id}
        connectionStatus={connection.status}
        runtimeLocation={effectiveRuntimeLocation}
        revision={revision + localRevision}
      />

      {items.length > 0 && (
        <details className="mt-2.5 rounded-md border bg-background px-2.5 py-1.5 text-xs" onToggle={(event) => setShowHistory(event.currentTarget.open)}>
          <summary className="cursor-pointer font-medium text-foreground">Lịch sử đồng bộ bền vững ({items.length} phiên gần nhất)</summary>
          {showHistory && (
            <ul className="mt-2 space-y-2">
              {items.map((job) => (
                <li key={job.syncJobId} className="rounded border p-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-medium text-foreground">#{job.syncJobId.slice(0, 8)} · {job.mode} · {job.executionMode}</span>
                    <Badge variant={badgeVariantForState(job.state)}>{SYNC_JOB_STATE_LABELS[job.state]}</Badge>
                  </div>
                  <JobCountsSummary job={job} />
                  <p className="mt-1 text-muted-foreground tabular-nums">
                    Yêu cầu: {formatDateTimeVi(job.requestedAt)}{job.finishedAt ? ` · Kết thúc: ${formatDateTimeVi(job.finishedAt)}` : ''}{job.errorCode ? ` · Lỗi: ${job.errorCode}` : ''}
                  </p>
                  <p className="mt-1 text-foreground">{job.nextAction}</p>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}
