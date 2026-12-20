import { useEffect, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, ClipboardCheck, History, Info, Play, RefreshCw, ShieldAlert, ShieldCheck, Sliders, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { PageHeader } from '@/design-system/components';
import { NorthStartPermissionProvider, isCommercialStable, northStart, roleLabel, useSession } from '@/providers/north-start';
import { formatDateTimeVi, type CopilotGenerationMode } from '@/api/w4-types';
import type {
  AgentAllowedRole,
  AgentCatalogEntry,
  AgentCatalogResponse,
  AgentRunDetailResponse,
  AgentRunRecord,
  AgentRunsListResponse,
  DurableAgentId,
} from '@/api/ai-center-types';
import { AiCenterProposalInbox } from './AiCenterProposalInbox';
import { AiGatewayAndOpsPanel } from './AiGatewayAndOpsPanel';
import { AiWorkspaceConversationView } from './AiWorkspaceConversationView';
import { WorkforceQueueAndControlsPanel } from './WorkforceQueueAndControlsPanel';

type AiCenterTab = 'workspace' | 'catalog' | 'proposals' | 'runs' | 'governance';

const GENERATION_MODE_LABELS: Readonly<Record<CopilotGenerationMode, string>> = {
  DETERMINISTIC_RULES: 'DETERMINISTIC_RULES · Quy tắc xác định (Model tắt)',
  MODEL_ASSISTED_TEST_DOUBLE: 'MODEL_ASSISTED_TEST_DOUBLE · Mô hình kiểm thử cục bộ',
  MODEL_ASSISTED: 'MODEL_ASSISTED · Mô hình AI hỗ trợ (I-03 Draft-only)',
};

const RUNNABLE_ENDPOINTS: Partial<Record<DurableAgentId, string>> = {
  'AG-06_SALES_FOLLOWUP_AGENT': '/v1/ai-center/runs/sales-daily-brief',
  'AG-03_MANAGER_OPS_COPILOT': '/v1/ai-center/runs/AG-03_MANAGER_OPS_COPILOT',
  'AG-05_MARKETING_INTELLIGENCE': '/v1/ai-center/runs/marketing-intelligence',
  'AG-09_KNOWLEDGE_STEWARD': '/v1/ai-center/runs/AG-09_KNOWLEDGE_STEWARD',
};

const RUN_STATUS_LABELS: Readonly<Record<AgentRunRecord['status'], string>> = {
  queued: 'Chờ chạy',
  running: 'Đang chạy',
  completed: 'Hoàn tất',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
};

/**
 * PDX-05 First-Class AI Workspace + H2 AI Workforce Administration (AIP-05 / AUT-T03 / AG-06).
 * Separates daily user AI Workspace threads/artifacts from advanced Agent Catalog & Model Governance.
 */
export function AiCenterPage() {
  const { session, generation } = useSession();
  const commercialStable = isCommercialStable(session);
  const userRole = (session.context?.role ?? 'viewer') as AgentAllowedRole;
  const canViewRuns = NorthStartPermissionProvider.canIntake(session);

  const [tab, setTab] = useState<AiCenterTab>('workspace');
  const [mobileInfoOpen, setMobileInfoOpen] = useState(false);
  const [agents, setAgents] = useState<AgentCatalogEntry[]>([]);
  const [generationMode, setGenerationMode] = useState<CopilotGenerationMode>('DETERMINISTIC_RULES');
  const [runs, setRuns] = useState<AgentRunRecord[]>([]);
  const [pendingProposals, setPendingProposals] = useState(0);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [loadingRuns, setLoadingRuns] = useState(canViewRuns);
  const [error, setError] = useState('');
  const [runNotice, setRunNotice] = useState('');
  const [runningAgent, setRunningAgent] = useState<DurableAgentId | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [runDetails, setRunDetails] = useState<Record<string, AgentRunDetailResponse>>({});
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null);
  const epochRef = useRef(0);

  useEffect(() => {
    if (commercialStable) {
      setLoadingCatalog(false);
      setLoadingRuns(false);
      setError('');
      return;
    }
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoadingCatalog(true);
    setLoadingRuns(canViewRuns);
    setError('');

    const catalogReq = northStart.request<AgentCatalogResponse>('/v1/ai-center/agents', {
      signal: controller.signal,
      redirectOnForbidden: false,
    });
    const runsReq = canViewRuns
      ? northStart.request<AgentRunsListResponse>('/v1/ai-center/runs?limit=25', {
          signal: controller.signal,
          redirectOnForbidden: false,
        })
      : Promise.resolve<AgentRunsListResponse>({ items: [] });
    const propsReq = canViewRuns
      ? northStart.request<{ items?: Array<{ status?: string }> }>('/v1/ai-center/proposals', {
          signal: controller.signal,
          redirectOnForbidden: false,
        })
      : Promise.resolve<{ items?: Array<{ status?: string }> }>({ items: [] });

    Promise.allSettled([catalogReq, runsReq, propsReq]).then(([catalogRes, runsRes, propsRes]) => {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      if (catalogRes.status === 'fulfilled') {
        const list = [...(catalogRes.value.items ?? [])];
        setAgents(list);
        setGenerationMode(list[0]?.generationMode ?? 'DETERMINISTIC_RULES');
      } else if (catalogRes.reason?.name !== 'AbortError') {
        setError(catalogRes.reason?.message || 'Không thể tải danh mục Agent AI.');
      }
      if (runsRes.status === 'fulfilled') {
        setRuns([...(runsRes.value.items ?? [])]);
      } else if (runsRes.reason?.name !== 'AbortError' && catalogRes.status === 'fulfilled') {
        setError(runsRes.reason?.message || 'Không thể tải lịch sử chạy bền vững.');
      }
      if (propsRes.status === 'fulfilled') {
        const items = propsRes.value.items ?? [];
        setPendingProposals(items.filter((p) => (p.status ?? 'pending_review') === 'pending_review' || p.status === 'pending').length);
      }
      setLoadingCatalog(false);
      setLoadingRuns(false);
    });
    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [canViewRuns, commercialStable, refreshSignal, generation]);

  async function runAgent(agent: AgentCatalogEntry) {
    const endpoint = RUNNABLE_ENDPOINTS[agent.agentId];
    if (!endpoint || runningAgent) return;
    const ticket = northStart.generation;
    setRunningAgent(agent.agentId);
    setError('');
    setRunNotice('');
    try {
      const resp = await northStart.request<{ summary?: string; run?: AgentRunRecord; generationMode?: CopilotGenerationMode }>(
        endpoint,
        { method: 'POST', body: JSON.stringify({}), redirectOnForbidden: false },
      );
      if (ticket !== northStart.generation) return;
      if (resp.generationMode) setGenerationMode(resp.generationMode);
      const runId = resp.run?.id;
      setRunNotice(`${agent.displayName} hoàn tất${runId ? ` (runId: ${runId})` : ''}: ${resp.summary ?? 'Đã ghi nhận phiên chạy.'}`);
      setRefreshSignal((v) => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? `Vai trò ${roleLabel(userRole)} không được chạy ${agent.displayName}.` : cause?.message || `Không thể chạy ${agent.displayName}.`);
    } finally {
      if (ticket === northStart.generation) setRunningAgent(null);
    }
  }

  async function toggleRunTrace(runId: string) {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(runId);
    if (runDetails[runId]) return;
    const ticket = northStart.generation;
    setLoadingRunId(runId);
    try {
      const detail = await northStart.request<AgentRunDetailResponse>(`/v1/ai-center/runs/${encodeURIComponent(runId)}`, {
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setRunDetails((prev) => ({ ...prev, [runId]: detail }));
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể tải chi tiết step trace.');
    } finally {
      if (ticket === northStart.generation) setLoadingRunId(null);
    }
  }

  if (commercialStable) {
    return (
      <div className="space-y-4" data-testid="ai-center-page">
        <PageHeader title="AI Workspace" description="Chế độ Commercial Stable đang hoạt động." meta={<Badge variant="outline" data-testid="ai-center-commercial-stable-badge" className="text-[11px]">Commercial Stable</Badge>} />
        <Card data-testid="ai-center-commercial-stable-notice" className="border-slate-200 bg-slate-50/70">
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><ShieldAlert className="size-4 text-slate-700" aria-hidden="true" />Tính năng AI &amp; Tự động hóa đang tắt</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <p className="text-foreground">Chế độ Commercial Stable đang bật: các tính năng AI Copilot, AI Workforce và Tự động hóa đã được tắt ở máy chủ (CAPABILITY_DISABLED). Toàn bộ nghiệp vụ Commercial Core vẫn hoạt động đầy đủ.</p>
            <div className="flex flex-wrap gap-3 text-xs"><Link to="/leads" className="font-medium text-primary hover:underline">Mở Khách tiềm năng →</Link><Link to="/customers" className="font-medium text-primary hover:underline">Mở Khách hàng 360 →</Link><Link to="/knowledge" className="font-medium text-primary hover:underline">Mở Kho tri thức →</Link></div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 lg:space-y-4" data-testid="ai-center-page">
      {/* Desktop full header */}
      <div className="hidden lg:block">
        <PageHeader
          title="AI Workspace"
          description="Trợ lý thương mại theo ngữ cảnh · Bảng phân tích có dẫn chứng, hộp thư duyệt đề xuất và quản trị Agent."
          meta={
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="border-amber-200 bg-amber-50 text-[11px] text-amber-900">
                <ShieldAlert className="mr-1 size-3" aria-hidden="true" /> I-03 Chỉ đề xuất · Không tự gửi
              </Badge>
              <Badge variant="outline" className="text-[11px]" data-testid="ai-center-execution-mode">
                {GENERATION_MODE_LABELS[generationMode]}
              </Badge>
            </div>
          }
          actions={
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={tab === 'governance' || tab === 'catalog' ? 'default' : 'outline'}
                className="h-8 text-xs"
                onClick={() => setTab(tab === 'workspace' ? 'catalog' : 'workspace')}
              >
                <Sliders className="mr-1.5 size-3.5" aria-hidden="true" />
                {tab === 'workspace' ? 'Quản trị AI' : 'Về AI Workspace'}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => setRefreshSignal((v) => v + 1)}>
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Làm mới
              </Button>
            </div>
          }
        />
      </div>

      {/* Mobile conversation-first compact bar (< lg): secondary policy/admin banners collapsed behind toggle */}
      <div className="space-y-2 lg:hidden" data-testid="ai-center-mobile-header">
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate text-base font-bold tracking-tight text-foreground">AI Workspace</h2>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={mobileInfoOpen}
              data-testid="ai-center-mobile-policy-toggle"
              className="h-7 px-2 text-[11px]"
              onClick={() => setMobileInfoOpen((v) => !v)}
            >
              <Info className="mr-1 size-3.5" aria-hidden="true" />
              Thông tin & chính sách
              <ChevronDown className={`ml-1 size-3 transition-transform ${mobileInfoOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="Làm mới AI Workspace"
              className="size-7"
              onClick={() => setRefreshSignal((v) => v + 1)}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
        {mobileInfoOpen && (
          <div className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs shadow-xs" data-testid="ai-center-mobile-policy-panel">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="border-amber-200 bg-amber-50 text-[11px] text-amber-900">
                <ShieldAlert className="mr-1 size-3" aria-hidden="true" /> I-03 Chỉ đề xuất · Không tự gửi
              </Badge>
              <Badge variant="outline" className="max-w-full whitespace-normal text-[11px]">
                {GENERATION_MODE_LABELS[generationMode]}
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Trợ lý thương mại theo ngữ cảnh · Bảng phân tích có dẫn chứng, hộp thư duyệt đề xuất và quản trị Agent.
            </p>
            <Button
              type="button"
              size="sm"
              variant={tab === 'governance' || tab === 'catalog' ? 'default' : 'outline'}
              className="h-7 text-[11px]"
              onClick={() => { setTab(tab === 'workspace' ? 'catalog' : 'workspace'); setMobileInfoOpen(false); }}
            >
              <Sliders className="mr-1 size-3" aria-hidden="true" />
              {tab === 'workspace' ? 'Quản trị AI' : 'Về AI Workspace'}
            </Button>
          </div>
        )}
      </div>

      <ErrorNotice message={error} />
      {runNotice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-950">
          {runNotice}
        </p>
      )}

      <Tabs value={tab} onValueChange={(value) => setTab(value as AiCenterTab)}>
        <TabsList
          className="mb-2 lg:mb-3 w-full max-w-full justify-start gap-1 max-md:flex-nowrap max-md:overflow-x-auto md:w-fit md:flex-wrap group-data-[orientation=horizontal]/tabs:h-auto min-h-8 lg:min-h-9 [&_[data-slot=tabs-trigger]]:h-auto [&_[data-slot=tabs-trigger]]:min-h-7 lg:[&_[data-slot=tabs-trigger]]:min-h-8 [&_[data-slot=tabs-trigger]]:flex-none max-lg:[&_[data-slot=tabs-trigger]]:px-2 max-lg:[&_[data-slot=tabs-trigger]]:text-xs"
          aria-label="Danh mục AI Workspace và Quản trị AI"
        >
          <TabsTrigger value="workspace" data-testid="ai-center-tab-workspace">
            <Sparkles className="mr-1.5 size-4" aria-hidden="true" /> AI Workspace
          </TabsTrigger>
          <TabsTrigger value="proposals" data-testid="ai-center-tab-proposals">
            <ClipboardCheck className="mr-1.5 size-4" aria-hidden="true" /> Đề xuất chờ duyệt ({pendingProposals})
          </TabsTrigger>
          <TabsTrigger value="runs" data-testid="ai-center-tab-runs">
            <History className="mr-1.5 size-4" aria-hidden="true" /> Lịch sử chạy ({runs.length})
          </TabsTrigger>
          <TabsTrigger value="catalog" data-testid="ai-center-tab-catalog">
            <Bot className="mr-1.5 size-4" aria-hidden="true" /> Danh mục Agent
          </TabsTrigger>
          <TabsTrigger value="governance" data-testid="ai-center-tab-governance">
            <Sliders className="mr-1.5 size-4" aria-hidden="true" /> Quản trị Model
          </TabsTrigger>
        </TabsList>

        <TabsContent value="workspace">
          <div
            data-testid="ai-workspace-responsive-shell"
            className="max-lg:[&_section]:gap-2 max-lg:[&_section]:p-3 max-lg:[&_section>div:first-child]:max-h-[42vh] max-lg:[&_section>div:first-child]:space-y-2 max-lg:[&_section>div:first-child]:overflow-y-auto max-lg:[&_section>div:first-child_button]:h-7 max-lg:[&_section>div:first-child_button]:px-2 max-lg:[&_section>div:first-child_button]:text-[11px] max-lg:[&_.min-h-56]:min-h-24 max-lg:[&_form]:space-y-1.5 max-lg:[&_form]:pt-2 max-lg:[&_form_textarea]:py-1.5"
          >
            <AiWorkspaceConversationView
              activeRunsCount={runs.length}
              pendingProposalsCount={pendingProposals}
              onOpenRuns={() => setTab('runs')}
              onOpenProposals={() => setTab('proposals')}
            />
          </div>
        </TabsContent>

        <TabsContent value="catalog">
          {loadingCatalog ? (
            <p className="py-4 text-sm text-muted-foreground">Đang tải danh mục Agent AI…</p>
          ) : agents.length === 0 ? (
            <EmptyState title="Chưa có Agent nào trong danh mục">
              Kiểm tra kết nối API /v1/ai-center/agents hoặc phiên đăng nhập hiện tại.
            </EmptyState>
          ) : (
            <div className="grid gap-3 md:grid-cols-2" data-testid="ai-center-agent-catalog">
              {agents.map((agent) => {
                const runnable = Boolean(RUNNABLE_ENDPOINTS[agent.agentId]);
                const roleAllowed = agent.allowedRoles.includes(userRole);
                return (
                  <Card key={agent.agentId} data-testid={`ai-center-agent-card-${agent.agentId}`}>
                    <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 pb-2">
                      <div className="space-y-1">
                        <CardTitle className="text-sm">{agent.displayName}</CardTitle>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="font-mono text-[10px]">{agent.agentId}</Badge>
                          <Badge variant="secondary" className="font-mono text-[10px]">v{agent.version}</Badge>
                          <Badge variant="outline" className="font-mono text-[10px]">{agent.effectClass}</Badge>
                        </div>
                      </div>
                      {runnable ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={!roleAllowed || runningAgent !== null}
                          onClick={() => void runAgent(agent)}
                          data-testid={`ai-center-run-agent-${agent.agentId}`}
                        >
                          <Play className="mr-1 size-3.5" aria-hidden="true" />
                          {runningAgent === agent.agentId ? 'Đang chạy…' : 'Chạy ngay'}
                        </Button>
                      ) : (
                        <Link to="/customers" className="text-xs font-medium text-primary hover:underline">
                          Mở hồ sơ khách hàng →
                        </Link>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-1.5 pt-0 text-xs text-muted-foreground">
                      <p className="text-foreground">{agent.description}</p>
                      <p>Vai trò: <span className="font-medium text-foreground">{agent.allowedRoles.map(roleLabel).join(', ')}</span></p>
                      <p>Chế độ: <span className="font-mono text-foreground">{agent.generationMode}</span></p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="proposals">
          <AiCenterProposalInbox refreshSignal={refreshSignal} onProposalChanged={() => setRefreshSignal((v) => v + 1)} />
        </TabsContent>

        <TabsContent value="runs" className="space-y-4">
          <WorkforceQueueAndControlsPanel runs={runs} canManage={NorthStartPermissionProvider.canManage(session)} onChanged={() => setRefreshSignal((v) => v + 1)} />
          <Card data-testid="ai-center-runs-card">
            <CardHeader>
              <CardTitle className="text-base">Lịch sử chạy bền vững</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {!canViewRuns ? (
                <EmptyState title="Vai trò Viewer không có quyền xem lịch sử chạy">
                  Nhật ký phiên chạy bền vững dành cho vai trò Sales, Manager và Admin.
                </EmptyState>
              ) : loadingRuns ? (
                <p className="py-3 text-muted-foreground">Đang tải lịch sử chạy…</p>
              ) : runs.length === 0 ? (
                <EmptyState title="Chưa có phiên chạy bền vững nào">
                  Khởi chạy một Agent từ Danh mục Agent để xem nhật ký từng bước.
                </EmptyState>
              ) : (
                <ul className="space-y-2" data-testid="ai-center-runs-list">
                  {runs.map((run) => {
                    const expanded = expandedRunId === run.id;
                    const detail = runDetails[run.id];
                    return (
                      <li key={run.id} className="rounded-lg border bg-background p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-foreground">{run.agentId}</span>
                              <Badge variant={run.status === 'completed' ? 'secondary' : 'outline'} className="text-[10px]">
                                {RUN_STATUS_LABELS[run.status]}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">{run.stepCount} bước</Badge>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {formatDateTimeVi(run.createdAt)} · {roleLabel(run.actorRole)} · Công cụ:{' '}
                              <span className="font-mono">{run.toolsInvoked.length > 0 ? run.toolsInvoked.join(', ') : 'không có'}</span>
                            </p>
                          </div>
                          <Button type="button" size="sm" variant="outline" onClick={() => void toggleRunTrace(run.id)}>
                            {expanded ? <ChevronDown className="mr-1 size-3.5" /> : <ChevronRight className="mr-1 size-3.5" />}
                            Chi tiết bước
                          </Button>
                        </div>
                        {expanded && (
                          <div className="rounded-md border bg-muted/20 p-2.5 space-y-1.5" data-testid={`ai-center-run-trace-${run.id}`}>
                            {loadingRunId === run.id && <p className="text-muted-foreground">Đang tải step trace…</p>}
                            {detail && detail.steps.length === 0 && <p className="text-muted-foreground">Không có bước trung gian bổ sung.</p>}
                            {detail && detail.steps.length > 0 && (
                              <ol className="space-y-1">
                                {detail.steps.map((step) => (
                                  <li key={step.id} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background px-2 py-1.5">
                                    <span>
                                      <span className="font-mono font-semibold">#{step.stepIndex}</span> · <span className="font-mono">{step.stepKind}</span>
                                      {step.toolId ? ` (${step.toolId})` : ''}
                                    </span>
                                    <span className="text-[11px] text-muted-foreground">{step.status} · {step.durationMs}ms</span>
                                  </li>
                                ))}
                              </ol>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="governance">
          <div className="space-y-4">
            <AiGatewayAndOpsPanel revision={refreshSignal} />
            <div className="grid gap-3 md:grid-cols-2" data-testid="ai-center-governance-panel">
              <Card>
                <CardHeader><CardTitle className="flex items-center gap-2 text-sm"><ShieldCheck className="size-4 text-teal-700" aria-hidden="true" /> Tư thế thực thi Model & Bảo mật (MODEL_PROVIDER_MODE)</CardTitle></CardHeader>
                <CardContent className="space-y-2 text-xs text-muted-foreground">
                  <p>Chế độ: <Badge variant="outline" className="font-mono text-[10px]">{generationMode}</Badge> · Runtime: <span className="font-mono text-foreground">{session.runtime?.providerExecutionMode ?? generationMode}</span></p>
                  <p>Phân loại dữ liệu: <span className="font-mono text-foreground">{session.runtime?.dataClassification ?? 'UNKNOWN'}</span></p>
                  <p className="rounded-md border border-amber-200 bg-amber-50/70 p-2 text-amber-950">Nguyên tắc I-03: Agent chỉ sinh đề xuất/bản nháp; khóa API nhà cung cấp model không bao giờ lưu trên trình duyệt.</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="text-sm">Đánh giá chất lượng & Nguồn tri thức (EVAL-01 · EVAL-02)</CardTitle></CardHeader>
                <CardContent className="space-y-2 text-xs text-muted-foreground">
                  <p><span className="font-semibold text-foreground">EVAL-01 (140 cases) &amp; EVAL-02 (Locked QA Corpus):</span> Kiểm thử trích xuất nhu cầu, an toàn I-03 và dẫn nguồn Kho tri thức.</p>
                  <div className="flex flex-wrap items-center gap-1.5" data-testid="ai-center-eval-status-badges">
                    <Badge variant="secondary" className="text-[10px]">Kiểm định offline: EVAL-01 / EVAL-02</Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {generationMode === 'MODEL_ASSISTED' ? 'Live Model đang chạy' : 'Chế độ an toàn · Chờ phê duyệt O-AI'}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-3 pt-1">
                    <Link to="/knowledge" className="font-medium text-primary hover:underline">Mở Kho tri thức →</Link>
                    <Link to="/operations" className="font-medium text-primary hover:underline">Mở Tự động hóa & SLA →</Link>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
