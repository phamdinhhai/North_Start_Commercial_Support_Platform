import { useState } from 'react';
import { ArrowRight, Send, ShieldAlert, Sparkles, X } from 'lucide-react';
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

interface UniversalCopilotReply {
  readonly answer: string;
  readonly intent: string;
  readonly sufficiencyStatus: string;
  readonly skillsUsed: readonly string[];
  readonly citations: readonly CopilotCitation[];
  readonly suggestedActions: readonly CopilotAction[];
  readonly routeProvider: string;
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

export function UniversalCopilotTrigger() {
  const { session } = useSession();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reply, setReply] = useState<UniversalCopilotReply | null>(null);

  if (!session.authenticated) return null;

  async function askCopilot(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<UniversalCopilotReply>('/v1/ai-center/copilot/ask', {
        method: 'POST',
        body: JSON.stringify({ question: trimmed, route: pathname }),
        redirectOnForbidden: false,
      });
      setReply(res);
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
                <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Sparkles className="size-4 text-primary" aria-hidden="true" />
                  Trợ lý Thương mại AI (Universal Copilot)
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  Ngữ cảnh: {pathname} · Vai trò: {roleLabel(session.context?.role)} · I-03 Draft-Only
                </p>
              </div>
              <Button type="button" size="icon" variant="ghost" aria-label="Đóng Trợ lý AI" onClick={() => setOpen(false)}>
                <X className="size-4" aria-hidden="true" />
              </Button>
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

              {reply && (
                <div className="space-y-3 rounded-xl border bg-background p-3.5" data-testid="universal-copilot-reply">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className={`font-mono text-[10px] ${SUFFICIENCY_TONE[reply.sufficiencyStatus] ?? ''}`}>
                      {reply.sufficiencyStatus}
                    </Badge>
                    <Badge variant="outline" className="font-mono text-[10px]">{reply.routeProvider}</Badge>
                    <Badge variant="outline" className="text-[10px]">
                      <ShieldAlert className="mr-1 size-3" aria-hidden="true" />Không tự thay đổi dữ liệu
                    </Badge>
                  </div>
                  <p className="whitespace-pre-line text-xs leading-5 text-foreground">{reply.answer}</p>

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
              )}
            </div>

            <form
              className="flex items-center gap-2 border-t p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void askCopilot(question);
              }}
            >
              <Input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Hỏi về Lead, SLA, Kho tri thức, chiến dịch…"
                disabled={busy}
                className="h-9 text-xs"
                data-testid="universal-copilot-input"
              />
              <Button type="submit" size="sm" disabled={busy || question.trim().length < 2} data-testid="universal-copilot-send">
                <Send className="size-3.5" aria-hidden="true" />
              </Button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
