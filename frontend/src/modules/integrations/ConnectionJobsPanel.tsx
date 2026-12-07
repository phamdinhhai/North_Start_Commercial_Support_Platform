import { useState } from 'react';
import { ExternalLink, History, RefreshCw, RotateCcw } from 'lucide-react';
import { Link } from 'react-router';
import { HttpError } from 'ra-core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import type {
  IntegrationSyncJobListResponse,
  IntegrationSyncJobRecord,
  IntegrationSyncJobState,
  IntegrationSyncResponse,
  IntegrationSyncTriggerMode,
} from '@/api/types';

export interface ConnectionJobsSummary {
  readonly id: string;
  readonly provider: string;
  readonly route: string;
  readonly pageId: string;
  readonly status: 'active' | 'revoked';
  readonly delivery?: {
    readonly receiptCount: number;
    readonly quarantineCount: number;
    readonly lastReceiptAt: string | null;
  };
}

export const SYNC_JOB_STATE_LABELS: Readonly<Record<IntegrationSyncJobState, string>> = {
  REQUESTED: 'Đã yêu cầu',
  QUEUED: 'Đã xếp hàng',
  RUNNING: 'Đang đồng bộ',
  PARTIAL: 'Hoàn tất một phần',
  COMPLETED: 'Hoàn tất',
  FAILED: 'Thất bại',
  RETRY_SCHEDULED: 'Chờ thử lại',
  REAUTHORIZATION_REQUIRED: 'Cần cấp quyền lại',
  PAUSED: 'Tạm dừng',
};

const RETRYABLE_STATES: ReadonlySet<IntegrationSyncJobState> = new Set([
  'FAILED',
  'RETRY_SCHEDULED',
  'REAUTHORIZATION_REQUIRED',
  'PARTIAL',
]);

function badgeVariantForState(
  state: IntegrationSyncJobState,
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (state === 'COMPLETED') return 'secondary';
  if (state === 'FAILED' || state === 'REAUTHORIZATION_REQUIRED') return 'destructive';
  if (state === 'RUNNING' || state === 'QUEUED' || state === 'REQUESTED') return 'default';
  return 'outline';
}

export function destinationForProvider(provider: string): { readonly label: string; readonly to: string } {
  if (provider === 'google-ads' || provider === 'meta-ads' || provider === 'tiktok-ads') {
    return { label: 'Mở Quảng cáo & Chiến dịch', to: '/ads' };
  }
  if (provider === 'meta-lead-ads' || provider === 'hubspot') {
    return { label: 'Mở CRM · Khách tiềm năng', to: '/leads' };
  }
  return { label: 'Mở Hộp thư đa kênh', to: '/inbox' };
}

export function formatSyncJobError(cause: unknown): string {
  if (cause instanceof HttpError) {
    const code = typeof cause.body?.code === 'string' ? cause.body.code : '';
    if (cause.status === 403 && code === 'PROVIDER_EXECUTION_DISABLED') {
      return '403 PROVIDER_EXECUTION_DISABLED: Thực thi nhà cung cấp đang tắt trong môi trường này.';
    }
    if (cause.status === 409 && code === 'REAUTHORIZATION_REQUIRED') {
      return '409 REAUTHORIZATION_REQUIRED: Kết nối cần được cấp quyền lại trước khi đồng bộ.';
    }
    if (cause.status === 409 && code === 'IDEMPOTENCY_CONFLICT') {
      return '409 IDEMPOTENCY_CONFLICT: Khóa đồng bộ đã được dùng với tham số khác.';
    }
    if (cause.status === 501 && code === 'SYNC_NOT_SUPPORTED') {
      return '501 SYNC_NOT_SUPPORTED: Kết nối này chưa có bộ thực thi đồng bộ trực tiếp được hỗ trợ.';
    }
    return cause.message || 'Không thể kích hoạt đồng bộ.';
  }
  return cause instanceof Error ? cause.message : 'Lỗi mạng khi kích hoạt đồng bộ.';
}

function JobCountsSummary({ job }: { readonly job: IntegrationSyncJobRecord }) {
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Trang: <strong>{job.counts.pagesProcessed}</strong>
      {' · '}Thu thập: <strong>{job.counts.recordsAcquired ?? 'UNKNOWN'}</strong>
      {' · '}Mới tiếp nhận: <strong>{job.counts.newlyAdmitted ?? 'UNKNOWN'}</strong>
      {' · '}Trùng lặp: <strong>{job.counts.duplicates ?? 'UNKNOWN'}</strong>
      {' · '}Lỗi bản ghi: <strong>{job.counts.failedRecords}</strong>
      {' · '}Độ đầy đủ: <strong>{job.completeness}</strong>
    </p>
  );
}

export function ConnectionJobsPanel({
  connection,
  revision = 0,
  onSynced,
}: {
  readonly connection: ConnectionJobsSummary;
  readonly revision?: number;
  readonly onSynced: () => void;
}) {
  const [localRevision, setLocalRevision] = useState(0);
  const [pendingMode, setPendingMode] = useState<IntegrationSyncTriggerMode | null>(null);
  const [lastTriggered, setLastTriggered] = useState<IntegrationSyncResponse | null>(null);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);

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

  async function runSync(mode: IntegrationSyncTriggerMode) {
    if (pendingMode !== null || connection.status !== 'active') return;
    const ticket = northStart.generation;
    setPendingMode(mode);
    setError('');
    try {
      const response = await northStart.request<IntegrationSyncResponse>(
        `/v1/integrations/connections/${encodeURIComponent(connection.id)}/sync`,
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: crypto.randomUUID(),
            mode,
          }),
          redirectOnForbidden: false,
        },
      );
      if (ticket === northStart.generation) {
        setLastTriggered(response);
        setLocalRevision((value) => value + 1);
        onSynced();
      }
    } catch (cause) {
      if (ticket === northStart.generation) {
        setError(formatSyncJobError(cause));
        setLocalRevision((value) => value + 1);
      }
    } finally {
      if (ticket === northStart.generation) {
        setPendingMode(null);
      }
    }
  }

  return (
    <div className="mb-3 rounded-lg border p-3" data-testid="connection-sync-jobs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">
            {connection.provider} · {connection.pageId}
          </p>
          <p className="text-xs text-muted-foreground">
            Mã kết nối {connection.id.slice(0, 8)}… · Bản ghi đã nhận:{' '}
            {connection.delivery?.receiptCount ?? 'UNKNOWN'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={connection.status === 'active' ? 'secondary' : 'outline'}>
            {connection.status === 'active' ? 'Đang hoạt động' : 'Đã thu hồi'}
          </Badge>
          {latestJob ? (
            <Badge variant={badgeVariantForState(latestJob.state)}>
              {SYNC_JOB_STATE_LABELS[latestJob.state]} ({latestJob.state})
            </Badge>
          ) : (
            <Badge variant="outline">Chưa đồng bộ</Badge>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {connection.status === 'active' && isInitial && (
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={pendingMode !== null}
            onClick={() => void runSync('initial')}
          >
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pendingMode === 'initial' ? 'Đang đồng bộ ban đầu…' : 'Đồng bộ ban đầu'}
          </Button>
        )}
        {connection.status === 'active' && canRetryLatest && (
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={pendingMode !== null}
            onClick={() => void runSync('manual')}
          >
            <RotateCcw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pendingMode === 'manual' ? 'Đang thử lại…' : 'Thử lại đồng bộ'}
          </Button>
        )}
        {connection.status === 'active' && !isInitial && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pendingMode !== null}
            onClick={() => void runSync('manual')}
          >
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            {pendingMode === 'manual' ? 'Đang gửi…' : 'Đồng bộ ngay'}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={jobs.loading}
          onClick={() => setLocalRevision((value) => value + 1)}
        >
          <History className="mr-1.5 size-3.5" aria-hidden="true" />
          Làm mới lịch sử
        </Button>
        <Link
          to={destination.to}
          className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
          {destination.label}
        </Link>
      </div>

      <dl className="mt-2.5 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
        <div>
          <dt className="inline font-medium text-foreground">Thành công gần nhất: </dt>
          <dd className="inline">
            {latestSuccessful ? latestSuccessful.finishedAt ?? latestSuccessful.requestedAt : 'Chưa có'}
          </dd>
        </div>
        <div>
          <dt className="inline font-medium text-foreground">Thất bại gần nhất: </dt>
          <dd className="inline">
            {latestFailed
              ? `${latestFailed.finishedAt ?? latestFailed.requestedAt}${latestFailed.errorCode ? ` (${latestFailed.errorCode})` : ''}`
              : 'Chưa có'}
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
            <p className="mt-1 text-muted-foreground">Thời điểm thử lại tiếp theo: {latestJob.nextRetryAt}</p>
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

      {error && (
        <div className="mt-2">
          <ErrorNotice message={error} />
        </div>
      )}

      {jobs.error && (
        <div className="mt-2">
          <ErrorNotice message={jobs.error} />
        </div>
      )}

      {items.length > 0 && (
        <details
          className="mt-2.5 rounded-md border bg-background px-2.5 py-1.5 text-xs"
          onToggle={(event) => setShowHistory(event.currentTarget.open)}
        >
          <summary className="cursor-pointer font-medium text-foreground">
            Lịch sử đồng bộ bền vững ({items.length} phiên gần nhất)
          </summary>
          {showHistory && (
            <ul className="mt-2 space-y-2">
              {items.map((job) => (
                <li key={job.syncJobId} className="rounded border p-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-medium text-foreground">
                      #{job.syncJobId.slice(0, 8)} · {job.mode} · {job.executionMode}
                    </span>
                    <Badge variant={badgeVariantForState(job.state)}>
                      {SYNC_JOB_STATE_LABELS[job.state]}
                    </Badge>
                  </div>
                  <JobCountsSummary job={job} />
                  <p className="mt-1 text-muted-foreground">
                    Yêu cầu: {job.requestedAt}
                    {job.finishedAt ? ` · Kết thúc: ${job.finishedAt}` : ''}
                    {job.errorCode ? ` · Lỗi: ${job.errorCode}` : ''}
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
