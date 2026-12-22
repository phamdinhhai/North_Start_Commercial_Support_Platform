import { useMemo, useState } from 'react';
import { ArrowRight, Brain, Check, ChevronDown, Copy, ExternalLink, FileSpreadsheet, MessageSquare, Plus, Search, Send, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import { useSession } from '@/providers/north-start';
import { CopilotMemoryInspector } from './CopilotMemoryInspector';
import { extractArtifactTable } from './copilot-thread-store';
import { useCopilotHistory } from './use-copilot-history';

const scopeRoutes = {
  Marketing: '/ads', 'Khách hàng': '/customers', 'Kho tri thức': '/knowledge', 'Vận hành': '/operations',
} as const;

const SCOPE_STARTER_PROMPTS: Readonly<Record<keyof typeof scopeRoutes, readonly string[]>> = {
  Marketing: ['Tóm tắt chi tiêu và kết quả quảng cáo 30 ngày gần nhất', 'Liệt kê các chiến dịch đang thiếu dữ liệu đối soát'],
  'Khách hàng': ['Tổng hợp khách hàng có tương tác gần đây chưa gắn Lead', 'Kiểm tra chất lượng dữ liệu hồ sơ Khách hàng 360'],
  'Kho tri thức': ['Tra cứu kịch bản tư vấn và chính sách đã phê duyệt', 'Rà soát tài liệu bản nháp cần duyệt trong Kho tri thức'],
  'Vận hành': ['Tóm tắt ngoại lệ SLA và công việc quá hạn cần xử lý', 'Liệt kê đề xuất AI đang chờ phê duyệt'],
};

/**
 * First-class W05 AI Workspace conversation & artifact surface (PDX-05).
 * Separated from AI Workforce Administration while linking directly to durable runs and proposals.
 */
export function AiWorkspaceConversationView(props: WorkspaceProps) {
  const { session, generation } = useSession();
  if (!session.authenticated || !session.context) return null;
  return <ConversationWorkspace key={generation} {...props} />;
}

interface WorkspaceProps {
  readonly activeRunsCount: number;
  readonly pendingProposalsCount: number;
  readonly onOpenRuns: () => void;
  readonly onOpenProposals: () => void;
}

function ConversationWorkspace({
  activeRunsCount,
  pendingProposalsCount,
  onOpenRuns,
  onOpenProposals,
}: WorkspaceProps) {
  const history = useCopilotHistory(true);
  const { threads, active: activeThread } = history;
  const [search, setSearch] = useState('');
  const [prompt, setPrompt] = useState('');
  const [intelligenceMode, setIntelligenceMode] = useState<'fast' | 'balanced' | 'deep' | 'research'>('balanced');
  const [contextScope, setContextScope] = useState<'Marketing' | 'Khách hàng' | 'Kho tri thức' | 'Vận hành'>('Marketing');
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedTurnIdx, setCopiedTurnIdx] = useState<number | null>(null);
  const [error, setError] = useState('');

  function copyAnswer(idx: number, text: string) {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedTurnIdx(idx);
      setTimeout(() => setCopiedTurnIdx((prev) => (prev === idx ? null : prev)), 1800);
    }).catch(() => undefined);
  }

  const visibleThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(q) || t.contextLabel.toLowerCase().includes(q));
  }, [threads, search]);

  function createNewThread() {
    history.clear();
    setPrompt('');
    setError('');
  }

  async function submitPrompt() {
    const trimmed = prompt.trim();
    if (!trimmed || busy || history.loading || activeThread?.archived) return;
    setBusy(true);
    setError('');
    try {
      await history.submit(trimmed, activeThread?.route ?? scopeRoutes[contextScope], undefined, intelligenceMode);
      setPrompt('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể gửi yêu cầu tới Trợ lý AI.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 lg:grid lg:grid-cols-12 lg:gap-4 lg:space-y-0" data-testid="ai-workspace-main">
      {/* Mobile-first compact thread & task switcher bar (< lg) so conversation sits immediately above the fold on 390x844 */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-xs lg:hidden" data-testid="ai-workspace-mobile-bar">
        <button
          type="button"
          onClick={() => setMobileRailOpen((v) => !v)}
          aria-expanded={mobileRailOpen}
          data-testid="ai-workspace-mobile-threads-toggle"
          className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[#17233B]"
        >
          <MessageSquare className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
          <span className="truncate">{activeThread?.title ?? 'Cuộc trò chuyện'}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">{threads.length}</span>
          <ChevronDown className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${mobileRailOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={onOpenProposals}>
            Duyệt ({pendingProposalsCount})
          </Button>
          <Button type="button" size="sm" className="h-7 px-2 text-[11px]" onClick={createNewThread}>
            <Plus className="size-3" /> Mới
          </Button>
        </div>
      </div>

      {/* Left Rail: Searchable Threads + Active Runs & Pending Proposals (collapsible on mobile, docked on desktop) */}
      <aside className={`${mobileRailOpen ? 'flex' : 'hidden'} flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 shadow-xs lg:col-span-3 lg:flex`}>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#17233B]">Gần đây</h2>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs text-[#2457D6]" onClick={createNewThread}>
              <Plus className="mr-1 size-3.5" /> Mới
            </Button>
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm cuộc trò chuyện"
              aria-label="Tìm cuộc trò chuyện AI"
              className="h-8 pl-8 text-xs"
            />
          </div>
          {visibleThreads.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground" data-testid="ai-workspace-recent-empty">
              {search.trim()
                ? 'Không tìm thấy cuộc trò chuyện phù hợp.'
                : 'Chưa có cuộc trò chuyện gần đây. Chọn câu hỏi gợi ý hoặc nhập yêu cầu mới.'}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {visibleThreads.map((t) => {
                const selected = activeThread?.id === t.id;
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      disabled={busy || history.loading}
                      onClick={() => { void history.select(t.id); setMobileRailOpen(false); }}
                      className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-[#2457D6]/35 bg-[#EEF4FF] text-[#17233B]'
                          : 'border-transparent hover:bg-muted/40'
                      }`}
                    >
                      <p className="truncate text-xs font-semibold text-[#17233B]">{t.title}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {t.turnCount} lượt · {t.contextLabel}{t.archived ? ' · Đã lưu trữ' : ''}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tác vụ</h3>
          <button
            type="button"
            onClick={onOpenRuns}
            className="flex w-full items-center justify-between rounded-lg border border-border/80 px-3 py-2 text-xs hover:bg-muted/40"
          >
            <span className="text-foreground">Phiên chạy bền vững</span>
            <span className="font-semibold tabular-nums text-[#2457D6]">{activeRunsCount}</span>
          </button>
          <button
            type="button"
            onClick={onOpenProposals}
            className="flex w-full items-center justify-between rounded-lg border border-border/80 px-3 py-2 text-xs hover:bg-muted/40"
          >
            <span className="text-foreground">Chờ phê duyệt</span>
            <span className="font-semibold tabular-nums text-amber-700">{pendingProposalsCount}</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace Canvas: Context Chip + Artifacts + Grounded Evidence + Composer */}
      <section className="flex min-h-[calc(100svh-14rem)] flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 shadow-xs lg:col-span-9">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[#EEF4FF] px-2.5 py-1 text-xs font-medium text-[#2457D6]">
                Ngữ cảnh: {activeThread?.contextLabel ?? contextScope}
              </span>
              <span className="rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">Chỉ đọc & đề xuất</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(['Marketing', 'Khách hàng', 'Kho tri thức', 'Vận hành'] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  disabled={busy || history.loading}
                  onClick={() => { setContextScope(scope); createNewThread(); }}
                  className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                    contextScope === scope ? 'bg-[#17233B] text-white' : 'bg-muted/50 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {scope}
                </button>
              ))}
            </div>
          </div>

          {history.loading && <p role="status" className="text-sm">Đang tải cuộc trò chuyện…</p>}
          {(error || history.error) && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{error || history.error}</p>}
          {activeThread && <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy || history.loading}
              onClick={() => void history.updateActive(activeThread.archived ? 'restore' : 'archive')}>
              {activeThread.archived ? 'Khôi phục cuộc trò chuyện' : 'Lưu trữ cuộc trò chuyện'}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || history.loading}
              onClick={() => {
                if (window.confirm('Xóa cuộc trò chuyện này?')) void history.updateActive('delete');
              }}>
              Xóa cuộc trò chuyện
            </Button>
          </div>}

          {!activeThread || activeThread.turns.length === 0 ? (
            <div className="grid min-h-64 place-items-center text-center">
              <div className="max-w-lg space-y-3">
                <Sparkles className="mx-auto size-7 text-[#0D9488]" />
                <p className="text-sm font-semibold text-[#17233B]">Bắt đầu phiên làm việc với Trợ lý AI ({contextScope})</p>
                <p className="text-xs text-muted-foreground">
                  Phân tích trên dữ liệu thật được cấp quyền, có dẫn chứng nguồn và giữ ranh giới chỉ đọc (không tự thay đổi bản ghi).
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {SCOPE_STARTER_PROMPTS[contextScope].map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      disabled={busy || history.loading}
                      onClick={() => setPrompt(starter)}
                      className="rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-left text-xs text-foreground transition-colors hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]/60"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {activeThread.turns.map((turn, idx) => {
                const table = extractArtifactTable(turn.reply.artifact);
                return (
                  <div key={idx} className="space-y-3">
                    <div className="flex justify-end">
                      <p className="max-w-2xl rounded-xl bg-[#EEF4FF] px-4 py-2.5 text-xs font-medium text-[#17233B]">
                        {turn.question}
                      </p>
                    </div>

                    {table && (
                      <div className="space-y-2 rounded-xl border border-border bg-background/60 p-4">
                        <div className="flex items-center gap-2">
                          <FileSpreadsheet className="size-4 text-[#2457D6]" aria-hidden="true" />
                          <h3 className="text-sm font-semibold text-[#17233B]">{table.title ?? 'Bảng tổng hợp'}</h3>
                        </div>
                        <div className="overflow-x-auto rounded-lg border border-border bg-card">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-muted/40 text-muted-foreground">
                              <tr>{table.columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-border/70">
                              {table.rows.map((r, rIdx) => (
                                <tr key={rIdx} className="h-10">
                                  {r.map((cell, cIdx) => <td key={cIdx} className="px-3 py-2 tabular-nums text-foreground">{cell}</td>)}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <p className="whitespace-pre-line text-sm leading-6 text-foreground">{turn.reply.answer}</p>

                    <AiIntelligenceBanner title="Evidence & giới hạn">
                      {turn.reply.citations.length > 0 ? (
                        <ul className="space-y-1">
                          {turn.reply.citations.map((c) => (
                            <li key={c.sourceId}>
                              <strong>Nguồn:</strong> {c.title} — {c.excerpt}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>Mọi phân tích dựa trên dữ liệu được cấp quyền trong không gian làm việc và không tự thay đổi bản ghi thương mại.</p>
                      )}
                    </AiIntelligenceBanner>

                    <div className="flex flex-wrap items-center gap-2">
                      {turn.reply.citations[0] && (
                        <Button size="sm" variant="outline" className="h-8 text-xs" render={<Link to={turn.reply.citations[0].href} />}>
                          Xem nguồn <ExternalLink className="ml-1 size-3" />
                        </Button>
                      )}
                      {turn.reply.suggestedActions.map((act) => (
                        <Button key={act.label} size="sm" variant="outline" className="h-8 text-xs" render={<Link to={act.route} />}>
                          {act.label} <ArrowRight className="ml-1 size-3" />
                        </Button>
                      ))}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => copyAnswer(idx, turn.reply.answer)}
                        data-testid={`ai-copy-answer-${idx}`}
                      >
                        {copiedTurnIdx === idx ? <Check className="mr-1 size-3.5 text-[#15803D]" /> : <Copy className="mr-1 size-3.5" />}
                        {copiedTurnIdx === idx ? 'Đã sao chép' : 'Sao chép kết quả'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 border-teal-300 bg-teal-50 text-xs text-teal-900 hover:bg-teal-100"
                        onClick={onOpenProposals}
                      >
                        Tạo / xem đề xuất
                      </Button>
                      {turn.reply.skillsUsed.length > 0 && (
                        <span className="ml-auto rounded-md bg-muted px-2 py-1 font-mono text-[10px] text-muted-foreground">
                          {turn.reply.skillsUsed.length} truy vấn nguồn{turn.reply.trace ? ` · ${turn.reply.trace.durationMs}ms` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt();
          }}
          className="space-y-2.5 border-t border-border pt-3"
        >
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Hỏi tiếp hoặc yêu cầu thực hiện một công việc thương mại…"
            aria-label="Nhập yêu cầu cho AI Workspace"
            disabled={busy || history.loading}
            className="w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-muted-foreground">
                Ngữ cảnh đang gắn: <strong>{activeThread?.contextLabel ?? contextScope}</strong> · Chỉ đọc &amp; đề xuất
              </span>
              <select
                aria-label="Chế độ suy luận AI"
                value={intelligenceMode}
                onChange={(e) => setIntelligenceMode(e.target.value as 'fast' | 'balanced' | 'deep' | 'research')}
                data-testid="ai-workspace-intelligence-mode"
                className="h-7 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-[#17233B]"
              >
                <option value="fast">Nhanh (1 bước)</option>
                <option value="balanced">Cân bằng (2 bước)</option>
                <option value="deep">Chuyên sâu (4 bước · song song)</option>
                <option value="research">Nghiên cứu (6 bước · phân tích sâu)</option>
              </select>
              <button
                type="button"
                aria-expanded={memoryOpen}
                onClick={() => setMemoryOpen((v) => !v)}
                data-testid="ai-workspace-memory-toggle"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted/60"
              >
                <Brain className="size-3 text-teal-700" aria-hidden="true" />
                {memoryOpen ? 'Ẩn bộ nhớ ngữ cảnh' : 'Bộ nhớ ngữ cảnh'}
              </button>
            </div>
            <Button type="submit" size="sm" disabled={busy || history.loading || activeThread?.archived || prompt.trim().length < 2} className="h-9 px-4 text-xs">
              <Send className="mr-1.5 size-3.5" aria-hidden="true" />
              {busy ? 'Đang xử lý…' : 'Gửi yêu cầu'}
            </Button>
          </div>
          {memoryOpen && (
            <div className="mt-2 rounded-lg border border-border bg-muted/15 p-3" data-testid="ai-workspace-memory-panel">
              <CopilotMemoryInspector />
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
