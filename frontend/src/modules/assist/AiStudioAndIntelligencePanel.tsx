import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity, AlertTriangle, BarChart3, CheckCircle2, FileSpreadsheet, Layers,
  Play, Plus, RefreshCw, ShieldCheck, Sparkles, TrendingUp, XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { NorthStartPermissionProvider, northStart, useSession } from '@/providers/north-start';
import type { IntelligenceMode } from '@/api/ai-center-types';

interface SpecialistFinding { readonly specialistId: string; readonly displayName: string; readonly status: 'ok' | 'partial' | 'unavailable'; readonly summary: string; readonly toolsInvoked: readonly string[]; }
interface ExecutiveChartSeries { readonly label: string; readonly currency: string; readonly value: number; }
interface ExecutiveResult {
  readonly runId: string; readonly generationMode: string; readonly intelligenceMode: IntelligenceMode;
  readonly executiveSummary: string; readonly rootCauseHypotheses: readonly string[]; readonly missingEvidenceDisclosures: readonly string[];
  readonly specialists: readonly SpecialistFinding[];
  readonly actionPlan: ReadonlyArray<{ readonly priority: string; readonly ownerRole: string; readonly action: string; readonly targetKpi: string }>;
  readonly chartSpec: { readonly title: string; readonly series: readonly ExecutiveChartSeries[] };
}
interface ProactiveSnapshot {
  readonly generatedAt: string;
  readonly signals: ReadonlyArray<{ readonly signalId: string; readonly severity: string; readonly title: string; readonly detail: string; readonly zScore: number | null; readonly currency: string | null }>;
  readonly predictiveModels: ReadonlyArray<{ readonly modelName: string; readonly status: string; readonly observedSamples: number; readonly requiredMinSamples: number; readonly summary: string; readonly honestyDisclosure: string }>;
}
interface CustomAgentDto { readonly id: string; readonly agentKey: string; readonly displayName: string; readonly goal: string; readonly roleScope: string; readonly preferredModelRole: string; readonly status: string; readonly allowedTools: readonly string[]; }
interface CustomSkillDto { readonly id: string; readonly skillKey: string; readonly version: number; readonly displayName: string; readonly purpose: string; readonly approvalStatus: string; }
interface ImprovementProposalDto { readonly id: string; readonly targetKind: string; readonly targetKey: string; readonly title: string; readonly evidenceSummary: string; readonly offlineEvalStatus: string; readonly status: string; }
interface FeedbackAnalyticsDto { readonly totalProposals: number; readonly humanCorrectionsCount: number; readonly byAgent: ReadonlyArray<{ readonly agentId: string; readonly total: number; readonly acceptanceRate: number | null }>; }
interface TabularResult { readonly rowCount: number; readonly columnCount: number; readonly summary: string; readonly outliers: ReadonlyArray<{ readonly rowIndex: number; readonly column: string; readonly value: number; readonly zScore: number }>; readonly caveats: readonly string[]; }

/**
 * Ultimate AI Command Center — Multi-Agent Executive Root-Cause, Proactive Signals,
 * No-Code Agent/Skill Studio, Governed Self-Improvement & Tabular Intelligence.
 */
export function AiStudioAndIntelligencePanel({ onChanged }: { readonly onChanged?: () => void }) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [execPrompt, setExecPrompt] = useState('Phân tích hiệu suất doanh thu, chi phí quảng cáo và chất lượng dữ liệu tháng này');
  const [execMode, setExecMode] = useState<IntelligenceMode>('deep');
  const [execBusy, setExecBusy] = useState(false);
  const [execResult, setExecResult] = useState<ExecutiveResult | null>(null);

  const [proactive, setProactive] = useState<ProactiveSnapshot | null>(null);
  const [customAgents, setCustomAgents] = useState<readonly CustomAgentDto[]>([]);
  const [customSkills, setCustomSkills] = useState<readonly CustomSkillDto[]>([]);
  const [improvements, setImprovements] = useState<readonly ImprovementProposalDto[]>([]);
  const [feedback, setFeedback] = useState<FeedbackAnalyticsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // No-Code Agent Studio quick-create state
  const [agentKey, setAgentKey] = useState('');
  const [agentName, setAgentName] = useState('');
  const [agentGoal, setAgentGoal] = useState('');
  const [skillKey, setSkillKey] = useState('');
  const [skillName, setSkillName] = useState('');
  const [skillPurpose, setSkillPurpose] = useState('');

  // Multimodal Tabular CSV analyzer state
  const [csvContent, setCsvContent] = useState('channel,currency,spend,leads\nMeta,VND,12000000,45\nTikTok,VND,9500000,38\nGoogle,VND,4200000,19');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvResult, setCsvResult] = useState<TabularResult | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    const [p, a, s, imp, fb] = await Promise.allSettled([
      northStart.request<ProactiveSnapshot>('/v1/ai-center/intelligence/proactive-signals', { redirectOnForbidden: false }),
      northStart.request<{ items?: CustomAgentDto[] }>('/v1/ai-center/studio/agents', { redirectOnForbidden: false }),
      northStart.request<{ items?: CustomSkillDto[] }>('/v1/ai-center/studio/skills', { redirectOnForbidden: false }),
      canManage ? northStart.request<{ items?: ImprovementProposalDto[] }>('/v1/ai-center/improvement/proposals', { redirectOnForbidden: false }) : Promise.resolve({ items: [] }),
      canManage ? northStart.request<FeedbackAnalyticsDto>('/v1/ai-center/improvement/analytics', { redirectOnForbidden: false }) : Promise.resolve(null),
    ]);
    if (p.status === 'fulfilled') setProactive(p.value);
    if (a.status === 'fulfilled') setCustomAgents(a.value.items ?? []);
    if (s.status === 'fulfilled') setCustomSkills(s.value.items ?? []);
    if (imp.status === 'fulfilled') setImprovements(imp.value.items ?? []);
    if (fb.status === 'fulfilled' && fb.value) setFeedback(fb.value);
    setLoading(false);
  }, [canManage]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  async function runExecutiveMultiAgent() {
    if (execBusy || execPrompt.trim().length < 3) return;
    setExecBusy(true); setError(''); setNotice('');
    try {
      const res = await northStart.request<ExecutiveResult>('/v1/ai-center/executive/root-cause-analysis', {
        method: 'POST', body: JSON.stringify({ question: execPrompt.trim(), intelligenceMode: execMode }), redirectOnForbidden: false,
      });
      setExecResult(res); setNotice(`Đã hoàn tất phân tích 5 Agent chuyên trách (runId: ${res.runId.slice(0, 8)}).`); onChanged?.();
    } catch (cause: any) { setError(cause?.message || 'Không thể chạy phân tích đa Agent.'); }
    finally { setExecBusy(false); }
  }

  async function createCustomAgent(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || !agentKey.trim() || !agentName.trim() || !agentGoal.trim()) return;
    setError('');
    try {
      await northStart.request('/v1/ai-center/studio/agents', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ agentKey: agentKey.trim().toLowerCase(), displayName: agentName.trim(), goal: agentGoal.trim(), roleScope: 'manager', preferredModelRole: 'balanced', allowedTools: ['ads.read_campaign_summary', 'ops.read_data_quality', 'report.build_structured_summary'] }),
      });
      setAgentKey(''); setAgentName(''); setAgentGoal(''); setNotice('Đã lưu hồ sơ Agent tùy chỉnh (tuân thủ ranh giới I-03/RBAC).'); await loadAll();
    } catch (cause: any) { setError(cause?.message || 'Không thể tạo Agent tùy chỉnh.'); }
  }

  async function createCustomSkill(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !skillKey.trim() || !skillName.trim() || !skillPurpose.trim()) return;
    setError('');
    try {
      await northStart.request('/v1/ai-center/studio/skills', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ skillKey: skillKey.trim().toLowerCase(), displayName: skillName.trim(), purpose: skillPurpose.trim(), allowedTools: ['kb.search_approved', 'ops.read_data_quality'] }),
      });
      setSkillKey(''); setSkillName(''); setSkillPurpose(''); setNotice('Đã tạo bản nháp Kỹ năng (Skill) mới — chờ Admin phê duyệt.'); await loadAll();
    } catch (cause: any) { setError(cause?.message || 'Không thể tạo Kỹ năng mới.'); }
  }

  async function approveSkill(skillId: string) {
    setError('');
    try {
      await northStart.request(`/v1/ai-center/studio/skills/${encodeURIComponent(skillId)}/approve`, { method: 'POST', redirectOnForbidden: false });
      setNotice('Đã phê duyệt Kỹ năng vào danh mục sản xuất.');
      await loadAll();
    } catch (cause: any) {
      setError(cause?.message || 'Không thể phê duyệt Kỹ năng.');
    }
  }

  async function reviewImprovement(proposalId: string, decision: 'approved' | 'rejected') {
    setError('');
    try {
      await northStart.request(`/v1/ai-center/improvement/proposals/${encodeURIComponent(proposalId)}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
        redirectOnForbidden: false,
      });
      setNotice(`Đã cập nhật trạng thái đề xuất cải thiện: ${decision}.`);
      await loadAll();
    } catch (cause: any) {
      setError(cause?.message || 'Không thể duyệt đề xuất cải thiện.');
    }
  }

  async function runTabularAnalysis() {
    if (csvBusy || csvContent.trim().length < 5) return;
    setCsvBusy(true);
    setError('');
    try {
      const res = await northStart.request<TabularResult>('/v1/ai-center/multimodal/analyze-tabular', {
        method: 'POST',
        body: JSON.stringify({ format: 'csv', content: csvContent, title: 'Phân tích bảng thương mại' }),
        redirectOnForbidden: false,
      });
      setCsvResult(res);
    } catch (cause: any) {
      setError(cause?.message || 'Không thể phân tích dữ liệu bảng.');
    } finally {
      setCsvBusy(false);
    }
  }

  const maxByCurrency = new Map<string, number>();
  for (const s of execResult?.chartSpec.series ?? []) {
    maxByCurrency.set(s.currency, Math.max(maxByCurrency.get(s.currency) ?? 1, s.value));
  }

  return (
    <div className="space-y-4" data-testid="ai-studio-intelligence-panel">
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{notice}</p>}

      {/* 1. AG-10 Executive Multi-Agent Cross-Domain Root-Cause Orchestrator */}
      <Card data-testid="ai-executive-multi-agent-card">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm text-[#17233B]">
            <Layers className="size-4 text-[#0D9488]" aria-hidden="true" />
            Điều phối Đa Agent Chuyên trách (AG-10 Executive Master)
          </CardTitle>
          <Badge variant="outline" className="text-[10px]">5 luồng song song · Không trộn tiền tệ · I-03</Badge>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={execPrompt}
                onChange={(e) => setExecPrompt(e.target.value)}
                aria-label="Câu hỏi điều hành liên phòng ban"
                className="h-8 min-w-[240px] flex-1 text-xs"
                data-testid="executive-question-input"
              />
              <select
                value={execMode}
                onChange={(e) => setExecMode(e.target.value as IntelligenceMode)}
                aria-label="Chế độ điều phối đa Agent"
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="balanced">Cân bằng</option>
                <option value="deep">Chuyên sâu</option>
                <option value="research">Nghiên cứu</option>
              </select>
              <Button type="button" size="sm" className="h-8 gap-1.5 text-xs" disabled={execBusy} onClick={() => void runExecutiveMultiAgent()} data-testid="run-executive-multi-agent-btn">
                <Play className="size-3.5" aria-hidden="true" />
                {execBusy ? 'Đang điều phối 5 Agent…' : 'Chạy phân tích liên phòng ban'}
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">Điều phối đa Agent liên phòng ban dành cho vai trò Manager và Admin.</p>
          )}

          {execResult && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/15 p-3" data-testid="executive-multi-agent-result">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#17233B]">{execResult.executiveSummary}</p>
                <Badge variant="secondary" className="font-mono text-[10px]">{execResult.generationMode}</Badge>
              </div>
              <div className="grid gap-2 md:grid-cols-3 lg:grid-cols-5">
                {execResult.specialists.map((sp) => (
                  <div key={sp.specialistId} className="rounded-md border border-border/80 bg-card p-2 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[#17233B]">{sp.displayName}</span>
                      <Badge variant={sp.status === 'ok' ? 'secondary' : 'outline'} className="text-[10px]">{sp.status}</Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{sp.summary}</p>
                  </div>
                ))}
              </div>
              {execResult.missingEvidenceDisclosures.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-950 space-y-0.5">
                  <p className="font-semibold">Công bố dữ liệu chưa đủ (trung thực — không tự suy diễn):</p>
                  {execResult.missingEvidenceDisclosures.map((d, i) => <p key={i}>• {d}</p>)}
                </div>
              )}
              {execResult.chartSpec.series.length > 0 && (
                <div className="rounded-md border border-border bg-card p-2.5 space-y-2">
                  <p className="flex items-center gap-1.5 font-semibold text-[#17233B]"><BarChart3 className="size-3.5 text-[#2457D6]" /> {execResult.chartSpec.title}</p>
                  <div className="space-y-1.5">
                    {execResult.chartSpec.series.map((s) => (
                      <div key={s.label} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                        <span className="col-span-4 truncate font-medium text-foreground">{s.label}</span>
                        <div className="col-span-6 h-3 overflow-hidden rounded bg-muted">
                          <div className="h-full rounded bg-[#0D9488]" style={{ width: `${Math.max(4, Math.round((s.value / (maxByCurrency.get(s.currency) ?? 1)) * 100))}%` }} />
                        </div>
                        <span className="col-span-2 text-right font-mono tabular-nums">{s.value.toLocaleString('en-US')} {s.currency}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {execResult.actionPlan.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-[#17233B]">Kế hoạch hành động đề xuất (I-03 chờ phê duyệt):</p>
                  <ul className="space-y-1">
                    {execResult.actionPlan.map((act, i) => (
                      <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 bg-card px-2.5 py-1.5">
                        <span><strong>[{act.ownerRole}]</strong> {act.action}</span>
                        <Badge variant="outline" className="text-[10px]">KPI: {act.targetKpi}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Proactive Anomaly & Deterministic Predictive Readiness */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card data-testid="ai-proactive-signals-card">
          <CardHeader className="flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-[#17233B]">
              <TrendingUp className="size-4 text-[#2457D6]" aria-hidden="true" />
              Tín hiệu Chủ động &amp; Dự báo Thống kê
            </CardTitle>
            <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Làm mới tín hiệu chủ động" onClick={() => void loadAll()} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {proactive ? (
              <>
                {proactive.signals.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border p-2.5 text-muted-foreground">Không phát hiện bất thường thống kê nghiêm trọng (Z-score &lt; 2.0) trong cửa sổ gần đây.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {proactive.signals.map((sig) => (
                      <li key={sig.signalId} className="rounded-md border border-amber-200 bg-amber-50/60 p-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-amber-950">{sig.title}</span>
                          <Badge variant={sig.severity === 'high' ? 'destructive' : 'outline'} className="text-[10px]">{sig.severity}</Badge>
                        </div>
                        <p className="text-[11px] text-amber-900">{sig.detail}</p>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <p className="font-semibold text-[#17233B]">Độ sẵn sàng mô hình dự báo (chặn LLM đoán mò):</p>
                  {proactive.predictiveModels.map((m) => (
                    <div key={m.modelName} className="rounded-md border border-border/80 bg-muted/15 p-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold">{m.modelName}</span>
                        <Badge variant={m.status === 'STATISTICAL_ACTIVE' ? 'secondary' : 'outline'} className="text-[10px]">
                          {m.status === 'STATISTICAL_ACTIVE' ? 'Đủ mẫu thống kê' : `Thiếu mẫu (${m.observedSamples}/${m.requiredMinSamples})`}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{m.summary}</p>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">Đang đánh giá tín hiệu chủ động…</p>
            )}
          </CardContent>
        </Card>

        {/* 3. Multimodal Tabular / CSV Deterministic Analyzer */}
        <Card data-testid="ai-tabular-analyzer-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-[#17233B]">
              <FileSpreadsheet className="size-4 text-[#0D9488]" aria-hidden="true" />
              Phân tích Bảng &amp; Dữ liệu CSV (Tất định + Bất thường Z-score)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <textarea
              rows={4}
              value={csvContent}
              onChange={(e) => setCsvContent(e.target.value)}
              aria-label="Nội dung CSV cần phân tích"
              className="w-full rounded-md border border-border bg-background p-2 font-mono text-[11px]"
            />
            <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" disabled={csvBusy} onClick={() => void runTabularAnalysis()} data-testid="run-tabular-analysis-btn">
              <Sparkles className="size-3.5 text-[#0D9488]" /> {csvBusy ? 'Đang tính toán…' : 'Phân tích thống kê & phát hiện bất thường'}
            </Button>
            {csvResult && (
              <div className="rounded-md border border-border bg-muted/15 p-2.5 space-y-1.5" data-testid="tabular-analysis-result">
                <p className="font-medium text-[#17233B]">{csvResult.summary}</p>
                {csvResult.outliers.length > 0 && (
                  <p className="text-[11px] text-amber-900">
                    <AlertTriangle className="mr-1 inline size-3" /> Phát hiện {csvResult.outliers.length} giá trị bất thường (Z-score ≥ 2.0).
                  </p>
                )}
                {csvResult.caveats.map((c, i) => <p key={i} className="text-[11px] text-muted-foreground">• {c}</p>)}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 4. No-Code Agent Studio & Custom Skill Registry */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card data-testid="ai-no-code-agent-studio-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-[#17233B]">
              <ShieldCheck className="size-4 text-[#0D9488]" aria-hidden="true" />
              No-Code Agent Studio ({customAgents.length} Agent tùy chỉnh)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {isAdmin && (
              <form onSubmit={(e) => void createCustomAgent(e)} className="grid gap-1.5 rounded-md border border-border/80 bg-muted/15 p-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <Input value={agentKey} onChange={(e) => setAgentKey(e.target.value)} placeholder="Mã agent (vd: daily_kpi_coach)" className="h-7 text-xs" />
                  <Input value={agentName} onChange={(e) => setAgentName(e.target.value)} placeholder="Tên hiển thị" className="h-7 text-xs" />
                </div>
                <div className="flex gap-1.5">
                  <Input value={agentGoal} onChange={(e) => setAgentGoal(e.target.value)} placeholder="Mục tiêu nghiệp vụ của Agent…" className="h-7 text-xs" />
                  <Button type="submit" size="sm" className="h-7 gap-1 px-2.5 text-xs"><Plus className="size-3" /> Tạo Agent</Button>
                </div>
              </form>
            )}
            {customAgents.length === 0 ? (
              <p className="text-muted-foreground">Chưa có Agent tùy chỉnh nào. Admin có thể định nghĩa Agent mới bị ràng buộc bởi danh mục công cụ R0/R1.</p>
            ) : (
              <ul className="space-y-1.5">
                {customAgents.map((a) => (
                  <li key={a.id} className="rounded-md border border-border/80 p-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#17233B]">{a.displayName}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">{a.agentKey} · {a.preferredModelRole}</Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{a.goal}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card data-testid="ai-custom-skill-and-improvement-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-[#17233B]">
              <Activity className="size-4 text-[#2457D6]" aria-hidden="true" />
              Kỹ năng Tùy chỉnh ({customSkills.length}) &amp; Vòng lặp Cải thiện AI
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {canManage && (
              <form onSubmit={(e) => void createCustomSkill(e)} className="grid gap-1.5 rounded-md border border-border/80 bg-muted/15 p-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <Input value={skillKey} onChange={(e) => setSkillKey(e.target.value)} placeholder="Mã skill (vd: vip_upsell_brief)" className="h-7 text-xs" />
                  <Input value={skillName} onChange={(e) => setSkillName(e.target.value)} placeholder="Tên kỹ năng" className="h-7 text-xs" />
                </div>
                <div className="flex gap-1.5">
                  <Input value={skillPurpose} onChange={(e) => setSkillPurpose(e.target.value)} placeholder="Mục đích sử dụng…" className="h-7 text-xs" />
                  <Button type="submit" size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-xs"><Plus className="size-3" /> Tạo bản nháp</Button>
                </div>
              </form>
            )}
            {customSkills.length > 0 && (
              <ul className="space-y-1.5">
                {customSkills.map((sk) => (
                  <li key={sk.id} className="flex items-center justify-between gap-2 rounded-md border border-border/80 px-2.5 py-1.5">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[#17233B]">{sk.displayName} <span className="font-mono text-[10px] text-muted-foreground">v{sk.version}</span></p>
                      <p className="truncate text-[11px] text-muted-foreground">{sk.purpose}</p>
                    </div>
                    {sk.approvalStatus === 'draft' && isAdmin ? (
                      <Button type="button" size="sm" className="h-6 px-2 text-[11px]" onClick={() => void approveSkill(sk.id)}>Duyệt</Button>
                    ) : (
                      <Badge variant={sk.approvalStatus === 'approved' ? 'secondary' : 'outline'} className="text-[10px]">{sk.approvalStatus}</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {feedback && (
              <div className="rounded-md border border-border/80 bg-muted/15 p-2 space-y-1">
                <p className="font-semibold text-[#17233B]">Phản hồi &amp; Hiệu chỉnh con người: {feedback.totalProposals} đề xuất · {feedback.humanCorrectionsCount} lượt chỉnh sửa</p>
                {improvements.length > 0 && (
                  <ul className="space-y-1 pt-1">
                    {improvements.slice(0, 4).map((imp) => (
                      <li key={imp.id} className="flex items-center justify-between gap-2 rounded border bg-card px-2 py-1">
                        <span className="truncate">{imp.title} ({imp.offlineEvalStatus})</span>
                        {imp.status === 'pending_review' && canManage ? (
                          <span className="flex shrink-0 gap-1">
                            <Button type="button" size="icon" variant="ghost" className="size-6 text-emerald-700" aria-label="Duyệt cải thiện" onClick={() => void reviewImprovement(imp.id, 'approved')}><CheckCircle2 className="size-3.5" /></Button>
                            <Button type="button" size="icon" variant="ghost" className="size-6 text-rose-700" aria-label="Từ chối cải thiện" onClick={() => void reviewImprovement(imp.id, 'rejected')}><XCircle className="size-3.5" /></Button>
                          </span>
                        ) : (
                          <Badge variant="outline" className="text-[10px]">{imp.status}</Badge>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
