import { useCallback, useEffect, useState } from 'react';
import { Clock, Pause, Play, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';
import type { AgentRunRecord, DurableAgentId } from '@/api/ai-center-types';

interface AgentScheduleDto {
  readonly agentId: string;
  readonly paused: boolean;
  readonly scheduleCron: string | null;
  readonly updatedBy: string | null;
}

const MANAGED_AGENTS: ReadonlyArray<readonly [DurableAgentId, string]> = [
  ['AG-03_MANAGER_OPS_COPILOT', 'AG-03 Manager Ops Copilot'],
  ['AG-04_CUSTOMER_INTELLIGENCE', 'AG-04 Customer Intelligence'],
  ['AG-05_MARKETING_INTELLIGENCE', 'AG-05 Marketing Intelligence'],
  ['AG-06_SALES_FOLLOWUP_AGENT', 'AG-06 Sales Follow-up'],
  ['AG-09_KNOWLEDGE_STEWARD', 'AG-09 Knowledge Steward'],
];

/**
 * W08-01..W08-04 Workforce Operational Controls Panel.
 * Provides durable per-agent Pause/Resume & Schedule cron (migration 093),
 * Cancel Run, Recover Interrupted Runs, and runnable AG-04 (with customer ID) & AG-05 triggers.
 */
export function WorkforceQueueAndControlsPanel({
  runs,
  canManage,
  onChanged,
}: {
  readonly runs: readonly AgentRunRecord[];
  readonly canManage: boolean;
  readonly onChanged: () => void;
}) {
  const { generation } = useSession();
  const [schedules, setSchedules] = useState<Record<string, AgentScheduleDto>>({});
  const [cronInputs, setCronInputs] = useState<Record<string, string>>({});
  const [customerIdInput, setCustomerIdInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadSchedules = useCallback(async () => {
    const next: Record<string, AgentScheduleDto> = {};
    const crons: Record<string, string> = {};
    await Promise.all(
      MANAGED_AGENTS.map(async ([agentId]) => {
        try {
          const res = await northStart.request<AgentScheduleDto>(
            `/v1/ai-center/workforce/schedules/${encodeURIComponent(agentId)}`,
            { redirectOnForbidden: false },
          );
          next[agentId] = res;
          crons[agentId] = res.scheduleCron ?? '';
        } catch {
          // Non-fatal if role lacks schedule access
        }
      }),
    );
    setSchedules(next);
    setCronInputs(crons);
  }, []);

  useEffect(() => {
    void loadSchedules();
  }, [generation, loadSchedules]);

  async function updateSchedule(agentId: DurableAgentId, paused: boolean) {
    if (!canManage || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/ai-center/workforce/schedules/${encodeURIComponent(agentId)}`, {
        method: 'POST',
        body: JSON.stringify({
          paused,
          scheduleCron: cronInputs[agentId]?.trim() || null,
        }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã cập nhật trạng thái ${paused ? 'TẠM DỪNG' : 'HOẠT ĐỘNG'} cho ${agentId}.`);
      await loadSchedules();
      onChanged();
    } catch {
      setError('Không thể cập nhật lịch chạy hoặc trạng thái tạm dừng Agent.');
    } finally {
      setBusy(false);
    }
  }

  async function cancelRun(runId: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/ai-center/runs/${encodeURIComponent(runId)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by operator in AI Center' }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã hủy phiên chạy ${runId.slice(0, 8)}.`);
      onChanged();
    } catch {
      setError('Không thể hủy phiên chạy này.');
    } finally {
      setBusy(false);
    }
  }

  async function recoverRuns() {
    if (!canManage || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await northStart.request<{ recoveredCount?: number }>('/v1/ai-center/runs/recover-interrupted', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice(`Đã quét khôi phục phiên gián đoạn (khôi phục ${res.recoveredCount ?? 0} phiên).`);
      onChanged();
    } catch {
      setError('Không thể thực hiện khôi phục phiên chạy gián đoạn.');
    } finally {
      setBusy(false);
    }
  }

  async function runAg04() {
    if (busy || !customerIdInput.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/ai-center/runs/AG-04_CUSTOMER_INTELLIGENCE', {
        method: 'POST',
        body: JSON.stringify({ customerId: customerIdInput.trim() }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã hoàn tất phân tích Khách hàng 360 (AG-04) cho ${customerIdInput.trim().slice(0, 8)}.`);
      onChanged();
    } catch {
      setError('Không thể chạy AG-04 cho mã khách hàng đã nhập (cần UUID hợp lệ trong phạm vi).');
    } finally {
      setBusy(false);
    }
  }

  async function runAg05() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/ai-center/runs/marketing-intelligence', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice('Đã hoàn tất chạy AG-05 Marketing Intelligence.');
      onChanged();
    } catch {
      setError('Không thể chạy AG-05 Marketing Intelligence.');
    } finally {
      setBusy(false);
    }
  }

  const activeRuns = runs.filter((r) => r.status === 'queued' || r.status === 'running');

  return (
    <section
      className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-4 text-xs"
      data-testid="workforce-queue-controls-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="size-4 text-[#0D9488]" />
          <h3 className="text-sm font-semibold text-[#17233B]">Điều phối Workforce, Lịch chạy &amp; Khôi phục phiên</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => void runAg05()} data-testid="workforce-run-ag05-btn">
            <Play className="size-3" /> Chạy AG-05 Marketing
          </Button>
          {canManage && (
            <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => void recoverRuns()} data-testid="workforce-recover-runs-btn">
              <RotateCcw className="size-3" /> Khôi phục phiên gián đoạn
            </Button>
          )}
          <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Tải lại lịch Agent" onClick={() => void loadSchedules()}>
            <RefreshCw className="size-3" />
          </Button>
        </div>
      </div>

      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">{notice}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}

      {/* Direct AG-04 Customer Intelligence Trigger */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-muted/20 p-2.5">
        <span className="font-medium text-[#17233B]">Chạy AG-04 Customer Intelligence:</span>
        <Input
          value={customerIdInput}
          onChange={(e) => setCustomerIdInput(e.target.value)}
          placeholder="Nhập Customer UUID…"
          aria-label="Customer UUID cho AG-04"
          className="h-7 max-w-xs text-xs"
          data-testid="workforce-ag04-customer-input"
        />
        <Button type="button" size="sm" variant="secondary" className="h-7 gap-1 text-xs" disabled={busy || !customerIdInput.trim()} onClick={() => void runAg04()} data-testid="workforce-run-ag04-btn">
          <Play className="size-3" /> Chạy AG-04
        </Button>
      </div>

      {/* Active / Cancellable Runs */}
      {activeRuns.length > 0 && (
        <div className="space-y-1.5">
          <p className="font-semibold text-[#17233B]">Phiên đang chạy / chờ ({activeRuns.length})</p>
          <ul className="divide-y divide-border/70 rounded-lg border border-border">
            {activeRuns.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>
                  <strong>{r.agentId}</strong> · <Badge variant="outline">{r.status}</Badge>
                </span>
                <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 text-xs text-rose-700" disabled={busy} onClick={() => void cancelRun(r.id)} data-testid={`cancel-run-${r.id}`}>
                  <XCircle className="size-3" /> Hủy phiên
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Per-Agent Schedule & Pause/Resume Controls */}
      <div className="space-y-1.5">
        <p className="font-semibold text-[#17233B]">Lịch chạy định kỳ &amp; Tạm dừng theo Agent</p>
        <div className="divide-y divide-border/70 rounded-lg border border-border">
          {MANAGED_AGENTS.map(([agentId, label]) => {
            const sched = schedules[agentId];
            const isPaused = Boolean(sched?.paused);
            return (
              <div key={agentId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid={`agent-schedule-row-${agentId}`}>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[#17233B]">{label}</span>
                  <Badge variant={isPaused ? 'destructive' : 'secondary'}>
                    {isPaused ? 'Đang tạm dừng' : 'Sẵn sàng'}
                  </Badge>
                </div>
                {canManage && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      value={cronInputs[agentId] ?? ''}
                      onChange={(e) => setCronInputs((prev) => ({ ...prev, [agentId]: e.target.value }))}
                      placeholder="Cron (VD: 0 8 * * *)"
                      aria-label={`Cron lịch chạy cho ${label}`}
                      className="h-7 w-36 font-mono text-[11px]"
                      data-testid={`agent-cron-${agentId}`}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant={isPaused ? 'default' : 'outline'}
                      className="h-7 gap-1 text-xs"
                      disabled={busy}
                      onClick={() => void updateSchedule(agentId, !isPaused)}
                      data-testid={`agent-toggle-pause-${agentId}`}
                    >
                      {isPaused ? <Play className="size-3" /> : <Pause className="size-3" />}
                      {isPaused ? 'Tiếp tục' : 'Tạm dừng'}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
