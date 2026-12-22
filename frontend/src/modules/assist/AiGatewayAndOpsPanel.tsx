import { useEffect, useState } from 'react';
import { Activity, Cpu, Power, ShieldCheck, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NorthStartPermissionProvider, northStart, useSession } from '@/providers/north-start';
import { ModelManagementCenterPanel } from './ModelManagementCenterPanel';
import { AiToolFabricAndMemoryPanel } from './AiToolFabricAndMemoryPanel';

interface GatewayProviderProfile {
  readonly providerFamily: string;
  readonly displayName: string;
  readonly defaultModel: string;
  readonly dataBoundary: string;
  readonly configured: boolean;
  readonly active: boolean;
  readonly circuitState: string;
}

interface GatewayPolicyView {
  readonly emergencyAiDisabled: boolean;
  readonly generationMode: string;
  readonly activeProviderFamily: string;
  readonly activeModelId: string;
  readonly dailyBudgetUsd: number;
  readonly perRequestBudgetUsd: number;
  readonly dataHandlingPolicy: string;
  readonly providers: readonly GatewayProviderProfile[];
}

interface LlmBudgetBreakdownItem {
  readonly key: string;
  readonly settledCallsCount: number;
  readonly settledMicroUsd: number;
  readonly settledPromptTokens: number;
  readonly settledCompletionTokens: number;
}

interface LlmBudgetSummaryView {
  readonly usageDate: string;
  readonly settledMicroUsd: number;
  readonly activeReservedMicroUsd: number;
  readonly ambiguousMicroUsd: number;
  readonly activeInFlightCount: number;
  readonly settledCallsCount?: number;
  readonly settledPromptTokens?: number;
  readonly settledCompletionTokens?: number;
  readonly byUser?: readonly LlmBudgetBreakdownItem[];
  readonly byPurpose?: readonly LlmBudgetBreakdownItem[];
}

interface AgentOpsView {
  readonly totalRuns: number;
  readonly completedRuns: number;
  readonly failedRuns: number;
  readonly proposalsByStatus: Readonly<Record<string, number>>;
  readonly approvalRate: number | null;
  readonly executionRate: number | null;
  readonly killSwitchActive: boolean;
  readonly llmBudgetSummary?: LlmBudgetSummaryView | null;
}

interface CommercialSkillItem {
  readonly skillId: string;
  readonly version: string;
  readonly displayName: string;
  readonly category: string;
  readonly effectClass: string;
  readonly requiresEvidenceGate: boolean;
  readonly reusableAcross: readonly string[];
}

export function AiGatewayAndOpsPanel({ revision }: { readonly revision: number }) {
  const { session } = useSession();
  const isAdmin = NorthStartPermissionProvider.canAdmin(session);
  const [gateway, setGateway] = useState<GatewayPolicyView | null>(null);
  const [ops, setOps] = useState<AgentOpsView | null>(null);
  const [skills, setSkills] = useState<readonly CommercialSkillItem[]>([]);
  const [toggling, setToggling] = useState(false);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    Promise.allSettled([
      northStart.request<GatewayPolicyView>('/v1/ai-center/gateway', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<AgentOpsView>('/v1/ai-center/agentops', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<{ items?: readonly CommercialSkillItem[] }>('/v1/ai-center/skills', { signal: controller.signal, redirectOnForbidden: false }),
    ]).then(([g, o, s]) => {
      if (!alive) return;
      if (g.status === 'fulfilled') setGateway(g.value);
      if (o.status === 'fulfilled') setOps(o.value);
      if (s.status === 'fulfilled') setSkills(s.value.items ?? []);
    });
    return () => { alive = false; controller.abort(); };
  }, [revision]);

  async function toggleEmergencyAiPause() {
    if (!gateway || !isAdmin || toggling) return;
    setToggling(true);
    try {
      const updated = await northStart.request<GatewayPolicyView>('/v1/ai-center/gateway/policy', {
        method: 'POST',
        body: JSON.stringify({ emergencyAiDisabled: !gateway.emergencyAiDisabled }),
        redirectOnForbidden: false,
      });
      setGateway(updated);
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="ai-gateway-and-ops-panel">
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Cpu className="size-4 text-primary" aria-hidden="true" />
              AI Model Gateway & Quản trị Chi phí
            </CardTitle>
            {isAdmin && gateway && (
              <Button
                type="button"
                size="sm"
                variant={gateway.emergencyAiDisabled ? 'default' : 'outline'}
                disabled={toggling}
                onClick={() => void toggleEmergencyAiPause()}
                data-testid="ai-gateway-emergency-toggle"
              >
                <Power className="mr-1.5 size-3.5" aria-hidden="true" />
                {gateway.emergencyAiDisabled ? 'Mở lại AI Gateway' : 'Tạm dừng AI khẩn cấp'}
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {gateway ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="outline" className="font-mono text-[10px]">Model: {gateway.activeModelId}</Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">Ngân sách: ${gateway.perRequestBudgetUsd}/req · ${gateway.dailyBudgetUsd}/ngày</Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">Dữ liệu: {gateway.dataHandlingPolicy}</Badge>
                </div>
                <ul className="space-y-1.5">
                  {gateway.providers.map((p) => (
                    <li key={p.providerFamily} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5">
                      <span className="font-medium text-foreground">{p.displayName}</span>
                      <span className="flex items-center gap-1.5">
                        <Badge variant={p.active ? 'default' : 'outline'} className="text-[10px]">
                          {p.active ? 'Đang hoạt động' : p.configured ? 'Đã cấu hình' : 'Sẵn sàng tích hợp'}
                        </Badge>
                        <Badge variant="outline" className="font-mono text-[10px]">CB: {p.circuitState}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-muted-foreground">Đang tải cấu hình AI Model Gateway…</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Activity className="size-4 text-teal-700" aria-hidden="true" />
              Giám sát AgentOps & An toàn Thực thi
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {ops ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border bg-muted/20 p-2.5">
                    <p className="text-[11px] text-muted-foreground">Tổng phiên chạy Agent</p>
                    <p className="text-base font-semibold text-foreground">{ops.totalRuns} ({ops.completedRuns} thành công · {ops.failedRuns} lỗi)</p>
                  </div>
                  <div className="rounded-lg border bg-muted/20 p-2.5">
                    <p className="text-[11px] text-muted-foreground">Tỷ lệ duyệt / Thực thi đề xuất</p>
                    <p className="text-base font-semibold text-foreground">
                      {ops.approvalRate === null ? 'Chưa có dữ liệu' : `${Math.round(ops.approvalRate * 100)}%`}
                      {' / '}
                      {ops.executionRate === null ? '—' : `${Math.round(ops.executionRate * 100)}%`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={ops.killSwitchActive ? 'destructive' : 'secondary'} className="text-[10px]">
                    <ShieldCheck className="mr-1 size-3" aria-hidden="true" />
                    {ops.killSwitchActive ? 'Kill-Switch ĐANG BẬT (Đã dừng AI/Proposal)' : 'Kill-Switch hợp nhất: Sẵn sàng'}
                  </Badge>
                  <Badge variant="outline" className="text-[10px]">Chờ duyệt: {ops.proposalsByStatus.pending_review ?? 0}</Badge>
                  <Badge variant="outline" className="text-[10px]">Đã duyệt: {ops.proposalsByStatus.approved ?? 0}</Badge>
                  <Badge variant="outline" className="text-[10px]">Đã thực thi: {ops.proposalsByStatus.executed ?? 0}</Badge>
                </div>
                {ops.llmBudgetSummary && (
                  <div className="rounded-lg border bg-muted/15 p-2.5 flex flex-wrap items-center justify-between gap-2" data-testid="ai-llmops-budget-ledger">
                    <div>
                      <p className="text-[11px] text-muted-foreground">LLMOps Sổ cái hôm nay ({ops.llmBudgetSummary.usageDate})</p>
                      <p className="font-mono text-xs font-semibold text-foreground">
                        ${(ops.llmBudgetSummary.settledMicroUsd / 1_000_000).toFixed(4)} đã quyết toán · {ops.llmBudgetSummary.settledCallsCount ?? 0} lượt gọi
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        Tokens: {((ops.llmBudgetSummary.settledPromptTokens ?? 0) + (ops.llmBudgetSummary.settledCompletionTokens ?? 0)).toLocaleString('en-US')}
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        Đang chạy: {ops.llmBudgetSummary.activeInFlightCount}
                      </Badge>
                    </div>
                    {((ops.llmBudgetSummary.byPurpose?.length ?? 0) > 0 || (ops.llmBudgetSummary.byUser?.length ?? 0) > 0) && (
                      <div className="w-full space-y-1 border-t border-border/60 pt-2 text-[11px]">
                        {(ops.llmBudgetSummary.byPurpose?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-muted-foreground">Theo tác vụ:</span>
                            {ops.llmBudgetSummary.byPurpose!.slice(0, 5).map((r) => (
                              <Badge key={r.key} variant="secondary" className="font-mono text-[10px]">
                                {r.key}: {r.settledCallsCount} lượt · ${(r.settledMicroUsd / 1_000_000).toFixed(4)}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {(ops.llmBudgetSummary.byUser?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-muted-foreground">Theo người dùng:</span>
                            {ops.llmBudgetSummary.byUser!.slice(0, 5).map((r) => (
                              <Badge key={r.key} variant="outline" className="font-mono text-[10px]">
                                {r.key.slice(0, 8)}: {r.settledCallsCount} lượt · {(r.settledPromptTokens + r.settledCompletionTokens).toLocaleString('en-US')} tok
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted-foreground">Đang tải số liệu AgentOps…</p>
            )}
          </CardContent>
        </Card>
      </div>

      {skills.length > 0 && (
        <Card data-testid="ai-skill-registry-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Wrench className="size-4 text-primary" aria-hidden="true" />
              Danh mục Kỹ năng Thương mại Tái sử dụng ({skills.length} kỹ năng)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {skills.map((skill) => (
              <div key={skill.skillId} className="rounded-lg border bg-muted/15 p-2.5 space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-foreground">{skill.displayName}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">{skill.effectClass}</Badge>
                </div>
                <p className="font-mono text-[10px] text-muted-foreground">{skill.skillId}@{skill.version} · {skill.reusableAcross.join(' · ')}</p>
                {skill.requiresEvidenceGate && (
                  <Badge variant="secondary" className="text-[10px]">Bắt buộc Evidence Gate</Badge>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <AiToolFabricAndMemoryPanel revision={revision} />

      {isAdmin && (
        <ModelManagementCenterPanel
          revision={revision}
          dailyBudgetUsd={gateway?.dailyBudgetUsd}
          perRequestBudgetUsd={gateway?.perRequestBudgetUsd}
        />
      )}
    </div>
  );
}
