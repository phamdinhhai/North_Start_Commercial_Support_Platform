import { useState } from 'react';
import { ArrowRight, RotateCcw, Send, ShieldAlert, Sparkles, X } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { northStart, roleLabel, useSession } from '@/providers/north-start';

interface CopilotCitation {
  readonly sourceId: string;
  readonly title: string;
  readonly excerpt: string;
  readonly href: string;
}

interface CopilotAction {
  readonly label: string;
  readonly route: string;
  readonly actionType: 'navigate' | 'run_agent' | 'review_proposals';
}

interface CopilotTrace {
  readonly traceId: string;
  readonly skillId: string;
  readonly version: string;
  readonly durationMs: number;
  readonly authorityLevel: string;
}

interface UniversalCopilotReply {
  readonly status?: string;
  readonly threadId?: string;
  readonly turnNumber?: number;
  readonly answer: string;
  readonly intent: string;
  readonly sufficiencyStatus: string;
  readonly skillsUsed: readonly string[];
  readonly trace?: CopilotTrace;
  readonly artifact?: Readonly<Record<string, unknown>>;
  readonly citations: readonly CopilotCitation[];
  readonly suggestedActions: readonly CopilotAction[];
  readonly routeProvider: string;
}

interface TurnEntry {
  readonly question: string;
  readonly reply: UniversalCopilotReply;
}

const QUICK_PROMPTS: readonly string[] = [
  'Hôm nay tôi nên làm gì?',
  'Lead nào cần theo dõi gấp?',
  'Tóm tắt ngoại lệ vận hành & SLA',
  'Hiệu suất chiến dịch quảng cáo hiện tại',
];

const SUFFICIENCY_TONE: Readonly<Record<string, string>> = {
  SUFFICIENT_APPROVED: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  INSUFFICIENT_EVIDENCE: 'border-amber-300 bg-amber-50 text-amber-950',
  POLICY_VIOLATION: 'border-rose-300 bg-rose-50 text-rose-900',
  STALE_KNOWLEDGE: 'border-amber-300 bg-amber-50 text-amber-950',
  CONTRADICTORY_EVIDENCE: 'border-amber-300 bg-amber-50 text-amber-950',
};

const evidenceLabels: Readonly<Record<string, string>> = {
  SUFFICIENT_APPROVED: 'Có căn cứ', INSUFFICIENT_EVIDENCE: 'Chưa đủ căn cứ',
  POLICY_VIOLATION: 'Yêu cầu bị chặn', STALE_KNOWLEDGE: 'Nguồn đã hết hiệu lực',
  CONTRADICTORY_EVIDENCE: 'Nguồn mâu thuẫn', RESTRICTED_EVIDENCE: 'Nguồn bị giới hạn',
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

export function UniversalCopilotTrigger() {
  const { session } = useSession();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [threadId, setThreadId] = useState<string | null>(null);
  const [turns, setTurns] = useState<readonly TurnEntry[]>([]);

  if (!session.authenticated) return null;

  function resetThread() {
    setThreadId(null);
    setTurns([]);
    setError('');
    setQuestion('');
  }

  async function askCopilot(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      const payload: Record<string, unknown> = { question: trimmed, route: pathname };
      if (threadId) payload.threadId = threadId;
      const res = await northStart.request<UniversalCopilotReply>('/v1/ai-center/copilot/ask', {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (res.threadId) setThreadId(res.threadId);
      setTurns((prev) => [...prev, { question: trimmed, reply: res }]);
      setQuestion('');
    } catch (cause: any) {
      setError(cause?.message || 'Không thể kết nối Trợ lý AI.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
        aria-label="Trợ lý AI"
        data-testid="universal-copilot-trigger"
        className="shrink-0 gap-1.5 border-primary/30 text-xs font-medium"
      >
        <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
        <span className="hidden sm:inline">Trợ lý AI</span>
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label="Trợ lý Thương mại AI" data-testid="universal-copilot-drawer">
          <div className="flex h-full w-full max-w-md flex-col border-l bg-card shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
              <div className="min-w-0">
                <p className="min-w-0 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Sparkles className="size-4 text-primary" aria-hidden="true" />
                  <span className="truncate">Trợ lý Thương mại AI</span>
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {roleLabel(session.context?.role)} · Chỉ đọc và đề xuất
                </p>
              </div>
              <div className="flex items-center gap-1">
                {turns.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={resetThread}
                    data-testid="universal-copilot-new-thread"
                    className="h-7 px-2 text-[11px]"
                  >
                    <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                    Cuộc trò chuyện mới
                  </Button>
                )}
                <Button type="button" size="icon" variant="ghost" aria-label="Đóng Trợ lý AI" onClick={() => setOpen(false)}>
                  <X className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              <div className="space-y-1.5">
                <p className="font-medium text-muted-foreground">Gợi ý nhanh theo nghiệp vụ</p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={busy}
                      onClick={() => void askCopilot(prompt)}
                      className="rounded-full border bg-muted/30 px-2.5 py-1 text-[11px] text-foreground transition-colors hover:border-primary/60 hover:bg-primary/5"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-rose-900">
                  {error}
                </p>
              )}

              {turns.map((turn, idx) => {
                const { reply } = turn;
                const artifactItems = summarizeArtifact(reply.artifact);
                return (
                  <div key={`${reply.trace?.traceId ?? idx}`} className="space-y-2.5 rounded-xl border bg-background p-3.5" data-testid="universal-copilot-reply">
                    <p className="rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium text-foreground">
                      Bạn: {turn.question}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className={`font-mono text-[10px] ${SUFFICIENCY_TONE[reply.sufficiencyStatus] ?? ''}`}>
                        {evidenceLabels[reply.sufficiencyStatus] ?? 'Chưa xác định'}
                      </Badge>
                      {reply.trace && (
                        <Badge variant="secondary" className="font-mono text-[10px]" data-testid="universal-copilot-trace-badge">
                          Đã xử lý · {reply.trace.durationMs}ms
                        </Badge>
                      )}
                      <Badge variant="outline" className="text-[10px]">
                        <ShieldAlert className="mr-1 size-3" aria-hidden="true" />Không tự thay đổi dữ liệu
                      </Badge>
                    </div>
                    <p className="whitespace-pre-line text-xs leading-5 text-foreground">{reply.answer}</p>

                    {reply.trace && (
                      <details className="rounded-md border p-2 text-xs" data-testid="universal-copilot-artifact">
                        <summary className="cursor-pointer">Chi tiết xử lý</summary>
                        <p>{reply.routeProvider} · {reply.trace.skillId} · {reply.trace.version}</p>
                        {artifactItems.map((line) => (
                          <span key={line} className="rounded bg-card px-1.5 py-0.5">{line}</span>
                        ))}
                      </details>
                    )}

                    {reply.citations.length > 0 && (
                      <div className="space-y-1.5 border-t pt-2.5">
                        <p className="font-semibold text-muted-foreground">Căn cứ & Trích dẫn ({reply.citations.length})</p>
                        <ul className="space-y-1.5">
                          {reply.citations.map((c) => (
                            <li key={c.sourceId} className="rounded-md border bg-muted/20 p-2">
                              <Link to={c.href} onClick={() => setOpen(false)} className="font-medium text-primary hover:underline">
                                {c.title}
                              </Link>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">{c.excerpt}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {reply.suggestedActions.length > 0 && (
                      <div className="flex flex-wrap gap-2 border-t pt-2.5">
                        {reply.suggestedActions.map((act) => (
                          <Link
                            key={act.label}
                            to={act.route}
                            onClick={() => setOpen(false)}
                            className="inline-flex items-center gap-1 rounded-md border bg-card px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:bg-muted"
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
              className="flex items-center gap-2 border-t p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void askCopilot(question);
              }}
            >
              <Input
                aria-label="Câu hỏi cho trợ lý"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={threadId ? 'Hỏi tiếp trong cuộc trò chuyện này…' : 'Hỏi về Lead, SLA, Kho tri thức, chiến dịch…'}
                disabled={busy}
                className="h-9 text-xs"
                data-testid="universal-copilot-input"
              />
              <Button type="submit" size="sm" aria-label="Gửi câu hỏi" disabled={busy || question.trim().length < 2} data-testid="universal-copilot-send">
                <Send className="size-3.5" aria-hidden="true" />
              </Button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
