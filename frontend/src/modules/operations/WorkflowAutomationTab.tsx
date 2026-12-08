import { useEffect, useRef, useState } from 'react';
import { Play, Power, RefreshCw, Save, ShieldAlert, TestTube2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type AutomationRuleConfig,
  type AutomationRulesResponse,
  type AutomationRunRecord,
  type BoundedAutomationRuleCode,
} from '@/api/w4-types';

const BOUNDED_RULES_META: ReadonlyArray<{
  readonly code: BoundedAutomationRuleCode;
  readonly title: string;
  readonly description: string;
  readonly defaultThreshold: number;
  readonly unit: string;
}> = [
  {
    code: 'UNASSIGNED_LEAD_ALERT',
    title: 'Cảnh báo Lead chưa phân công',
    description: 'Phát hiện Lead mới chưa có người phụ trách quá ngưỡng thời gian cấu hình.',
    defaultThreshold: 30,
    unit: 'phút',
  },
  {
    code: 'UNACCEPTED_HANDOFF_REMINDER',
    title: 'Nhắc nhở bàn giao chưa xác nhận',
    description: 'Nhắc Sales khi đề xuất bàn giao (handoff) chưa được xác nhận sau ngưỡng phút.',
    defaultThreshold: 60,
    unit: 'phút',
  },
  {
    code: 'OVERDUE_WORKITEM_ESCALATION',
    title: 'Leo thang công việc (WorkItem) quá hạn',
    description: 'Ghi nhận cảnh báo cho Manager khi công việc đang mở quá hạn vượt ngưỡng.',
    defaultThreshold: 120,
    unit: 'phút',
  },
  {
    code: 'ATTENTION_SLA_BREACH_ESCALATION',
    title: 'Leo thang vi phạm Attention SLA',
    description: 'Leo thang hội thoại quá hạn phản hồi SLA mà không đổi trạng thái CE-1.',
    defaultThreshold: 15,
    unit: 'phút',
  },
  {
    code: 'SYNC_SCHEDULE_DEGRADED_ALERT',
    title: 'Cảnh báo lịch đồng bộ suy giảm',
    description: 'Cảnh báo quản trị viên khi kết nối tích hợp gặp lỗi đồng bộ liên tiếp.',
    defaultThreshold: 3,
    unit: 'lần lỗi',
  },
];

function buildInitialRules(serverRules?: readonly AutomationRuleConfig[]): AutomationRuleConfig[] {
  const byCode = new Map((serverRules ?? []).map(r => [r.ruleCode, r]));
  return BOUNDED_RULES_META.map(meta => {
    const existing = byCode.get(meta.code);
    return {
      ruleCode: meta.code,
      enabled: existing?.enabled ?? false,
      thresholdMinutes: existing?.thresholdMinutes ?? existing?.threshold ?? meta.defaultThreshold,
      thresholdCount: existing?.thresholdCount,
      threshold: existing?.threshold ?? existing?.thresholdMinutes ?? existing?.thresholdCount ?? meta.defaultThreshold,
      cooldownMinutes: existing?.cooldownMinutes ?? 60,
      severity: existing?.severity ?? 'warning',
      description: existing?.description ?? meta.description,
      updatedAt: existing?.updatedAt,
    };
  });
}

export function WorkflowAutomationTab() {
  const { generation } = useSession();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [killSwitch, setKillSwitch] = useState(false);
  const [rules, setRules] = useState<AutomationRuleConfig[]>(() => buildInitialRules());
  const [runs, setRuns] = useState<AutomationRunRecord[]>([]);
  const [revision, setRevision] = useState(0);

  const [busy, setBusy] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const epochRef = useRef(0);

  useEffect(() => {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setRuns([]);

    Promise.all([
      northStart.request<AutomationRulesResponse>('/v1/automation/rules', {
        signal: controller.signal,
        redirectOnForbidden: false,
      }),
      northStart.request<{ items?: AutomationRunRecord[]; runs?: AutomationRunRecord[] }>('/v1/automation/runs', {
        signal: controller.signal,
        redirectOnForbidden: false,
      }),
    ])
      .then(([rulesResp, runsResp]) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setKillSwitch(Boolean(rulesResp.killSwitchEnabled ?? rulesResp.globalKillSwitch ?? false));
        setRules(buildInitialRules(rulesResp.rules));
        setRuns(runsResp.items ?? runsResp.runs ?? []);
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        if (cause?.name === 'AbortError') return;
        setError(
          cause?.status === 404
            ? 'Module Tự động hóa nội bộ (Automation) chưa được bật trên máy chủ.'
            : cause?.status === 403
              ? 'Bạn không có quyền truy cập cấu hình tự động hóa nội bộ.'
              : cause?.message || 'Không thể tải cấu hình và lịch sử tự động hóa.',
        );
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [revision, generation]);

  async function saveRules(nextKillSwitch: boolean, nextRules: AutomationRuleConfig[], label: string) {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy('save');
    setActionError('');
    setStatusMessage('');
    try {
      await northStart.request('/v1/automation/rules', {
        method: 'POST',
        body: JSON.stringify({
          killSwitchEnabled: nextKillSwitch,
          globalKillSwitch: nextKillSwitch,
          rules: nextRules.map(r => ({
            ruleCode: r.ruleCode,
            enabled: r.enabled,
            thresholdMinutes: r.thresholdMinutes ?? r.threshold,
            threshold: r.threshold ?? r.thresholdMinutes,
            cooldownMinutes: r.cooldownMinutes ?? 60,
          })),
        }),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setKillSwitch(nextKillSwitch);
      setRules(nextRules);
      setStatusMessage(label);
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setActionError(cause?.status === 403 ? 'Bạn không có quyền lưu cấu hình tự động hóa.' : cause?.message || 'Không thể lưu cấu hình tự động hóa.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  async function runEvaluate(dryRun: boolean) {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy(dryRun ? 'dry-run' : 'evaluate');
    setActionError('');
    setStatusMessage('');
    try {
      const result = await northStart.request<AutomationRunRecord>('/v1/automation/evaluate', {
        method: 'POST',
        body: JSON.stringify({ dryRun }),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      const count = result?.findingsCount ?? result?.findings?.length ?? 0;
      setStatusMessage(
        dryRun
          ? `Chạy thử (Dry-run) hoàn tất · Phát hiện ${count} mục cần chú ý (không phát hành cảnh báo thực).`
          : `Đánh giá ngay hoàn tất · Phát hiện ${count} mục và đã ghi kiểm toán append-only.`,
      );
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setActionError(cause?.status === 403 ? 'Bạn không có quyền kích hoạt đánh giá tự động hóa.' : cause?.message || 'Không thể chạy đánh giá tự động hóa.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  function updateRule(code: BoundedAutomationRuleCode, patch: Partial<AutomationRuleConfig>) {
    setRules(prev => prev.map(rule => (rule.ruleCode === code ? { ...rule, ...patch } : rule)));
  }

  return (
    <div className="space-y-5" data-testid="workflow-automation-tab">
      <Card className={killSwitch ? 'border-red-300 bg-red-50/50' : 'border-teal-200 bg-teal-50/30'}>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex items-start gap-3">
            <Power className={`mt-0.5 size-5 shrink-0 ${killSwitch ? 'text-red-700' : 'text-teal-700'}`} />
            <div>
              <p className="text-sm font-semibold">
                Công tắc ngắt khẩn cấp (Global Kill-Switch):{' '}
                <span className={killSwitch ? 'text-red-800' : 'text-teal-800'}>
                  {killSwitch ? 'ĐANG NGẮT TOÀN BỘ' : 'Bình thường (Cho phép đánh giá)'}
                </span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Khi bật Kill-Switch, mọi quy tắc tự động hóa nội bộ đều tạm dừng phát hành cảnh báo. Tự động hóa không bao giờ tự gửi tin cho khách hàng hay thay đổi trạng thái CE-1 (I-03).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={killSwitch ? 'default' : 'destructive'}
              aria-pressed={killSwitch}
              disabled={busy !== null || loading}
              data-testid="automation-kill-switch-toggle"
              onClick={() => void saveRules(!killSwitch, rules, !killSwitch ? 'Đã kích hoạt Global Kill-Switch.' : 'Đã tắt Global Kill-Switch.')}
            >
              <Power className="mr-1.5 size-3.5" />
              {killSwitch ? 'Tắt Kill-Switch' : 'Bật Kill-Switch'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || loading}
              data-testid="automation-dry-run-button"
              onClick={() => void runEvaluate(true)}
            >
              <TestTube2 className="mr-1.5 size-3.5" />
              {busy === 'dry-run' ? 'Đang chạy thử…' : 'Chạy thử (Dry-run)'}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy !== null || loading}
              data-testid="automation-evaluate-button"
              onClick={() => void runEvaluate(false)}
            >
              <Play className="mr-1.5 size-3.5" />
              {busy === 'evaluate' ? 'Đang đánh giá…' : 'Đánh giá ngay'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <ErrorNotice message={error || actionError} />
      <div role="status" aria-live="polite">
        {statusMessage && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
            {statusMessage}
          </p>
        )}
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">5 Quy tắc tự động hóa nội bộ có kiểm soát</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Chỉ phát hành cảnh báo/nhắc nhở nội bộ và lưu vết kiểm toán append-only (I-05).
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={busy !== null || loading}
            data-testid="automation-save-rules-button"
            onClick={() => void saveRules(killSwitch, rules, 'Đã lưu cấu hình 5 quy tắc tự động hóa nội bộ.')}
          >
            <Save className="mr-1.5 size-3.5" />
            {busy === 'save' ? 'Đang lưu…' : 'Lưu cấu hình quy tắc'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {BOUNDED_RULES_META.map(meta => {
            const rule = rules.find(r => r.ruleCode === meta.code) ?? {
              ruleCode: meta.code,
              enabled: false,
              thresholdMinutes: meta.defaultThreshold,
              threshold: meta.defaultThreshold,
            };
            return (
              <div
                key={meta.code}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 text-xs"
                data-testid={`automation-rule-${meta.code}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 font-semibold text-foreground">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={e => updateRule(meta.code, { enabled: e.target.checked })}
                      />
                      {meta.title}
                    </label>
                    <Badge variant="outline" className="font-mono text-[10px]">{meta.code}</Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">{meta.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">Ngưỡng ({meta.unit}):</span>
                  <Input
                    type="number"
                    min={1}
                    max={43200}
                    className="h-8 w-24 text-xs"
                    aria-label={`Ngưỡng ${meta.code}`}
                    value={rule.thresholdMinutes ?? rule.threshold ?? meta.defaultThreshold}
                    onChange={e => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      updateRule(meta.code, { thresholdMinutes: val, threshold: val });
                    }}
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card data-testid="automation-runs-table">
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4" /> Nhật ký chạy & Phát hiện (Append-only Audit)
          </CardTitle>
          <Button size="sm" variant="outline" disabled={loading} onClick={() => setRevision(v => v + 1)}>
            <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </Button>
        </CardHeader>
        <CardContent aria-busy={loading}>
          {loading && <p role="status" aria-live="polite" className="py-4 text-sm text-muted-foreground">Đang tải nhật ký tự động hóa…</p>}
          {!loading && runs.length === 0 && (
            <EmptyState title="Chưa có lượt đánh giá tự động hóa nào">
              Nhấn “Chạy thử (Dry-run)” để kiểm tra các quy tắc mà không phát hành cảnh báo thực.
            </EmptyState>
          )}
          {!loading && runs.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" aria-label="Nhật ký chạy tự động hóa nội bộ">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">Thời điểm</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Chế độ</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Trạng thái</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Người kích hoạt</th>
                    <th scope="col" className="py-2 font-medium">Phát hiện (Findings)</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {runs.map(run => {
                    const findings = run.findings ?? [];
                    const count = run.findingsCount ?? findings.length;
                    return (
                      <tr key={run.runId} className="align-top">
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {formatDateTimeVi(run.executedAt ?? run.createdAt)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={run.dryRun ? 'secondary' : 'outline'}>
                            {run.dryRun ? 'Dry-run' : 'Thực thi'}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant="outline">{run.killSwitchBlocked ? 'KILL_SWITCH_BLOCKED' : run.status}</Badge>
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">{run.triggeredBy ?? run.actorId ?? 'system'}</td>
                        <td className="py-2.5">
                          <p className="font-medium">{count} phát hiện{run.summary ? ` · ${run.summary}` : ''}</p>
                          {findings.length > 0 && (
                            <ul className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                              {findings.slice(0, 5).map((f, idx) => (
                                <li key={f.findingId ?? `${run.runId}-${idx}`}>
                                  <span className="font-mono font-semibold text-foreground">{f.ruleCode}</span>:{' '}
                                  {f.message ?? f.summary ?? f.entityId ?? 'Cần kiểm tra'}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
