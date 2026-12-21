import { useEffect, useState } from 'react';
import { Cpu, Play, Plus, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { northStart } from '@/providers/north-start';
import { ModelConnectionCard } from './ModelConnectionCard';

export type ModelQualificationCapability = 'structured_output' | 'tool_calling' | 'text_generation';

export interface ManagedModelItem {
  readonly modelId: string;
  readonly displayName: string;
  readonly capabilities: readonly string[];
  readonly qualifiedCapabilities?: readonly ModelQualificationCapability[];
  readonly qualification: string;
}

export interface ManagedConnectionItem {
  readonly connectionId: string;
  readonly provider: string;
  readonly displayName: string;
  readonly baseUrl: string | null;
  readonly status: string;
  readonly lastCheckedAt?: string | null;
  readonly credentialConfigured?: boolean;
  readonly models: readonly ManagedModelItem[];
}

export interface ModelManagementView {
  readonly connections: readonly ManagedConnectionItem[];
  readonly assignments: Readonly<Record<string, string>>;
  readonly catalog: readonly { readonly provider: string; readonly displayName: string; readonly adapter: string }[];
}

interface CoreBrainPlaygroundResult {
  readonly runId?: string;
  readonly status?: string;
  readonly answer?: string;
  readonly citations?: readonly { readonly sourceId?: string; readonly quote?: string }[];
}

const COMMERCIAL_TASKS = [
  { key: 'copilot_drafting', label: 'Trợ lý soạn thảo & hỗ trợ kinh doanh' },
  { key: 'complex_reasoning', label: 'Suy luận đa phân hệ & truy vấn dữ liệu' },
  { key: 'marketing_intelligence', label: 'Phân tích hiệu suất Marketing & Quảng cáo' },
  { key: 'knowledge_synthesis', label: 'Tra cứu & tổng hợp Kho tri thức' },
] as const;

export function ModelManagementCenterPanel({
  revision,
  dailyBudgetUsd,
  perRequestBudgetUsd,
}: {
  readonly revision: number;
  readonly dailyBudgetUsd?: number;
  readonly perRequestBudgetUsd?: number;
}) {
  const [view, setView] = useState<ModelManagementView | null>(null);
  const [loadingView, setLoadingView] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [provider, setProvider] = useState('openai_compatible');
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [credInputs, setCredInputs] = useState<Record<string, string>>({});
  const [modelForms, setModelForms] = useState<Record<string, { modelId: string; displayName: string }>>({});
  const [capSelection, setCapSelection] = useState<Record<string, ModelQualificationCapability>>({});
  const [assignTask, setAssignTask] = useState<string>(COMMERCIAL_TASKS[0].key);
  const [assignTarget, setAssignTarget] = useState('');
  const [playgroundPrompt, setPlaygroundPrompt] = useState('Tóm tắt quy trình chăm sóc học viên mới theo chính sách đã phê duyệt');
  const [playgroundResult, setPlaygroundResult] = useState<CoreBrainPlaygroundResult | null>(null);
  const [playgroundBusy, setPlaygroundBusy] = useState(false);

  async function refreshModels(signal?: AbortSignal) {
    const data = await northStart.request<ModelManagementView>('/v1/ai-center/models', { signal, redirectOnForbidden: false });
    setView(data);
    return data;
  }

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setLoadingView(true);
    setLoadError('');
    refreshModels(controller.signal)
      .catch((err: unknown) => {
        if (!alive || (err as { name?: string })?.name === 'AbortError') return;
        setView(null);
        setLoadError(err instanceof Error ? err.message : 'Không thể tải cấu hình quản trị model.');
      })
      .finally(() => { if (alive) setLoadingView(false); });
    return () => { alive = false; controller.abort(); };
  }, [revision]);

  async function runAction(fn: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const msg = await fn();
      await refreshModels();
      setNotice({ tone: 'ok', text: msg });
    } catch (err: unknown) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Thao tác thất bại' });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateConnection(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) return;
    await runAction(async () => {
      const body: Record<string, unknown> = { provider, displayName: displayName.trim() };
      if (provider !== 'deterministic' && baseUrl.trim()) body.baseUrl = baseUrl.trim();
      const created = await northStart.request<ManagedConnectionItem>('/v1/ai-center/models/connections', {
        method: 'POST', body: JSON.stringify(body), redirectOnForbidden: false,
      });
      setDisplayName('');
      return `Đã tạo kết nối "${created.displayName}" (${created.provider}).`;
    });
  }

  async function handleSaveCredential(connectionId: string) {
    const rawKey = (credInputs[connectionId] ?? '').trim();
    if (!rawKey) return;
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/credential`, {
        method: 'PUT', body: JSON.stringify({ apiKey: rawKey }), redirectOnForbidden: false,
      });
      setCredInputs((prev) => ({ ...prev, [connectionId]: '' }));
      return 'Đã mã hóa và lưu khóa API trên máy chủ (AES-GCM, không lưu trên trình duyệt).';
    });
  }

  async function handleRevokeCredential(connectionId: string) {
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/credential`, {
        method: 'DELETE', redirectOnForbidden: false,
      });
      return 'Đã thu hồi khóa API của kết nối.';
    });
  }

  async function handleTestConnection(connectionId: string) {
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/test`, { method: 'POST', redirectOnForbidden: false });
      return 'Kiểm tra kết nối transport thành công.';
    });
  }

  async function handleDisableConnection(connectionId: string) {
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/disable`, { method: 'POST', redirectOnForbidden: false });
      return 'Đã tắt kết nối. Các định tuyến tác vụ liên quan đã dừng (fail-closed).';
    });
  }

  async function handleRegisterModel(connectionId: string) {
    const form = modelForms[connectionId] ?? { modelId: '', displayName: '' };
    if (!form.modelId.trim() || !form.displayName.trim()) return;
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/models`, {
        method: 'POST', body: JSON.stringify({ modelId: form.modelId.trim(), displayName: form.displayName.trim() }), redirectOnForbidden: false,
      });
      setModelForms((prev) => ({ ...prev, [connectionId]: { modelId: '', displayName: '' } }));
      return `Đã đăng ký model ${form.modelId.trim()} (trạng thái registry_only cho đến khi kiểm định).`;
    });
  }

  async function handleQualifyModel(connectionId: string, modelId: string) {
    const capability = capSelection[`${connectionId}:${modelId}`] ?? 'structured_output';
    await runAction(async () => {
      const res = await northStart.request<{ verifiedCapability?: string; latencyMs?: number }>(
        `/v1/ai-center/models/connections/${connectionId}/models/${encodeURIComponent(modelId)}/qualify`,
        { method: 'POST', body: JSON.stringify({ capability }), redirectOnForbidden: false },
      );
      return `Kiểm định thành công ${modelId} (${res.verifiedCapability ?? capability}, ${res.latencyMs ?? 0}ms).`;
    });
  }

  async function handleAssignTask(e: React.FormEvent) {
    e.preventDefault();
    const idx = assignTarget.indexOf(':');
    if (idx <= 0) return;
    const connectionId = assignTarget.slice(0, idx);
    const modelId = assignTarget.slice(idx + 1);
    await runAction(async () => {
      await northStart.request('/v1/ai-center/models/assign', {
        method: 'POST', body: JSON.stringify({ task: assignTask, connectionId, modelId }), redirectOnForbidden: false,
      });
      return `Đã gán ${modelId} cho tác vụ ${assignTask}.`;
    });
  }

  async function handleRunPlayground(e: React.FormEvent) {
    e.preventDefault();
    if (!playgroundPrompt.trim() || playgroundBusy) return;
    setPlaygroundBusy(true);
    setPlaygroundResult(null);
    try {
      const res = await northStart.request<CoreBrainPlaygroundResult>('/v1/ai-center/core-brain/ask', {
        method: 'POST', body: JSON.stringify({ question: playgroundPrompt.trim(), maxToolSteps: 2 }), redirectOnForbidden: false,
      });
      setPlaygroundResult(res);
    } catch (err: unknown) {
      setPlaygroundResult({ status: 'ERROR', answer: err instanceof Error ? err.message : 'Playground bị chặn theo chính sách an toàn hiện hành.' });
    } finally {
      setPlaygroundBusy(false);
    }
  }

  if (!view) {
    return (
      <Card data-testid="ai-model-management-center">
        <CardContent className="py-5 text-xs text-muted-foreground">
          {loadingView ? 'Đang tải Trung tâm Quản trị Model…' : (loadError || 'Không thể tải danh sách kết nối Model.')}
        </CardContent>
      </Card>
    );
  }

  const connNameById = new Map(view.connections.map((c) => [c.connectionId, c.displayName]));
  const taskLabelByKey = new Map<string, string>(COMMERCIAL_TASKS.map((t) => [t.key, t.label]));

  const qualifiedOptions = view.connections
    .filter((c) => c.status !== 'disabled')
    .flatMap((c) => c.models.filter((m) => m.qualification !== 'registry_only').map((m) => ({
      value: `${c.connectionId}:${m.modelId}`,
      label: `${c.displayName} / ${m.modelId} (${m.qualification})`,
    })));

  return (
    <Card data-testid="ai-model-management-center">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Cpu className="size-4 text-primary" aria-hidden="true" />
            Trung tâm Quản trị Model & Lưu ký Khóa API (Model Management Center)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="text-[10px]"><ShieldCheck className="mr-1 size-3 text-teal-700" aria-hidden="true" />Chỉ Admin · Draft-Only (I-03)</Badge>
            <Badge variant="outline" className="font-mono text-[10px]">Hạn mức: ${perRequestBudgetUsd ?? 0}/req · ${dailyBudgetUsd ?? 0}/ngày</Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-amber-950 flex items-start gap-2">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>Khóa API được mã hóa AES-GCM phía máy chủ theo từng kết nối, không bao giờ lưu trên trình duyệt hoặc trả về giao diện.</span>
        </div>

        {notice && (
          <p role="status" data-testid="model-mgmt-notice" className={`rounded-md border px-3 py-2 ${notice.tone === 'ok' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-destructive/30 bg-destructive/10 text-destructive'}`}>
            {notice.text}
          </p>
        )}

        <form onSubmit={(e) => void handleCreateConnection(e)} className="rounded-lg border bg-muted/15 p-3 space-y-2.5" data-testid="model-mgmt-create-connection-form">
          <p className="font-semibold text-foreground flex items-center gap-1.5"><Plus className="size-3.5" aria-hidden="true" /> Thêm kết nối nhà cung cấp Model</p>
          <div className="grid gap-2 md:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="mm-provider" className="text-[11px]">Nhà cung cấp</Label>
              <select
                id="mm-provider"
                data-testid="model-mgmt-provider-select"
                value={provider}
                onChange={(e) => {
                  const next = e.target.value;
                  setProvider(next);
                  const defaults: Record<string, string> = {
                    deterministic: '', openai_compatible: 'http://127.0.0.1:41999', local_ollama: 'http://127.0.0.1:11434',
                    openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com',
                    google: 'https://generativelanguage.googleapis.com', openrouter: 'https://openrouter.ai',
                  };
                  setBaseUrl(defaults[next] ?? '');
                }}
                className="h-8 w-full rounded-md border bg-background px-2 text-xs"
              >
                {view.catalog.map((c) => <option key={c.provider} value={c.provider}>{c.displayName} ({c.adapter})</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="mm-display-name" className="text-[11px]">Tên hiển thị kết nối</Label>
              <Input id="mm-display-name" data-testid="model-mgmt-display-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="VD: Local AI Lab / OpenAI Pilot" className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mm-base-url" className="text-[11px]">Endpoint Base URL</Label>
              <Input id="mm-base-url" data-testid="model-mgmt-base-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} disabled={provider === 'deterministic'} placeholder="http://127.0.0.1:41999 hoặc HTTPS chính thức" className="h-8 text-xs font-mono" />
            </div>
          </div>
          <Button type="submit" size="sm" disabled={busy || !displayName.trim()} data-testid="model-mgmt-create-submit"><Plus className="mr-1 size-3.5" aria-hidden="true" /> Tạo kết nối</Button>
        </form>

        <div className="space-y-2.5" data-testid="model-mgmt-connections-list">
          {view.connections.length === 0 ? (
            <p className="text-muted-foreground">Chưa có kết nối model nào trong workspace.</p>
          ) : view.connections.map((conn) => (
            <ModelConnectionCard
              key={conn.connectionId}
              conn={conn}
              busy={busy}
              credValue={credInputs[conn.connectionId] ?? ''}
              modelForm={modelForms[conn.connectionId] ?? { modelId: '', displayName: '' }}
              capSelection={capSelection}
              onCredChange={(val) => setCredInputs((prev) => ({ ...prev, [conn.connectionId]: val }))}
              onSaveCredential={() => void handleSaveCredential(conn.connectionId)}
              onRevokeCredential={() => void handleRevokeCredential(conn.connectionId)}
              onTestConnection={() => void handleTestConnection(conn.connectionId)}
              onDisableConnection={() => void handleDisableConnection(conn.connectionId)}
              onModelFormChange={(next) => setModelForms((prev) => ({ ...prev, [conn.connectionId]: { modelId: next.modelId, displayName: next.displayName } }))}
              onRegisterModel={() => void handleRegisterModel(conn.connectionId)}
              onCapChange={(k, cap) => setCapSelection((prev) => ({ ...prev, [k]: cap }))}
              onQualifyModel={(modelId) => void handleQualifyModel(conn.connectionId, modelId)}
            />
          ))}
        </div>

        <form onSubmit={(e) => void handleAssignTask(e)} className="rounded-lg border bg-muted/15 p-3 space-y-2" data-testid="model-mgmt-assign-form">
          <p className="font-semibold text-foreground">Phân bổ Model đã kiểm định theo tác vụ</p>
          <div className="flex flex-wrap items-center gap-2">
            <select value={assignTask} onChange={(e) => setAssignTask(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-xs" data-testid="model-mgmt-assign-task-select">
              {COMMERCIAL_TASKS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            <select value={assignTarget} onChange={(e) => setAssignTarget(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-xs" data-testid="model-mgmt-assign-model-select">
              <option value="">— Chọn model đã kiểm định —</option>
              {qualifiedOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <Button type="submit" size="sm" disabled={busy || !assignTarget} data-testid="model-mgmt-assign-submit">Gán tác vụ</Button>
          </div>
          {Object.keys(view.assignments).length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {Object.entries(view.assignments).map(([task, target]) => {
                const idx = target.indexOf(':');
                const targetLabel = idx > 0
                  ? `${connNameById.get(target.slice(0, idx)) ?? target.slice(0, idx)} / ${target.slice(idx + 1)}`
                  : target;
                return (
                  <Badge key={task} variant="secondary" title={`${task} → ${target}`} className="text-[10px]">
                    {taskLabelByKey.get(task) ?? task} → {targetLabel}
                  </Badge>
                );
              })}
            </div>
          )}
        </form>

        <form onSubmit={(e) => void handleRunPlayground(e)} className="rounded-lg border bg-muted/15 p-3 space-y-2" data-testid="model-mgmt-playground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-foreground">Playground kiểm thử an toàn (Core Brain · Draft-Only I-03)</p>
            <Badge variant="outline" className="text-[10px]">Không tự động gửi · Tuân thủ ngân sách & RBAC</Badge>
          </div>
          <Textarea rows={2} value={playgroundPrompt} onChange={(e) => setPlaygroundPrompt(e.target.value)} className="text-xs" data-testid="model-mgmt-playground-input" />
          <Button type="submit" size="sm" variant="outline" disabled={playgroundBusy || !playgroundPrompt.trim()} data-testid="model-mgmt-playground-run">
            <Play className="mr-1 size-3.5" aria-hidden="true" />{playgroundBusy ? 'Đang chạy thử…' : 'Chạy kiểm thử có dẫn nguồn'}
          </Button>
          {playgroundResult && (
            <div className="rounded-md border bg-background p-2.5 space-y-1" data-testid="model-mgmt-playground-output">
              <div className="flex items-center gap-1.5">
                <Badge variant="secondary" className="font-mono text-[10px]">{playgroundResult.status ?? 'OK'}</Badge>
                {playgroundResult.runId && <span className="font-mono text-[10px] text-muted-foreground">run: {playgroundResult.runId}</span>}
              </div>
              <p className="text-foreground whitespace-pre-wrap">{playgroundResult.answer ?? '—'}</p>
              {Array.isArray(playgroundResult.citations) && playgroundResult.citations.length > 0 && (
                <p className="font-mono text-[10px] text-muted-foreground">Dẫn nguồn: {playgroundResult.citations.map((c) => c.sourceId).join(', ')}</p>
              )}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
