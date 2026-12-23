import { useEffect, useState } from 'react';
import { Cpu, Play, Plus, RefreshCw } from 'lucide-react';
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
  { key: 'copilot_drafting', label: 'Trợ lý soạn thảo & trả lời hội thoại', group: 'text' },
  { key: 'complex_reasoning', label: 'Suy luận đa phân hệ & hỏi đáp AI Center', group: 'text' },
  { key: 'executive_summary', label: 'Tổng hợp báo cáo điều hành', group: 'text' },
  { key: 'marketing_intelligence', label: 'Phân tích hiệu suất Marketing & Quảng cáo', group: 'text' },
  { key: 'knowledge_synthesis', label: 'Tra cứu & tổng hợp Kho tri thức', group: 'text' },
  { key: 'multimodal_vision', label: 'Phân tích hình ảnh / Media (Vision)', group: 'vision' },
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
  const [provider, setProvider] = useState('openrouter');
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://openrouter.ai');
  const [credInputs, setCredInputs] = useState<Record<string, string>>({});
  const [modelForms, setModelForms] = useState<Record<string, { modelId: string; displayName: string }>>({});
  const [capSelection, setCapSelection] = useState<Record<string, ModelQualificationCapability>>({});
  const [bulkModelTarget, setBulkModelTarget] = useState('');
  const [playgroundPrompt, setPlaygroundPrompt] = useState('Tóm tắt tình hình hội thoại và hiệu quả quảng cáo gần đây');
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
        setLoadError(err instanceof Error ? err.message : 'Không thể tải cấu hình model AI.');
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
      return `Đã tạo kết nối "${created.displayName}".`;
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
      return 'Đã lưu và mã hóa khóa API.';
    });
  }

  async function handleRevokeCredential(connectionId: string) {
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/credential`, {
        method: 'DELETE', redirectOnForbidden: false,
      });
      return 'Đã thu hồi khóa API.';
    });
  }

  async function handleTestConnection(connectionId: string) {
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/test`, { method: 'POST', redirectOnForbidden: false });
      return 'Kết nối thành công.';
    });
  }

  async function handleDisableConnection(connectionId: string) {
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/disable`, { method: 'POST', redirectOnForbidden: false });
      return 'Đã tắt kết nối. Các tác vụ AI sử dụng kết nối này đã tạm dừng.';
    });
  }

  async function handleRegisterModel(connectionId: string, override?: { readonly modelId: string; readonly displayName: string }) {
    const form = override ?? (modelForms[connectionId] ?? { modelId: '', displayName: '' });
    if (!form.modelId.trim() || !form.displayName.trim()) return;
    await runAction(async () => {
      await northStart.request(`/v1/ai-center/models/connections/${connectionId}/models`, {
        method: 'POST', body: JSON.stringify({ modelId: form.modelId.trim(), displayName: form.displayName.trim() }), redirectOnForbidden: false,
      });
      if (!override) setModelForms((prev) => ({ ...prev, [connectionId]: { modelId: '', displayName: '' } }));
      return `Đã thêm model ${form.modelId.trim()}. Nhấn "Kiểm định" để kích hoạt sử dụng.`;
    });
  }

  async function handleQualifyModel(connectionId: string, modelId: string) {
    const capability = capSelection[`${connectionId}:${modelId}`] ?? 'structured_output';
    await runAction(async () => {
      const res = await northStart.request<{ latencyMs?: number }>(
        `/v1/ai-center/models/connections/${connectionId}/models/${encodeURIComponent(modelId)}/qualify`,
        { method: 'POST', body: JSON.stringify({ capability }), redirectOnForbidden: false },
      );
      return `Model ${modelId} đã sẵn sàng (${res.latencyMs ?? 0}ms).`;
    });
  }

  async function handleSwitchTaskModel(taskKey: string, target: string) {
    const idx = target.indexOf(':');
    if (idx <= 0) return;
    const connectionId = target.slice(0, idx);
    const modelId = target.slice(idx + 1);
    const taskLabel = COMMERCIAL_TASKS.find((t) => t.key === taskKey)?.label ?? taskKey;
    await runAction(async () => {
      await northStart.request('/v1/ai-center/models/assign', {
        method: 'POST', body: JSON.stringify({ task: taskKey, connectionId, modelId }), redirectOnForbidden: false,
      });
      return `Đã chuyển "${taskLabel}" sang ${modelId}.`;
    });
  }

  async function handleApplyAllTextTasks() {
    const idx = bulkModelTarget.indexOf(':');
    if (idx <= 0) return;
    const connectionId = bulkModelTarget.slice(0, idx);
    const modelId = bulkModelTarget.slice(idx + 1);
    await runAction(async () => {
      for (const t of COMMERCIAL_TASKS.filter((item) => item.group === 'text')) {
        await northStart.request('/v1/ai-center/models/assign', {
          method: 'POST', body: JSON.stringify({ task: t.key, connectionId, modelId }), redirectOnForbidden: false,
        });
      }
      return `Đã áp dụng ${modelId} cho toàn bộ các tác vụ văn bản & suy luận.`;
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
      setPlaygroundResult({ status: 'ERROR', answer: err instanceof Error ? err.message : 'Không thể chạy thử lúc này.' });
    } finally {
      setPlaygroundBusy(false);
    }
  }

  if (!view) {
    return (
      <Card data-testid="ai-model-management-center">
        <CardContent className="py-5 text-xs text-muted-foreground">
          {loadingView ? 'Đang tải cấu hình Model AI…' : (loadError || 'Không thể tải danh sách kết nối Model.')}
        </CardContent>
      </Card>
    );
  }

  const qualifiedOptions = view.connections
    .filter((c) => c.status !== 'disabled')
    .flatMap((c) => c.models.filter((m) => m.qualification !== 'registry_only').map((m) => ({
      value: `${c.connectionId}:${m.modelId}`,
      label: `${c.displayName} · ${m.displayName || m.modelId} (${m.modelId})`,
    })));

  return (
    <Card data-testid="ai-model-management-center">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Cpu className="size-4 text-primary" aria-hidden="true" />
            Quản lý &amp; Chọn Model AI
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="font-mono text-[10px]">Hạn mức: ${perRequestBudgetUsd ?? 0}/lượt · ${dailyBudgetUsd ?? 0}/ngày</Badge>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void refreshModels()}>
              <RefreshCw className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        {notice && (
          <p role="status" data-testid="model-mgmt-notice" className={`rounded-md border px-3 py-2 ${notice.tone === 'ok' ? 'border-teal-200 bg-teal-50 text-teal-900' : 'border-destructive/30 bg-destructive/10 text-destructive'}`}>
            {notice.text}
          </p>
        )}

        {/* Active Task-to-Model Switcher Table */}
        <div className="rounded-lg border bg-muted/15 p-3 space-y-2.5" data-testid="model-mgmt-assign-form">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-foreground">Chọn Model đang sử dụng cho từng tác vụ AI</p>
            {qualifiedOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Chọn model mặc định cho tất cả tác vụ văn bản"
                  value={bulkModelTarget}
                  onChange={(e) => setBulkModelTarget(e.target.value)}
                  className="h-7 rounded-md border bg-background px-2 text-[11px]"
                  data-testid="model-mgmt-bulk-select"
                >
                  <option value="">— Đặt nhanh cho mọi tác vụ văn bản —</option>
                  {qualifiedOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <Button type="button" size="sm" variant="secondary" className="h-7 text-[11px]" disabled={busy || !bulkModelTarget} onClick={() => void handleApplyAllTextTasks()}>
                  Áp dụng tất cả
                </Button>
              </div>
            )}
          </div>
          <div className="divide-y divide-border/70 rounded-md border bg-background">
            {COMMERCIAL_TASKS.map((task) => {
              const currentTarget = view.assignments[task.key] ?? '';
              return (
                <div key={task.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{task.label}</p>
                  </div>
                  <select
                    aria-label={`Model cho ${task.label}`}
                    value={currentTarget}
                    disabled={busy || qualifiedOptions.length === 0}
                    onChange={(e) => { if (e.target.value) void handleSwitchTaskModel(task.key, e.target.value); }}
                    className="h-8 min-w-[260px] max-w-full rounded-md border bg-background px-2 text-xs"
                    data-testid={`model-mgmt-task-select-${task.key}`}
                  >
                    <option value="">— Chưa gán model —</option>
                    {qualifiedOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </div>

        {/* Provider Connections & Live Model Discovery */}
        <div className="space-y-2.5" data-testid="model-mgmt-connections-list">
          {view.connections.length === 0 ? (
            <p className="text-muted-foreground">Chưa có kết nối nhà cung cấp AI nào.</p>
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
              onRegisterModel={(override) => void handleRegisterModel(conn.connectionId, override)}
              onCapChange={(k, cap) => setCapSelection((prev) => ({ ...prev, [k]: cap }))}
              onQualifyModel={(modelId) => void handleQualifyModel(conn.connectionId, modelId)}
            />
          ))}
        </div>

        {/* Add New Provider Connection */}
        <form onSubmit={(e) => void handleCreateConnection(e)} className="rounded-lg border bg-muted/15 p-3 space-y-2.5" data-testid="model-mgmt-create-connection-form">
          <p className="font-semibold text-foreground flex items-center gap-1.5"><Plus className="size-3.5" aria-hidden="true" /> Thêm nhà cung cấp AI mới</p>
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
                {view.catalog.map((c) => <option key={c.provider} value={c.provider}>{c.displayName}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="mm-display-name" className="text-[11px]">Tên hiển thị</Label>
              <Input id="mm-display-name" data-testid="model-mgmt-display-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="VD: OpenRouter / OpenAI / Gemini" className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mm-base-url" className="text-[11px]">Endpoint URL</Label>
              <Input id="mm-base-url" data-testid="model-mgmt-base-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} disabled={provider === 'deterministic'} placeholder="https://openrouter.ai" className="h-8 text-xs font-mono" />
            </div>
          </div>
          <Button type="submit" size="sm" disabled={busy || !displayName.trim()} data-testid="model-mgmt-create-submit"><Plus className="mr-1 size-3.5" aria-hidden="true" /> Tạo kết nối</Button>
        </form>

        {/* Safe Playground */}
        <form onSubmit={(e) => void handleRunPlayground(e)} className="rounded-lg border bg-muted/15 p-3 space-y-2" data-testid="model-mgmt-playground">
          <p className="font-semibold text-foreground">Kiểm thử nhanh với Model đang chọn</p>
          <Textarea rows={2} value={playgroundPrompt} onChange={(e) => setPlaygroundPrompt(e.target.value)} className="text-xs" data-testid="model-mgmt-playground-input" />
          <Button type="submit" size="sm" variant="outline" disabled={playgroundBusy || !playgroundPrompt.trim()} data-testid="model-mgmt-playground-run">
            <Play className="mr-1 size-3.5" aria-hidden="true" />{playgroundBusy ? 'Đang chạy thử…' : 'Chạy kiểm thử'}
          </Button>
          {playgroundResult && (
            <div className="rounded-md border bg-background p-2.5 space-y-1" data-testid="model-mgmt-playground-output">
              <p className="text-foreground whitespace-pre-wrap">{playgroundResult.answer ?? '—'}</p>
              {Array.isArray(playgroundResult.citations) && playgroundResult.citations.length > 0 && (
                <p className="font-mono text-[10px] text-muted-foreground">Nguồn: {playgroundResult.citations.map((c) => c.sourceId).join(', ')}</p>
              )}
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
