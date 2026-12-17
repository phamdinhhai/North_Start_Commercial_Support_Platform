import { useEffect, useState } from 'react';
import { Activity, Cpu, Power, ShieldCheck, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NorthStartPermissionProvider, northStart, useSession } from '@/providers/north-start';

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

interface ManagedConnection {
  readonly connectionId: string;
  readonly provider: string;
  readonly displayName: string;
  readonly baseUrl: string | null;
  readonly status: string;
  readonly models: readonly { readonly modelId: string; readonly displayName: string; readonly qualification: string }[];
}

interface ModelManagementView {
  readonly connections: readonly ManagedConnection[];
  readonly assignments: Readonly<Record<string, string>>;
  readonly catalog: readonly { readonly provider: string; readonly displayName: string; readonly adapter: string }[];
}

interface AgentOpsView {
  readonly totalRuns: number;
  readonly completedRuns: number;
  readonly failedRuns: number;
  readonly proposalsByStatus: Readonly<Record<string, number>>;
  readonly approvalRate: number | null;
  readonly executionRate: number | null;
  readonly killSwitchActive: boolean;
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
  const [modelManagement, setModelManagement] = useState<ModelManagementView | null>(null);
  const [modelNotice, setModelNotice] = useState('');
  const [modelBusy, setModelBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    Promise.allSettled([
      northStart.request<GatewayPolicyView>('/v1/ai-center/gateway', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<AgentOpsView>('/v1/ai-center/agentops', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<{ items?: readonly CommercialSkillItem[] }>('/v1/ai-center/skills', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<ModelManagementView>('/v1/ai-center/models', { signal: controller.signal, redirectOnForbidden: false }),
    ]).then(([g, o, s, m]) => {
      if (!alive) return;
      if (g.status === 'fulfilled') setGateway(g.value);
      if (o.status === 'fulfilled') setOps(o.value);
      if (s.status === 'fulfilled') setSkills(s.value.items ?? []);
      if (m.status === 'fulfilled') setModelManagement(m.value);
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

  async function runModelManagementJourney() {
    if (!isAdmin || modelBusy) return;
    setModelBusy(true);
    setModelNotice('');
    try {
      const connection = await northStart.request<ManagedConnection>('/v1/ai-center/models/connections', {
        method: 'POST',
        body: JSON.stringify({ provider: 'openai_compatible', displayName: 'AI Lab loopback', baseUrl: 'http://127.0.0.1:41999' }),
        redirectOnForbidden: false,
      });
      await northStart.request<ManagedConnection>(`/v1/ai-center/models/connections/${connection.connectionId}/models`, {
        method: 'POST', body: JSON.stringify({ modelId: 'synthetic-model-v1', displayName: 'Synthetic model v1' }), redirectOnForbidden: false,
      });
      await northStart.request<ManagedConnection>(`/v1/ai-center/models/connections/${connection.connectionId}/test`, { method: 'POST', redirectOnForbidden: false });
      const assigned = await northStart.request<ModelManagementView>('/v1/ai-center/models/assign', {
        method: 'POST', body: JSON.stringify({ task: 'copilot_drafting', connectionId: connection.connectionId, modelId: 'synthetic-model-v1' }), redirectOnForbidden: false,
      });
      setModelManagement(assigned);
      setModelNotice('Đã kiểm tra offline, đăng ký và gán model tổng hợp cho Copilot.');
    } catch (cause: any) {
      setModelNotice(cause?.message || 'Không thể hoàn tất cấu hình model offline.');
    } finally {
      setModelBusy(false);
    }
  }

  async function disableManagedConnection(connectionId: string) {
    if (!isAdmin || modelBusy) return;
    setModelBusy(true);
    try {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/disable`, { method: 'POST', redirectOnForbidden: false });
      const updated = await northStart.request<ModelManagementView>('/v1/ai-center/models', { redirectOnForbidden: false });
      setModelManagement(updated);
      setModelNotice('Kết nối đã tắt. Các route gán vào kết nối này bị xóa và sẽ fail-closed.');
    } finally {
      setModelBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="ai-gateway-and-ops-panel">
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Cpu className="size-4 text-primary" aria-hidden="true" />
              AI Model Gateway & Quản trị Chi phí (§17–§18)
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
              Giám sát AgentOps & An toàn Thực thi (§44)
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
              Danh mục Kỹ năng Thương mại Tái sử dụng ({skills.length} skills · §25)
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

      {isAdmin && modelManagement && (
        <Card data-testid="ai-model-management-center">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="flex items-center gap-2 text-sm"><Cpu className="size-4 text-primary" aria-hidden="true" />Model Management Center</CardTitle>
            <Button type="button" size="sm" variant="outline" disabled={modelBusy} onClick={() => void runModelManagementJourney()}>
              {modelBusy ? 'Đang kiểm tra…' : 'Thêm kết nối tổng hợp'}
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <p className="text-muted-foreground">Kết nối thử nghiệm chỉ dùng loopback, không lưu credential và không kích hoạt provider thật.</p>
            {modelNotice && <p className="rounded-md border border-teal-200 bg-teal-50 px-2.5 py-2 text-teal-900" role="status">{modelNotice}</p>}
            {modelManagement.connections.length === 0 ? <p className="text-muted-foreground">Chưa có kết nối model trong workspace.</p> : modelManagement.connections.map((connection) => (
              <div key={connection.connectionId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-2">
                <span><strong>{connection.displayName}</strong> · {connection.provider} · {connection.status} · {connection.models.map((model) => model.modelId).join(', ') || 'chưa có model'}</span>
                {connection.status !== 'disabled' && <Button type="button" size="sm" variant="ghost" disabled={modelBusy} onClick={() => void disableManagedConnection(connection.connectionId)}>Tắt</Button>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
