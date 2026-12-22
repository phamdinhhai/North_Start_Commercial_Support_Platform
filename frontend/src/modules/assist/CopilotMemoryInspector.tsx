import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Brain, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, useSession } from '@/providers/north-start';

type MemoryTier = 'working' | 'conversational' | 'episodic' | 'semantic' | 'procedural' | 'user_org';
type FactKind = 'verified_fact' | 'model_hypothesis' | 'operator_preference';

interface MemoryEntryDto {
  readonly id: string;
  readonly tier: MemoryTier;
  readonly scopeKind: string;
  readonly scopeId: string;
  readonly memoryKey: string;
  readonly factKind: FactKind;
  readonly status: 'active' | 'stale' | 'conflicting' | 'revoked';
  readonly content: string;
  readonly updatedAt: string;
}

const TIER_LABELS: Readonly<Record<MemoryTier, string>> = {
  working: 'Tầng 1 · Working',
  conversational: 'Tầng 2 · Conversational',
  episodic: 'Tầng 3 · Episodic',
  semantic: 'Tầng 4 · Semantic',
  procedural: 'Tầng 5 · Procedural',
  user_org: 'Tầng 6 · User / Org',
};

const FACT_LABELS: Readonly<Record<FactKind, string>> = {
  verified_fact: 'Sự thật đã xác minh',
  model_hypothesis: 'Giả thuyết mô hình',
  operator_preference: 'Tùy chọn vận hành',
};

/**
 * W07-05 4-Tier Durable Memory Inspector (PostgreSQL migration 092).
 * Separates verified facts from model hypotheses, highlights conflicts, and supports instant revocation.
 */
export function CopilotMemoryInspector() {
  const { generation, session } = useSession();
  const [tierFilter, setTierFilter] = useState<MemoryTier | 'all'>('all');
  const [items, setItems] = useState<readonly MemoryEntryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newTier, setNewTier] = useState<MemoryTier>('semantic');
  const [newFactKind, setNewFactKind] = useState<FactKind>('verified_fact');
  const [newKey, setNewKey] = useState('');
  const [newContent, setNewContent] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = tierFilter === 'all' ? '' : `?tier=${encodeURIComponent(tierFilter)}`;
      const res = await northStart.request<{ items?: MemoryEntryDto[] }>(`/v1/ai-center/memory${qs}`, {
        redirectOnForbidden: false,
      });
      setItems(Array.isArray(res.items) ? res.items : []);
    } catch {
      setError('Không thể tải bộ nhớ 6 tầng của Trợ lý AI.');
    } finally {
      setLoading(false);
    }
  }, [tierFilter]);

  useEffect(() => {
    void load();
  }, [generation, load]);

  async function addMemory(event: FormEvent) {
    event.preventDefault();
    if (busy || !newKey.trim() || !newContent.trim()) return;
    setBusy(true);
    setError('');
    try {
      await northStart.request('/v1/ai-center/memory', {
        method: 'POST',
        body: JSON.stringify({
          tier: newTier,
          scopeKind: 'workspace',
          scopeId: session.context?.workspaceId ?? 'workspace',
          memoryKey: newKey.trim(),
          factKind: newFactKind,
          content: newContent.trim(),
        }),
        redirectOnForbidden: false,
      });
      setNewKey('');
      setNewContent('');
      await load();
    } catch {
      setError('Không thể lưu mục bộ nhớ bền vững.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeMemory(id: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await northStart.request(`/v1/ai-center/memory/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        redirectOnForbidden: false,
      });
      await load();
    } catch {
      setError('Không thể thu hồi mục bộ nhớ này.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-border bg-card p-3 space-y-2.5 text-xs" data-testid="copilot-memory-inspector">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <Brain className="size-3.5 text-[#0D9488]" /> Bộ nhớ 6 tầng bền vững ({items.length})
        </div>
        <div className="flex items-center gap-1">
          <select
            aria-label="Lọc tầng bộ nhớ"
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as MemoryTier | 'all')}
            className="h-7 rounded border border-input bg-background px-1.5 text-[11px]"
          >
            <option value="all">Tất cả 6 tầng</option>
            <option value="working">Working</option>
            <option value="conversational">Conversational</option>
            <option value="episodic">Episodic</option>
            <option value="semantic">Semantic</option>
            <option value="procedural">Procedural</option>
            <option value="user_org">User / Org</option>
          </select>
          <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Làm mới bộ nhớ AI" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {error && <p role="alert" className="rounded bg-rose-50 px-2 py-1 text-rose-800">{error}</p>}

      <form onSubmit={(e) => void addMemory(e)} className="grid gap-1.5 rounded-md border border-border/70 bg-muted/20 p-2">
        <div className="grid grid-cols-2 gap-1.5">
          <select value={newTier} onChange={(e) => setNewTier(e.target.value as MemoryTier)} aria-label="Tầng bộ nhớ mới" className="h-7 rounded border border-input bg-background px-1.5 text-[11px]">
            <option value="working">Working</option>
            <option value="conversational">Conversational</option>
            <option value="episodic">Episodic</option>
            <option value="semantic">Semantic</option>
            <option value="procedural">Procedural</option>
            <option value="user_org">User / Org</option>
          </select>
          <select value={newFactKind} onChange={(e) => setNewFactKind(e.target.value as FactKind)} aria-label="Loại nguồn bộ nhớ" className="h-7 rounded border border-input bg-background px-1.5 text-[11px]">
            <option value="verified_fact">Sự thật đã xác minh</option>
            <option value="operator_preference">Tùy chọn vận hành</option>
            <option value="model_hypothesis">Giả thuyết mô hình</option>
          </select>
        </div>
        <Input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="Khóa bộ nhớ (VD: refund_policy)" aria-label="Khóa bộ nhớ" className="h-7 text-xs" data-testid="memory-key-input" />
        <div className="flex gap-1.5">
          <Input value={newContent} onChange={(e) => setNewContent(e.target.value)} placeholder="Nội dung sự thật hoặc quy ước…" aria-label="Nội dung bộ nhớ" className="h-7 text-xs" data-testid="memory-content-input" />
          <Button type="submit" size="sm" className="h-7 gap-1 px-2 text-xs" disabled={busy || !newKey.trim() || !newContent.trim()} data-testid="memory-save-btn">
            <Plus className="size-3" /> Lưu
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <p className="text-muted-foreground">{loading ? 'Đang tải bộ nhớ…' : 'Chưa có mục bộ nhớ bền vững nào.'}</p>
      ) : (
        <ul className="max-h-48 divide-y divide-border/70 overflow-y-auto">
          {items.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-2 py-2" data-testid="memory-entry-item">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1">
                  <Badge variant="outline" className="text-[10px]">{TIER_LABELS[m.tier]}</Badge>
                  <Badge variant={m.factKind === 'verified_fact' ? 'secondary' : 'outline'} className="text-[10px]">
                    {FACT_LABELS[m.factKind]}
                  </Badge>
                  {m.status === 'conflicting' && (
                    <Badge variant="destructive" className="gap-0.5 text-[10px]" data-testid="memory-conflict-badge">
                      <AlertTriangle className="size-2.5" /> Xung đột
                    </Badge>
                  )}
                </div>
                <p className="font-medium text-[#17233B]">{m.memoryKey}: <span className="font-normal text-foreground">{m.content}</span></p>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-6 shrink-0 text-rose-700 hover:bg-rose-50"
                aria-label={`Thu hồi bộ nhớ ${m.memoryKey}`}
                disabled={busy}
                onClick={() => void revokeMemory(m.id)}
                data-testid={`memory-revoke-${m.id}`}
              >
                <Trash2 className="size-3" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
