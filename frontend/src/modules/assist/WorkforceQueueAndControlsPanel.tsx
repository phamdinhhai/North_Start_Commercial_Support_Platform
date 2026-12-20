import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Pause, Play, RefreshCw, RotateCcw, Save, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchableCustomerPicker } from '@/design-system/EntityPicker';
import { northStart, useSession } from '@/providers/north-start';
import { formatDateTimeVi } from '@/api/w4-types';
import type { AgentRunRecord, DurableAgentId } from '@/api/ai-center-types';

const CRON_PRESETS: ReadonlyArray<readonly [string, string]> = [
  ['0 8 * * *', '08:00 hằng ngày'],
  ['0 */4 * * *', 'Mỗi 4 giờ'],
  ['0 9 * * 1', '09:00 thứ Hai'],
];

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
    try {
      const res = await northStart.request<{ items?: AgentScheduleDto[] }>(
        '/v1/ai-center/workforce/schedules',
        { redirectOnForbidden: false },
      );
      for (const item of res.items ?? []) {
        next[item.agentId] = item;
        crons[item.agentId] = item.scheduleCron ?? '';
      }
    } catch {
      // Non-fatal if role lacks schedule access
    }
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
      const res = await northStart.request<{ recoveredRunIds?: readonly string[]; scannedCount?: number }>('/v1/ai-center/runs/recover-interrupted', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      setNotice(`Đã quét ${res.scannedCount ?? 0} phiên và khôi phục ${res.recoveredRunIds?.length ?? 0} phiên gián đoạn.`);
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
  const latestRunByAgent = useMemo(() => {
    const map = new Map<string, AgentRunRecord>();
    for (const r of runs) {
      if (!map.has(r.agentId)) map.set(r.agentId, r);
    }
    return map;
  }, [runs]);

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

      {/* Direct AG-04 Customer Intelligence Trigger — RBAC-scoped customer picker (NS-38) */}
      <div className="flex flex-wrap items-start gap-2 rounded-lg border border-border/80 bg-muted/20 p-2.5">
        <span className="pt-1.5 font-medium text-[#17233B]">Chạy phân tích Khách hàng 360 (AG-04):</span>
        <div className="min-w-[240px] flex-1 max-w-md" data-testid="workforce-ag04-customer-picker-wrap">
          <SearchableCustomerPicker
            id="workforce-ag04-customer-picker"
            value={customerIdInput}
            onChange={(cid) => setCustomerIdInput(cid)}
            placeholder="Tìm khách hàng theo tên, SĐT hoặc email…"
            testId="workforce-customer-picker"
            inputTestId="workforce-ag04-customer-input"
          />
        </div>
        <Button type="button" size="sm" variant="secondary" className="h-9 gap-1 text-xs" disabled={busy || !customerIdInput.trim()} onClick={() => void runAg04()} data-testid="workforce-run-ag04-btn">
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
            const lastRun = latestRunByAgent.get(agentId);
            const cronDirty = (cronInputs[agentId] ?? '').trim() !== (sched?.scheduleCron ?? '');
            return (
              <div key={agentId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid={`agent-schedule-row-${agentId}`}>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[#17233B]">{label}</span>
                    <Badge variant={isPaused ? 'destructive' : 'secondary'}>
                      {isPaused ? 'Đang tạm dừng' : 'Sẵn sàng'}
                    </Badge>
                    {sched?.scheduleCron && (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{sched.scheduleCron}</span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {lastRun
                      ? `Chạy gần nhất: ${formatDateTimeVi(lastRun.createdAt)} · ${lastRun.status}`
                      : 'Chưa có phiên chạy gần đây'}
                  </p>
                </div>
                {canManage && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label={`Chọn nhanh lịch cho ${label}`}
                      value=""
                      onChange={(e) => {
                        if (e.target.value) setCronInputs((prev) => ({ ...prev, [agentId]: e.target.value }));
                      }}
                      className="h-7 rounded-md border border-border bg-background px-1.5 text-[11px] text-muted-foreground"
                    >
                      <option value="">Mẫu lịch…</option>
                      {CRON_PRESETS.map(([expr, text]) => (
                        <option key={expr} value={expr}>{text}</option>
                      ))}
                    </select>
                    <Input
                      value={cronInputs[agentId] ?? ''}
                      onChange={(e) => setCronInputs((prev) => ({ ...prev, [agentId]: e.target.value }))}
                      placeholder="Cron (VD: 0 8 * * *)"
                      aria-label={`Cron lịch chạy cho ${label}`}
                      className="h-7 w-32 font-mono text-[11px]"
                      data-testid={`agent-cron-${agentId}`}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant={cronDirty ? 'secondary' : 'outline'}
                      className="h-7 gap-1 text-xs"
                      disabled={busy || !cronDirty}
                      onClick={() => void updateSchedule(agentId, isPaused)}
                      data-testid={`agent-save-cron-${agentId}`}
                    >
                      <Save className="size-3" /> Lưu lịch
                    </Button>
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
