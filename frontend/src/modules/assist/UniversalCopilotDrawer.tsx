import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, Maximize2, Minimize2, RefreshCw, RotateCcw, Send, ShieldAlert, Sparkles, X } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import { northStart, roleLabel, useSession } from '@/providers/north-start';
import {
  extractArtifactTable,
  loadCopilotState,
  resolveRouteContextLabel,
  saveCopilotState,
  type StoredCopilotReply,
  type StoredCopilotThread,
  type StoredCopilotTurn,
} from './copilot-thread-store';

const QUICK_PROMPTS: readonly string[] = [
  'Hôm nay tôi nên làm gì?',
  'So sánh Meta và TikTok Ads trong 7 ngày',
  'Lead nào cần theo dõi gấp?',
  'Tóm tắt ngoại lệ vận hành & SLA',
];

const SUFFICIENCY_TONE: Readonly<Record<string, string>> = {
  SUFFICIENT_APPROVED: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  INSUFFICIENT_EVIDENCE: 'border-amber-300 bg-amber-50 text-amber-950',
  POLICY_VIOLATION: 'border-rose-300 bg-rose-50 text-rose-900',
  STALE_KNOWLEDGE: 'border-amber-300 bg-amber-50 text-amber-950',
  CONTRADICTORY_EVIDENCE: 'border-amber-300 bg-amber-50 text-amber-950',
};

const EVIDENCE_LABELS: Readonly<Record<string, string>> = {
  SUFFICIENT_APPROVED: 'Có căn cứ',
  INSUFFICIENT_EVIDENCE: 'Chưa đủ căn cứ',
  POLICY_VIOLATION: 'Yêu cầu bị chặn',
  STALE_KNOWLEDGE: 'Nguồn đã hết hiệu lực',
  CONTRADICTORY_EVIDENCE: 'Nguồn mâu thuẫn',
  RESTRICTED_EVIDENCE: 'Nguồn bị giới hạn',
};

function summarizeArtifact(artifact?: Readonly<Record<string, unknown>>): string[] {
  if (!artifact) return [];
  const entries: string[] = [];
  for (const [key, value] of Object.entries(artifact)) {
    if (entries.length >= 4) break;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      entries.push(`${key}: ${String(value)}`);
    }
  }
  return entries;
}

/**
 * PDX-05 Non-blocking dockable/resizable Copilot Side Panel.
 * Preserves business context chip and conversation turns across navigation and page reload
 * strictly scoped to workspaceId + userId (fixes GR03-J22 reload loss).
 */
export function UniversalCopilotTrigger() {
  const { session } = useSession();
  const { pathname } = useLocation();
  const workspaceId = session.context?.workspaceId;
  const userId = session.context?.userId;
  const contextLabel = resolveRouteContextLabel(pathname);

  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [question, setQuestion] = useState('');
  const [lastFailedQuestion, setLastFailedQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [threads, setThreads] = useState<readonly StoredCopilotThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 20);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        syncPersist(threads, activeThreadId, false);
        setTimeout(() => triggerRef.current?.focus(), 20);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, threads, activeThreadId]);

  useEffect(() => {
    if (!session.authenticated || !workspaceId || !userId) {
      setThreads([]);
      setActiveThreadId(null);
      setOpen(false);
      return;
    }
    const restored = loadCopilotState(workspaceId, userId);
    setThreads(restored.threads);
    setActiveThreadId(restored.activeThreadId);
    setOpen(restored.panelOpen);
  }, [session.authenticated, workspaceId, userId]);

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const turns: readonly StoredCopilotTurn[] = activeThread?.turns ?? [];

  function syncPersist(nextThreads: readonly StoredCopilotThread[], nextActiveId: string | null, nextOpen: boolean) {
    setThreads(nextThreads);
    setActiveThreadId(nextActiveId);
    setOpen(nextOpen);
    saveCopilotState(workspaceId, userId, {
      activeThreadId: nextActiveId,
      panelOpen: nextOpen,
      threads: nextThreads,
    });
  }

  if (!session.authenticated) return null;

  function resetThread() {
    setError('');
    setQuestion('');
    syncPersist(threads, null, true);
  }

  async function askCopilot(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      const payload: Record<string, unknown> = { question: trimmed, route: pathname };
      if (activeThreadId) payload.threadId = activeThreadId;
      const res = await northStart.request<StoredCopilotReply>('/v1/ai-center/copilot/ask', {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      const resolvedId = res.threadId || activeThreadId || `local-thread-${Date.now()}`;
      const newTurn: StoredCopilotTurn = { question: trimmed, reply: res, askedAt: new Date().toISOString() };
      const existing = threads.find((t) => t.id === resolvedId);
      const updatedThread: StoredCopilotThread = existing
        ? { ...existing, updatedAt: newTurn.askedAt, contextLabel, route: pathname, turns: [...existing.turns, newTurn] }
        : {
            id: resolvedId,
            title: trimmed.length > 42 ? `${trimmed.slice(0, 42)}…` : trimmed,
            contextLabel,
            route: pathname,
            updatedAt: newTurn.askedAt,
            turns: [newTurn],
          };
      const nextThreads = [updatedThread, ...threads.filter((t) => t.id !== resolvedId)];
      syncPersist(nextThreads, resolvedId, true);
      setQuestion('');
      setLastFailedQuestion('');
    } catch (cause: any) {
      setLastFailedQuestion(trimmed);
      setError(cause?.message || 'Không thể kết nối Trợ lý AI.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        size="sm"
        variant={open ? 'default' : 'outline'}
        onClick={() => syncPersist(threads, activeThreadId, !open)}
        aria-label="Trợ lý AI"
        aria-expanded={open}
        data-testid="universal-copilot-trigger"
        className="shrink-0 gap-1.5 border-[#0D9488]/40 text-xs font-medium"
      >
        <Sparkles className={`size-3.5 ${open ? 'text-white' : 'text-[#0D9488]'}`} aria-hidden="true" />
        <span className="hidden sm:inline">Trợ lý AI</span>
        {turns.length > 0 && (
          <span className="rounded-full bg-[#0D9488]/15 px-1.5 py-0.2 text-[10px] font-semibold">
            {turns.length}
          </span>
        )}
      </Button>

      {/* Non-blocking dockable side panel (zero full-screen backdrop dimming!) */}
      {open && (
        <aside
          role="complementary"
          aria-label="Trợ lý Thương mại AI"
          data-testid="universal-copilot-drawer"
          className={`fixed right-0 top-14 bottom-0 z-40 flex flex-col border-l border-border bg-card shadow-xl transition-all ${
            expanded ? 'w-full sm:w-[540px]' : 'w-full sm:w-[400px]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-[#17233B]">
                <Sparkles className="size-4 shrink-0 text-[#0D9488]" aria-hidden="true" />
                <span className="truncate">Trợ lý AI</span>
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-[#EEF4FF] px-2 py-0.5 text-[11px] font-medium text-[#2457D6]" data-testid="copilot-context-chip">
                  Ngữ cảnh: {contextLabel}
                </span>
                <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                  {roleLabel(session.context?.role)} · Chỉ đọc
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {turns.length > 0 && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  title="Cuộc trò chuyện mới"
                  aria-label="Cuộc trò chuyện mới"
                  onClick={resetThread}
                  data-testid="universal-copilot-new-thread"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </Button>
              )}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="hidden size-7 sm:inline-flex"
                aria-label={expanded ? 'Thu gọn khung trợ lý' : 'Mở rộng khung trợ lý'}
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              </Button>
              <Link
                to="/ai-center"
                title="Mở toàn màn hình AI Workspace"
                aria-label="Mở toàn màn hình AI Workspace"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ExternalLink className="size-3.5" />
              </Link>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label="Đóng Trợ lý AI"
                onClick={() => syncPersist(threads, activeThreadId, false)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
            <div className="space-y-1.5">
              <p className="font-medium text-muted-foreground">Gợi ý nhanh theo ngữ cảnh</p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={busy}
                    onClick={() => void askCopilot(prompt)}
                    className="rounded-full border border-border bg-muted/30 px-2.5 py-1 text-[11px] text-foreground transition-colors hover:border-[#2457D6]/50 hover:bg-[#EEF4FF]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-900" data-testid="universal-copilot-error">
                <span>{error}</span>
                {lastFailedQuestion && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 bg-white text-[11px]"
                    disabled={busy}
                    onClick={() => void askCopilot(lastFailedQuestion)}
                    data-testid="universal-copilot-retry"
                  >
                    <RefreshCw className="mr-1 size-3" aria-hidden="true" /> Thử lại
                  </Button>
                )}
              </div>
            )}

            {turns.map((turn, idx) => {
              const { reply } = turn;
              const table = extractArtifactTable(reply.artifact);
              const artifactItems = summarizeArtifact(reply.artifact);
              return (
                <div key={`${reply.trace?.traceId ?? idx}`} className="space-y-2.5 rounded-xl border border-border bg-background p-3.5" data-testid="universal-copilot-reply">
                  <p className="rounded-lg bg-[#EEF4FF] px-3 py-2 text-xs font-medium text-[#17233B]">
                    {turn.question}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className={`text-[10px] ${SUFFICIENCY_TONE[reply.sufficiencyStatus] ?? ''}`}>
                      {EVIDENCE_LABELS[reply.sufficiencyStatus] ?? 'Chưa xác định'}
                    </Badge>
                    {reply.trace && (
                      <Badge variant="secondary" className="font-mono text-[10px]" data-testid="universal-copilot-trace-badge">
                        {reply.trace.durationMs}ms
                      </Badge>
                    )}
                    <Badge variant="outline" className="text-[10px]">
                      <ShieldAlert className="mr-1 size-3" aria-hidden="true" />Chỉ đề xuất
                    </Badge>
                  </div>

                  <p className="whitespace-pre-line text-xs leading-5 text-foreground">{reply.answer}</p>

                  {table && (
                    <div className="overflow-x-auto rounded-lg border border-border bg-card">
                      {table.title && <p className="border-b border-border px-2.5 py-1.5 font-semibold text-[#17233B]">{table.title}</p>}
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-muted/40 text-muted-foreground">
                          <tr>{table.columns.map((c) => <th key={c} className="px-2.5 py-1.5 font-medium">{c}</th>)}</tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                          {table.rows.map((r, rIdx) => (
                            <tr key={rIdx}>{r.map((cell, cIdx) => <td key={cIdx} className="px-2.5 py-1.5 tabular-nums">{cell}</td>)}</tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {reply.citations.length > 0 && (
                    <AiIntelligenceBanner title={`Evidence & giới hạn (${reply.citations.length})`}>
                      <ul className="space-y-1">
                        {reply.citations.map((c) => (
                          <li key={c.sourceId}>
                            <Link to={c.href} className="font-medium text-[#0D9488] hover:underline">{c.title}</Link>
                            <span className="text-muted-foreground"> — {c.excerpt}</span>
                          </li>
                        ))}
                      </ul>
                    </AiIntelligenceBanner>
                  )}

                  {reply.trace && (
                    <details className="rounded-md border border-border/80 bg-card px-2.5 py-1.5 text-[11px]" data-testid="universal-copilot-artifact">
                      <summary className="cursor-pointer font-medium text-muted-foreground">Chi tiết xử lý</summary>
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                        {reply.routeProvider} · {reply.trace.skillId} · v{reply.trace.version}
                      </p>
                      {artifactItems.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {artifactItems.map((line) => (
                            <span key={line} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{line}</span>
                          ))}
                        </div>
                      )}
                    </details>
                  )}

                  {reply.suggestedActions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {reply.suggestedActions.map((act) => (
                        <Link
                          key={act.label}
                          to={act.route}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]/50"
                        >
                          {act.label}
                          <ArrowRight className="size-3" aria-hidden="true" />
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <form
            className="flex items-center gap-2 border-t border-border bg-card p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void askCopilot(question);
            }}
          >
            <Input
              ref={inputRef}
              aria-label="Câu hỏi cho trợ lý"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={activeThreadId ? 'Hỏi tiếp trong cuộc trò chuyện này…' : 'Hỏi về Lead, SLA, Marketing, Tri thức…'}
              disabled={busy}
              className="h-9 text-xs"
              data-testid="universal-copilot-input"
            />
            <Button type="submit" size="sm" aria-label="Gửi câu hỏi" disabled={busy || question.trim().length < 2} data-testid="universal-copilot-send">
              <Send className="size-3.5" aria-hidden="true" />
            </Button>
          </form>
        </aside>
      )}
    </>
  );
}
