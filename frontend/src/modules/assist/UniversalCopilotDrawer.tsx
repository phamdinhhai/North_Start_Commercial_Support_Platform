import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Brain, ExternalLink, Maximize2, Minimize2, RefreshCw, RotateCcw, Send, ShieldAlert, Sparkles, Square, X } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import { isCommercialStable, roleLabel, useSession } from '@/providers/north-start';
import { extractArtifactTable, resolveRouteContextLabel } from './copilot-thread-store';
import { useCopilotHistory } from './use-copilot-history';
import { CopilotMemoryInspector } from './CopilotMemoryInspector';

const DEFAULT_QUICK_PROMPTS: readonly string[] = [
  'Hôm nay tôi nên làm gì?',
  'So sánh Meta và TikTok Ads trong 7 ngày',
  'Lead nào cần theo dõi gấp?',
  'Tóm tắt ngoại lệ vận hành & SLA',
];

function resolveQuickPrompts(pathname: string): readonly string[] {
  if (pathname.startsWith('/inbox')) return ['Tóm tắt hội thoại cần phản hồi gấp', 'Gợi ý câu trả lời nháp theo Kho tri thức', 'Kiểm tra lịch sử tương tác khách hàng'];
  if (pathname.startsWith('/customers')) return ['Tóm tắt hồ sơ Khách hàng 360 gần nhất', 'Kiểm tra trùng lặp liên hệ cần đối chiếu', 'Lead nào chưa gắn hồ sơ khách hàng?'];
  if (pathname.startsWith('/ads')) return ['So sánh Meta và TikTok Ads trong 7 ngày', 'Chiến dịch nào có chi tiêu cao nhưng chưa rõ kết quả?', 'Kiểm tra độ phủ dữ liệu quảng cáo hiện tại'];
  if (pathname.startsWith('/leads') || pathname.startsWith('/pipeline')) return ['Lead nào cần theo dõi gấp?', 'Tóm tắt cơ hội có nguy cơ rò rỉ', 'Hôm nay tôi nên ưu tiên liên hệ ai?'];
  if (pathname.startsWith('/operations') || pathname.startsWith('/tasks')) return ['Tóm tắt ngoại lệ vận hành & SLA', 'Công việc quá hạn nào cần xử lý ngay?', 'Kiểm tra đề xuất phân giao chờ tiếp nhận'];
  if (pathname.startsWith('/revenue')) return ['Đối soát doanh thu đã xác minh và đơn chờ chứng từ', 'Kênh tiếp nhận nào mang lại nhiều đơn xác minh nhất?', 'Tỷ lệ chuyển đổi phễu hiện tại ra sao?'];
  if (pathname.startsWith('/integrations')) return ['Kiểm tra trạng thái đồng bộ các kênh đang kết nối', 'Kênh nào còn tài nguyên cần đối soát?', 'Giải thích các giới hạn quyền hiện tại'];
  return DEFAULT_QUICK_PROMPTS;
}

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
  const { session, generation } = useSession();
  if (!session.authenticated || !session.context || isCommercialStable(session)) return null;
  return <CopilotDrawer key={generation} role={session.context.role} />;
}

function CopilotDrawer({ role }: { readonly role: string }) {
  const { session } = useSession();
  const commercialStable = isCommercialStable(session);
  const { pathname, search } = useLocation();
  const adsScope = pathname === '/ads' ? `/ads?${new URLSearchParams(search)}` : null;
  const [open, setOpen] = useState(false);
  const history = useCopilotHistory(open && !commercialStable);
  const activeThreadId = history.active?.id ?? null;
  const turns = history.active?.turns ?? [];
  const contextLabel = adsScope ? resolveRouteContextLabel(pathname) : history.active?.contextLabel ?? resolveRouteContextLabel(pathname);
  const [expanded, setExpanded] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [intelligenceMode, setIntelligenceMode] = useState<'fast' | 'balanced' | 'deep' | 'research'>('balanced');
  const [question, setQuestion] = useState('');
  const [streamStage, setStreamStage] = useState<string>('');
  const streamAbortRef = useRef<AbortController | null>(null);
  const [lastFailure, setLastFailure] = useState<{ question: string; adsScope: string | null; message: string } | null>(null);
  const lastFailedQuestion = lastFailure?.adsScope === adsScope ? lastFailure?.question : undefined;
  const [busy, setBusy] = useState(false);
  const error = lastFailedQuestion ? lastFailure?.message : undefined;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 20);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        setTimeout(() => triggerRef.current?.focus(), 20);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  function resetThread() {
    setQuestion('');
    setLastFailure(null);
    history.clear();
  }

  async function askCopilot(promptText: string) {
    const trimmed = promptText.trim();
    if (commercialStable || !trimmed || busy || history.loading) return;
    const ctrl = new AbortController();
    streamAbortRef.current = ctrl;
    setBusy(true);
    setStreamStage('Đang kiểm tra ngữ cảnh & bằng chứng…');
    setLastFailure(null);
    try {
      await history.submit(trimmed, adsScope ?? history.active?.route.split('?')[0] ?? pathname, ctrl.signal, intelligenceMode);
      if (!ctrl.signal.aborted) {
        setQuestion('');
        setLastFailure(null);
      }
    } catch (cause) {
      if (!ctrl.signal.aborted) {
        setLastFailure({
          question: trimmed, adsScope,
          message: cause instanceof Error ? cause.message : 'Không thể kết nối Trợ lý AI.',
        });
      }
    } finally {
      streamAbortRef.current = null;
      setStreamStage('');
      setBusy(false);
    }
  }

  function cancelCopilot() {
    streamAbortRef.current?.abort();
    setStreamStage('Đã hủy yêu cầu AI.');
    setBusy(false);
  }

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        size="sm"
        variant={open ? 'default' : 'outline'}
        onClick={() => setOpen(!open)}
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
                  {roleLabel(role)} · Chỉ đọc
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant={showMemory ? 'secondary' : 'ghost'}
                className="size-7"
                title="Bộ nhớ 4 tầng AI"
                aria-label="Mở bộ nhớ 4 tầng AI"
                onClick={() => setShowMemory((v) => !v)}
                data-testid="universal-copilot-memory-toggle"
              >
                <Brain className="size-3.5" aria-hidden="true" />
              </Button>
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
                onClick={() => setOpen(false)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
            {commercialStable ? (
              <div
                role="status"
                data-testid="universal-copilot-commercial-stable-notice"
                className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-slate-800"
              >
                <p className="font-semibold text-[#17233B]">Commercial Stable</p>
                <p className="leading-5">
                  Chế độ Commercial Stable đang bật: các tính năng AI Copilot, AI Workforce và Tự động hóa đã được tắt ở máy chủ (CAPABILITY_DISABLED). Toàn bộ nghiệp vụ Commercial Core vẫn hoạt động đầy đủ.
                </p>
              </div>
            ) : (
            <>
            {showMemory && <CopilotMemoryInspector />}

            {streamStage && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-teal-950" data-testid="universal-copilot-stream-stage">
                <span>{streamStage}</span>
                {busy && (
                  <Button type="button" size="sm" variant="outline" className="h-6 gap-1 bg-white px-2 text-[11px]" onClick={cancelCopilot} data-testid="universal-copilot-cancel">
                    <Square className="size-2.5" /> Hủy
                  </Button>
                )}
              </div>
            )}

            {turns.length === 0 ? (
              <div className="space-y-1.5" data-testid="universal-copilot-quick-prompts">
                <p className="font-medium text-muted-foreground">Gợi ý nhanh theo ngữ cảnh</p>
                <div className="flex flex-wrap gap-1.5">
                  {resolveQuickPrompts(pathname).map((prompt) => (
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
            ) : (
              <details className="rounded-lg border border-border/70 bg-muted/20 px-2.5 py-1.5" data-testid="universal-copilot-quick-prompts">
                <summary className="cursor-pointer font-medium text-muted-foreground">Gợi ý nhanh theo ngữ cảnh ({contextLabel})</summary>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {resolveQuickPrompts(pathname).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={busy}
                      onClick={() => void askCopilot(prompt)}
                      className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-foreground transition-colors hover:border-[#2457D6]/50 hover:bg-[#EEF4FF]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </details>
            )}

            {(error || history.error) && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-900" data-testid="universal-copilot-error">
                <span>{error || history.error}</span>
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
            </>
            )}
          </div>

          {!commercialStable && (
          <form
            className="space-y-2 border-t border-border bg-card p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void askCopilot(question);
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-muted-foreground">Chế độ suy luận</span>
              <select
                aria-label="Chế độ suy luận Trợ lý AI"
                value={intelligenceMode}
                onChange={(e) => setIntelligenceMode(e.target.value as 'fast' | 'balanced' | 'deep' | 'research')}
                data-testid="universal-copilot-intelligence-mode"
                className="h-6 rounded border border-border bg-background px-1.5 text-[11px] font-medium text-[#17233B]"
              >
                <option value="fast">Nhanh</option>
                <option value="balanced">Cân bằng</option>
                <option value="deep">Chuyên sâu</option>
                <option value="research">Nghiên cứu</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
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
              <Button type="submit" size="sm" aria-label="Gửi câu hỏi" disabled={busy || history.loading || question.trim().length < 2} data-testid="universal-copilot-send">
                <Send className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </form>
          )}
        </aside>
      )}
    </>
  );
}
