import { useEffect, useRef, useState } from 'react';
import { Play, Power, RefreshCw, Save, ShieldAlert, TestTube2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import { WorkflowGovernedActionsSection } from './WorkflowGovernedActionsSection';
import { WorkflowTemplatesCard } from './WorkflowTemplatesCard';
import {
  formatDateTimeVi,
  type AutomationRuleConfig,
  type AutomationRulesResponse,
  type AutomationRulesUpdatePayload,
  type AutomationRunRecord,
  type AutomationRunsListResponse,
  type AutomationSeverity,
  type BoundedAutomationRuleKey,
} from '@/api/w4-types';

const SEVERITY_OPTIONS: ReadonlyArray<{ readonly value: AutomationSeverity; readonly label: string }> = [
  { value: 'info', label: 'Info' },
  { value: 'warning', label: 'Warning' },
  { value: 'critical', label: 'Critical' },
];

const BOUNDED_RULES_META: ReadonlyArray<{
  readonly ruleKey: BoundedAutomationRuleKey;
  readonly displayName: string;
  readonly description: string;
  readonly defaultThresholdMinutes: number;
  readonly defaultSeverity: AutomationSeverity;
}> = [
  {
    ruleKey: 'UNASSIGNED_LEAD_ALERT',
    displayName: 'Cảnh báo Lead chưa phân công',
    description: 'Phát hiện Lead đang mở chưa có Sales phụ trách vượt quá ngưỡng thời gian.',
    defaultThresholdMinutes: 30,
    defaultSeverity: 'warning',
  },
  {
    ruleKey: 'UNACCEPTED_HANDOFF_REMINDER',
    displayName: 'Nhắc nhở bàn giao chưa xác nhận',
    description: 'Phát hiện gói bàn giao (Handoff) còn ở trạng thái đề xuất quá ngưỡng chờ.',
    defaultThresholdMinutes: 60,
    defaultSeverity: 'warning',
  },
  {
    ruleKey: 'OVERDUE_WORKITEM_ESCALATION',
    displayName: 'Cảnh báo công việc nội bộ quá hạn',
    description: 'Phát hiện công việc nội bộ còn mở đã quá hạn xử lý (không áp dụng cho kỳ vọng bên ngoài).',
    defaultThresholdMinutes: 30,
    defaultSeverity: 'critical',
  },
  {
    ruleKey: 'ATTENTION_SLA_BREACH_ESCALATION',
    displayName: 'Cảnh báo vi phạm SLA phản hồi',
    description: 'Phát hiện nghĩa vụ phản hồi khách hàng đang vi phạm hoặc vượt quá mốc SLA.',
    defaultThresholdMinutes: 15,
    defaultSeverity: 'critical',
  },
  {
    ruleKey: 'SYNC_SCHEDULE_DEGRADED_ALERT',
    displayName: 'Cảnh báo lịch đồng bộ kết nối suy giảm',
    description: 'Phát hiện lịch đồng bộ kết nối bị tạm dừng, có lỗi liên tiếp hoặc trễ lịch chạy.',
    defaultThresholdMinutes: 30,
    defaultSeverity: 'warning',
  },
];

function buildInitialRules(serverRules?: readonly AutomationRuleConfig[]): AutomationRuleConfig[] {
  const byKey = new Map((serverRules ?? []).map((r) => [r.ruleKey, r]));
  return BOUNDED_RULES_META.map((meta) => {
    const existing = byKey.get(meta.ruleKey);
    return {
      id: existing?.id ?? null, workspaceId: existing?.workspaceId, ruleKey: meta.ruleKey,
      displayName: existing?.displayName ?? meta.displayName, enabled: existing?.enabled ?? true,
      thresholdMinutes: existing?.thresholdMinutes ?? meta.defaultThresholdMinutes,
      severity: existing?.severity ?? meta.defaultSeverity, isCustomized: existing?.isCustomized ?? false,
      updatedBy: existing?.updatedBy ?? null, updatedAt: existing?.updatedAt ?? null,
    };
  });
}

function buildUpdatePayload(
  nextKillSwitch: boolean,
  nextRules: readonly AutomationRuleConfig[],
): AutomationRulesUpdatePayload {
  return {
    killSwitchActive: nextKillSwitch,
    rules: nextRules.map((r) => ({
      ruleKey: r.ruleKey,
      enabled: r.enabled,
      thresholdMinutes: Math.min(43200, Math.max(1, Math.trunc(r.thresholdMinutes))),
      severity: r.severity,
    })),
  };
}

export function WorkflowAutomationTab() {
  const { generation } = useSession();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [killSwitchActive, setKillSwitchActive] = useState(false);
  const [rules, setRules] = useState<AutomationRuleConfig[]>(() => buildInitialRules());
  const [runs, setRuns] = useState<AutomationRunRecord[]>([]);
  const [lastDryRun, setLastDryRun] = useState<AutomationRunRecord | null>(null);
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
      northStart.request<AutomationRunsListResponse>('/v1/automation/runs', {
        signal: controller.signal,
        redirectOnForbidden: false,
      }),
    ])
      .then(([rulesResp, runsResp]) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setKillSwitchActive(Boolean(rulesResp.killSwitchActive));
        setRules(buildInitialRules(rulesResp.rules));
        setRuns([...(runsResp.items ?? [])]);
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
      const updated = await northStart.request<AutomationRulesResponse>('/v1/automation/rules', {
        method: 'POST',
        body: JSON.stringify(buildUpdatePayload(nextKillSwitch, nextRules)),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setKillSwitchActive(Boolean(updated.killSwitchActive));
      setRules(buildInitialRules(updated.rules));
      setStatusMessage(label);
      setRevision((v) => v + 1);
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
      const count = result.findingsCount ?? result.findings.length;
      if (dryRun) {
        setLastDryRun(result);
        setStatusMessage(
          result.killSwitchActive
            ? 'Chạy thử (Dry-run) bị chặn bởi Global Kill-Switch (0 quy tắc được đánh giá).'
            : `Chạy thử (Dry-run) hoàn tất · Đã kiểm tra ${result.evaluatedRules} quy tắc, phát hiện ${count} mục cần chú ý (không ghi kiểm toán).`,
        );
      } else {
        setLastDryRun(null);
        setStatusMessage(
          result.killSwitchActive
            ? 'Đánh giá dừng theo Global Kill-Switch (0 quy tắc, đã ghi kiểm toán append-only).'
            : `Đánh giá ngay hoàn tất · Đã kiểm tra ${result.evaluatedRules} quy tắc, phát hiện ${count} mục và đã ghi kiểm toán append-only.`,
        );
        setRevision((v) => v + 1);
      }
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setActionError(cause?.status === 403 ? 'Bạn không có quyền kích hoạt đánh giá tự động hóa.' : cause?.message || 'Không thể chạy đánh giá tự động hóa.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  function updateRule(ruleKey: BoundedAutomationRuleKey, patch: Partial<AutomationRuleConfig>) {
    setRules((prev) => prev.map((rule) => (rule.ruleKey === ruleKey ? { ...rule, ...patch } : rule)));
  }

  return (
    <div className="space-y-5" data-testid="workflow-automation-tab">
      <Card className={killSwitchActive ? 'border-red-300 bg-red-50/50' : 'border-teal-200 bg-teal-50/30'}>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex items-start gap-3">
            <Power className={`mt-0.5 size-5 shrink-0 ${killSwitchActive ? 'text-red-700' : 'text-teal-700'}`} />
            <div>
              <p className="text-sm font-semibold">
                Công tắc ngắt khẩn cấp (Global Kill-Switch):{' '}
                <span className={killSwitchActive ? 'text-red-800' : 'text-teal-800'}>
                  {killSwitchActive ? 'ĐANG NGẮT TOÀN BỘ' : 'Bình thường (Cho phép đánh giá)'}
                </span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Khi bật Kill-Switch, mọi quy tắc tự động hóa nội bộ đều tạm dừng phát hành cảnh báo. Tự động hóa không bao giờ tự gửi tin cho khách hàng hay thay đổi trạng thái Lead.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={killSwitchActive ? 'default' : 'destructive'}
              aria-pressed={killSwitchActive}
              disabled={busy !== null || loading}
              title={busy !== null || loading ? 'Đang đồng bộ trạng thái tự động hóa…' : (killSwitchActive ? 'Tắt công tắc ngắt khẩn cấp' : 'Bật công tắc ngắt khẩn cấp')}
              data-testid="automation-kill-switch-toggle"
              onClick={() =>
                void saveRules(
                  !killSwitchActive,
                  rules,
                  !killSwitchActive ? 'Đã kích hoạt Global Kill-Switch.' : 'Đã tắt Global Kill-Switch.',
                )
              }
            >
              <Power className="mr-1.5 size-3.5" />
              {killSwitchActive ? 'Tắt Kill-Switch' : 'Bật Kill-Switch'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || loading}
              title={busy !== null || loading ? 'Đang xử lý yêu cầu tự động hóa…' : 'Chạy thử các quy tắc mà không ghi nhật ký thực thi'}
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
              title={busy !== null || loading ? 'Đang xử lý yêu cầu tự động hóa…' : 'Chạy đánh giá các quy tắc và lưu vết kiểm toán'}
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
      <div aria-live="polite" aria-atomic="true">
        {statusMessage && (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
            {statusMessage}
          </p>
        )}
      </div>

      {lastDryRun && (
        <Card className="border-amber-200 bg-amber-50/40" data-testid="automation-dry-run-preview">
          <CardHeader className="py-3">
            <CardTitle className="text-sm">
              Kết quả chạy thử gần nhất (Dry-run · {lastDryRun.evaluatedRules} quy tắc · {lastDryRun.findingsCount} phát hiện)
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs">
            {lastDryRun.findings.length === 0 ? (
              <p className="text-muted-foreground">Không có phát hiện nào trong lượt chạy thử.</p>
            ) : (
              <ul className="space-y-1.5">
                {lastDryRun.findings.slice(0, 10).map((f) => (
                  <li key={f.id} className="rounded border bg-background px-2.5 py-1.5">
                    <span className="font-mono font-semibold">{f.ruleKey}</span>{' '}
                    <Badge variant="outline" className="text-[10px]">{f.severity}</Badge>{' '}
                    <span className="text-muted-foreground">[{f.targetEntityType}:{f.targetEntityId}]</span> — {f.summary}
                    <p className="mt-0.5 text-[11px] text-teal-900">Đề xuất: {f.recommendedAction}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <WorkflowTemplatesCard busy={busy !== null || loading} killSwitchActive={killSwitchActive} onDryRun={() => void runEvaluate(true)} />
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">5 Quy tắc tự động hóa nội bộ có kiểm soát</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Chỉ phát hành cảnh báo và nhắc nhở nội bộ, lưu nhật ký kiểm toán không ghi đè.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={busy !== null || loading}
            title={busy !== null || loading ? 'Đang đồng bộ hoặc lưu cấu hình quy tắc…' : 'Lưu thay đổi của 5 quy tắc tự động hóa'}
            data-testid="automation-save-rules-button"
            onClick={() => void saveRules(killSwitchActive, rules, 'Đã lưu cấu hình 5 quy tắc tự động hóa nội bộ.')}
          >
            <Save className="mr-1.5 size-3.5" />
            {busy === 'save' ? 'Đang lưu…' : 'Lưu cấu hình quy tắc'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {BOUNDED_RULES_META.map((meta) => {
            const rule = rules.find((r) => r.ruleKey === meta.ruleKey) ?? {
              id: null,
              ruleKey: meta.ruleKey,
              displayName: meta.displayName,
              enabled: true,
              thresholdMinutes: meta.defaultThresholdMinutes,
              severity: meta.defaultSeverity,
            };
            return (
              <div
                key={meta.ruleKey}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 text-xs"
                data-testid={`automation-rule-${meta.ruleKey}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 font-semibold text-foreground">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => updateRule(meta.ruleKey, { enabled: e.target.checked })}
                      />
                      {rule.displayName || meta.displayName}
                    </label>
                    <Badge variant="outline" className="font-mono text-[10px]">{meta.ruleKey}</Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">{meta.description}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-muted-foreground">
                    <span>Mức độ:</span>
                    <select
                      className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
                      aria-label={`Mức độ ${meta.ruleKey}`}
                      value={rule.severity}
                      onChange={(e) => updateRule(meta.ruleKey, { severity: e.target.value as AutomationSeverity })}
                    >
                      {SEVERITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>
                  <span className="text-muted-foreground">Ngưỡng (phút):</span>
                  <Input
                    type="number"
                    min={1}
                    max={43200}
                    className="h-8 w-24 text-xs"
                    aria-label={`Ngưỡng ${meta.ruleKey}`}
                    value={rule.thresholdMinutes}
                    onChange={(e) => {
                      const parsed = Math.trunc(Number(e.target.value));
                      const val = Number.isFinite(parsed) ? Math.min(43200, Math.max(1, parsed)) : 1;
                      updateRule(meta.ruleKey, { thresholdMinutes: val });
                    }}
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <WorkflowGovernedActionsSection refreshSignal={revision} />

      <Card data-testid="automation-runs-table">
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4" /> Nhật ký chạy & Phát hiện (Append-only Audit)
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            title={loading ? 'Đang tải nhật ký tự động hóa…' : 'Làm mới nhật ký chạy tự động hóa'}
            onClick={() => setRevision((v) => v + 1)}
          >
            <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </Button>
        </CardHeader>
        <CardContent aria-busy={loading}>
          <div aria-live="polite" aria-atomic="true">
            {loading && <p className="py-4 text-sm text-muted-foreground">Đang tải nhật ký tự động hóa…</p>}
          </div>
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
                  {runs.map((run) => {
                    const findings = run.findings ?? [];
                    const count = run.findingsCount ?? findings.length;
                    return (
                      <tr key={run.runId} className="align-top">
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {formatDateTimeVi(run.completedAt || run.startedAt)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={run.dryRun ? 'secondary' : 'outline'}>
                            {run.dryRun ? 'Dry-run' : 'Thực thi'}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant="outline">
                            {run.killSwitchActive ? 'KILL_SWITCH_ACTIVE' : `${run.evaluatedRules} quy tắc`}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">{run.triggeredBy || 'system'}</td>
                        <td className="py-2.5">
                          <p className="font-medium">{count} phát hiện</p>
                          {findings.length > 0 && (
                            <ul className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                              {findings.slice(0, 5).map((f) => (
                                <li key={f.id}>
                                  <span className="font-mono font-semibold text-foreground">{f.ruleKey}</span>{' '}
                                  ({f.severity}): {f.summary}
                                  {f.recommendedAction ? ` — ${f.recommendedAction}` : ''}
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
