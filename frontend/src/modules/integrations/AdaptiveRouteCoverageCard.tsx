import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Play, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import { northStart, useSession } from '@/providers/north-start';
import { AdaptiveRepairAndCsvPanel } from './AdaptiveRepairAndCsvPanel';
import {
  summarizeAdaptiveRouteCoverage,
  type AdaptiveRouteOverviewInput,
  type AdaptiveRouteQualificationUi,
} from './epx-status-diagnostics';

interface DurableAdaptiveRouteDto {
  readonly routeId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly objectType: string;
  readonly routeFamily: string;
  readonly acquisitionModes: readonly string[];
  readonly fieldCoverage: readonly string[];
  readonly qualificationState: AdaptiveRouteQualificationUi;
  readonly freshnessTargetMinutes: number | null;
  readonly unavailableReason: string | null;
}

interface DurableAdaptiveJobDto {
  readonly jobId: string;
  readonly routeId: string;
  readonly status: string;
  readonly mode: string;
  readonly recordsAcquired: number;
  readonly recordsPersisted: number;
  readonly checkpointCursor: string | null;
  readonly updatedAt: string;
}

interface DurableRepairProposalDto {
  readonly proposalId: string;
  readonly routeId: string;
  readonly provider: string;
  readonly objectType: string;
  readonly evidenceSummary: string;
  readonly riskLevel: 'low' | 'medium' | 'high';
  readonly status: 'proposed' | 'approved' | 'rejected' | 'dispatched' | 'completed' | 'failed';
  readonly proposedBy: string;
  readonly approvedBy: string | null;
  readonly dispatchedJobId: string | null;
  readonly createdAt: string;
}

interface AdaptiveOverviewResponse {
  readonly workspaceId: string;
  readonly routes: readonly DurableAdaptiveRouteDto[];
  readonly jobs: readonly DurableAdaptiveJobDto[];
  readonly proposals: readonly DurableRepairProposalDto[];
  readonly visibleConflictsCount?: number;
  readonly visibleConflictsByProvider?: Readonly<Record<string, number>>;
  readonly completeness: string;
}

function toOverviewInput(
  r: DurableAdaptiveRouteDto,
  conflictsByProvider?: Readonly<Record<string, number>>,
): AdaptiveRouteOverviewInput {
  const conflictKey = `${r.provider}|${r.objectType}`;
  return {
    routeId: r.routeId,
    provider: r.provider,
    routeFamily: r.routeFamily,
    objectType: `${r.objectType} · ${r.accountOrResource}`,
    qualificationState: r.qualificationState,
    availableCapabilities: r.acquisitionModes,
    qualifiedCapabilities: r.qualificationState === 'QUALIFIED_LIVE' || r.qualificationState === 'QUALIFIED_OFFLINE' ? r.acquisitionModes : [],
    freshnessMinutes: r.freshnessTargetMinutes,
    missingPartitions: r.qualificationState === 'QUALIFIED_LIVE' ? [] : ['unverified-live-partition'],
    fieldOrMediaGaps: r.fieldCoverage.length === 0 ? ['field_coverage_unknown'] : [],
    visibleConflictCount: conflictsByProvider?.[conflictKey] ?? 0,
    upstreamDenominatorKnown: false,
    unavailableReason: r.unavailableReason,
  };
}

/**
 * AG-06 Real Durable Backend-Backed Integration Center Adaptive Routes & Repair Workflow.
 * ZERO static hardcoded DEFAULT_ADAPTIVE_ROUTES: loads persisted workspace routes, jobs & proposals
 * from PostgreSQL via GET /v1/integrations/adaptive/routes and persists proposals/approvals/synthetic runs.
 */
export function AdaptiveRouteCoverageSection() {
  const { generation, session } = useSession();
  const isAdmin = session.context?.role === 'admin';
  const [data, setData] = useState<AdaptiveOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await northStart.request<AdaptiveOverviewResponse>('/v1/integrations/adaptive/routes', {
        redirectOnForbidden: false,
      });
      setData(res);
    } catch {
      setError('Không thể tải trạng thái tuyến thu thập bền vững từ máy chủ.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [generation, load]);

  async function proposeRepair(routeId: string) {
    const route = data?.routes.find((r) => r.routeId === routeId);
    if (!route || busyId) return;
    setBusyId(routeId);
    setNotice('');
    setError('');
    try {
      const created = await northStart.request<DurableRepairProposalDto>('/v1/integrations/adaptive/proposals', {
        method: 'POST',
        body: JSON.stringify({
          routeId: route.routeId,
          provider: route.provider,
          objectType: route.objectType,
          requestedScope: { mode: 'reconciliation', executionMode: 'offline_fixture' },
          evidenceSummary: `Đề xuất đối soát & bù phân vùng cho tuyến ${route.routeId} (${route.accountOrResource}).`,
          riskLevel: 'low',
        }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã lưu đề xuất bền vững ${created.proposalId.slice(0, 8)} vào PostgreSQL (chờ Quản trị viên phê duyệt).`);
      await load();
    } catch {
      setError('Không thể lưu đề xuất bù dữ liệu.');
    } finally {
      setBusyId(null);
    }
  }

  async function approveProposal(proposalId: string) {
    if (busyId) return;
    setBusyId(proposalId);
    setNotice('');
    try {
      await northStart.request(`/v1/integrations/adaptive/proposals/${encodeURIComponent(proposalId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice(`Đã phê duyệt đề xuất ${proposalId.slice(0, 8)} (bước thực thi tách biệt — không tự gọi API ngoài).`);
      await load();
    } catch {
      setError('Không thể phê duyệt đề xuất.');
    } finally {
      setBusyId(null);
    }
  }

  async function dispatchSynthetic(proposalId: string) {
    if (busyId) return;
    setBusyId(proposalId);
    setNotice('');
    try {
      const res = await northStart.request<{ job: DurableAdaptiveJobDto }>(
        `/v1/integrations/adaptive/proposals/${encodeURIComponent(proposalId)}/dispatch-synthetic`,
        { method: 'POST', body: JSON.stringify({}), redirectOnForbidden: false },
      );
      setNotice(`Đã chạy đối soát synthetic bền vững (Job ${res.job.jobId.slice(0, 8)} · ${res.job.status}).`);
      await load();
    } catch {
      setError('Không thể thực thi đối soát synthetic.');
    } finally {
      setBusyId(null);
    }
  }

  const routes = (data?.routes ?? []).map((r) => toOverviewInput(r, data?.visibleConflictsByProvider));
  const proposals = data?.proposals ?? [];
  const jobs = data?.jobs ?? [];

  return (
    <div className="space-y-3" data-testid="adaptive-durable-section">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Trạng thái bền vững từ PostgreSQL · {routes.length} tuyến · {jobs.length} tác vụ · {proposals.length} đề xuất
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs font-medium hover:bg-muted/40"
        >
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Làm mới
        </button>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
      {notice && (
        <p role="status" data-testid="adaptive-repair-proposal-notice" className="rounded-lg border border-[#2457D6]/30 bg-[#EEF4FF] px-3 py-2 text-xs text-[#17233B]">
          {notice}
        </p>
      )}

      {!loading && routes.length === 0 ? (
        <div data-testid="adaptive-routes-empty" className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
          Chưa có tuyến thu thập thích ứng nào được đăng ký trong không gian làm việc này (Độ phủ: UNKNOWN).
        </div>
      ) : (
        <AdaptiveRouteCoverageCard routes={routes} onProposeRepair={(id) => void proposeRepair(id)} />
      )}

      {proposals.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-2.5" data-testid="adaptive-proposals-list">
          <h4 className="text-xs font-semibold text-[#17233B]">Đề xuất bù &amp; đối soát dữ liệu đã lưu ({proposals.length})</h4>
          <ul className="divide-y divide-border/70">
            {proposals.map((p) => (
              <li key={p.proposalId} data-testid={`adaptive-proposal-${p.proposalId}`} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium text-[#17233B]">
                    {p.routeId} · <span className="font-mono text-[10px] uppercase">{p.status}</span>
                  </p>
                  <p className="text-muted-foreground">{p.evidenceSummary}</p>
                  {p.dispatchedJobId && (
                    <p className="font-mono text-[10px] text-emerald-700">Job: {p.dispatchedJobId}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {isAdmin && p.status === 'proposed' && (
                    <button
                      type="button"
                      disabled={busyId === p.proposalId}
                      data-testid={`approve-proposal-${p.proposalId}`}
                      onClick={() => void approveProposal(p.proposalId)}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      <ShieldCheck className="size-3" aria-hidden="true" />
                      Phê duyệt
                    </button>
                  )}
                  {isAdmin && p.status === 'approved' && (
                    <button
                      type="button"
                      disabled={busyId === p.proposalId}
                      data-testid={`dispatch-proposal-${p.proposalId}`}
                      onClick={() => void dispatchSynthetic(p.proposalId)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#2457D6]/40 bg-[#EEF4FF] px-2 py-1 text-[11px] font-medium text-[#2457D6] hover:bg-[#E0ECFF]"
                    >
                      <Play className="size-3" aria-hidden="true" />
                      Chạy đối soát synthetic
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data && (
        <AdaptiveRepairAndCsvPanel jobs={data.jobs ?? []} proposals={data.proposals ?? []} isAdmin={isAdmin} onMutated={load} />
      )}
    </div>
  );
}

export function AdaptiveRouteCoverageCard({
  routes,
  onProposeRepair,
}: {
  readonly routes: readonly AdaptiveRouteOverviewInput[];
  readonly onProposeRepair?: (routeId: string) => void;
}) {
  const items = summarizeAdaptiveRouteCoverage(routes);
  if (items.length === 0) return null;

  return (
    <section
      className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
      aria-label="Tuyến thu thập dữ liệu thích ứng và độ phủ"
      data-testid="adaptive-route-coverage-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#17233B]">Tuyến thu thập &amp; đối soát dữ liệu</h3>
          <p className="text-xs text-muted-foreground">
            Hiển thị rõ tuyến đã kiểm chứng, lý do tuyến chưa khả dụng, phân vùng thiếu và đề xuất bù chỉ đọc.
          </p>
        </div>
        <span className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          Chỉ đọc · Không tự ghi ngoài
        </span>
      </div>

      <ul className="divide-y divide-border/70">
        {items.map((item) => (
          <li key={item.routeId} className="py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {item.tone === 'success' ? (
                  <CheckCircle2 className="size-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                ) : item.tone === 'danger' || item.tone === 'warning' ? (
                  <AlertTriangle className="size-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                ) : (
                  <Info className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                )}
                <span className="font-semibold text-[#17233B]">{item.routeFamilyLabel}</span>
                <span className="font-mono text-[10px] text-muted-foreground">({item.objectType})</span>
                <span className="rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                  {item.statusLabel}
                </span>
              </div>
              <p className="text-muted-foreground">
                {item.coverageDisplay}
                {item.visibleConflictCount > 0 ? ` · ${item.visibleConflictCount} xung đột cần đối soát` : ''}
              </p>
              {item.whyUnavailable && (
                <p className="text-[11px] text-amber-800">Lý do giới hạn: {item.whyUnavailable}</p>
              )}
            </div>

            {item.repairProposalLabel && onProposeRepair && (
              <button
                type="button"
                onClick={() => onProposeRepair(item.routeId)}
                data-testid={`propose-repair-${item.routeId}`}
                className="inline-flex items-center gap-1 rounded-lg border border-[#2457D6]/30 bg-[#EEF4FF] px-2.5 py-1 text-[11px] font-medium text-[#2457D6] hover:bg-[#E0ECFF]"
              >
                <Wrench className="size-3" aria-hidden="true" />
                <span>{item.repairProposalLabel}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
