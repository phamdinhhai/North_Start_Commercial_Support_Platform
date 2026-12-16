import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, ChevronDown, Copy, ExternalLink, FileSpreadsheet, MessageSquare, Plus, Search, Send, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AiIntelligenceBanner } from '@/design-system/pdx-primitives';
import { northStart, useSession } from '@/providers/north-start';
import {
  extractArtifactTable,
  loadCopilotState,
  saveCopilotState,
  type StoredCopilotReply,
  type StoredCopilotThread,
  type StoredCopilotTurn,
} from './copilot-thread-store';

const SEED_THREADS: readonly StoredCopilotThread[] = [
  {
    id: 'seed-ads-week',
    title: 'Phân tích Ads tuần này',
    contextLabel: 'Marketing',
    route: '/ads',
    updatedAt: '2026-12-16T09:30:00.000Z',
    turns: [
      {
        question: 'So sánh Meta và TikTok Ads trong 7 ngày.',
        askedAt: '2026-12-16T09:30:00.000Z',
        reply: {
          threadId: 'seed-ads-week',
          intent: 'ads_comparison',
          sufficiencyStatus: 'SUFFICIENT_APPROVED',
          skillsUsed: ['ads_performance_compare'],
          routeProvider: 'deterministic_typed_query',
          answer: 'Tổng hợp theo truy vấn Ads đã cấp quyền trong 7 ngày gần nhất. Không suy diễn lượt chuyển đổi quảng cáo thành doanh thu kế toán.',
          artifact: {
            title: 'So sánh hiệu suất',
            columns: ['Nền tảng', 'Chi phí', 'Lead được ghi nhận'],
            rows: [
              ['Meta', '16,5 triệu VND', '450'],
              ['TikTok', '5,1 triệu VND', '130'],
            ],
          },
          citations: [
            { sourceId: 'ads-7d', title: 'Truy vấn Ads đã cấp quyền (10/12 – 16/12)', excerpt: 'Meta: 5 tài khoản đã nhập · TikTok: 8 tài khoản đang đối soát.', href: '/ads' },
          ],
          suggestedActions: [
            { label: 'Mở báo cáo', route: '/ads', actionType: 'navigate' },
          ],
        },
      },
    ],
  },
];

/**
 * First-class W05 AI Workspace conversation & artifact surface (PDX-05).
 * Separated from AI Workforce Administration while linking directly to durable runs and proposals.
 */
export function AiWorkspaceConversationView({
  activeRunsCount,
  pendingProposalsCount,
  onOpenRuns,
  onOpenProposals,
}: {
  readonly activeRunsCount: number;
  readonly pendingProposalsCount: number;
  readonly onOpenRuns: () => void;
  readonly onOpenProposals: () => void;
}) {
  const { session } = useSession();
  const workspaceId = session.context?.workspaceId;
  const userId = session.context?.userId;

  const [threads, setThreads] = useState<readonly StoredCopilotThread[]>(SEED_THREADS);
  const [activeId, setActiveId] = useState<string>(SEED_THREADS[0].id);
  const [search, setSearch] = useState('');
  const [prompt, setPrompt] = useState('');
  const [contextScope, setContextScope] = useState<'Marketing' | 'Khách hàng' | 'Kho tri thức' | 'Vận hành'>('Marketing');
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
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

  useEffect(() => {
    const saved = loadCopilotState(workspaceId, userId);
    if (saved.threads.length > 0) {
      setThreads(saved.threads);
      setActiveId(saved.activeThreadId ?? saved.threads[0].id);
    }
  }, [workspaceId, userId]);

  const visibleThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(q) || t.contextLabel.toLowerCase().includes(q));
  }, [threads, search]);

  const activeThread = threads.find((t) => t.id === activeId) ?? visibleThreads[0] ?? null;

  function createNewThread() {
    const id = `thread-${Date.now()}`;
    const blank: StoredCopilotThread = {
      id,
      title: `Cuộc trò chuyện mới (${contextScope})`,
      contextLabel: contextScope,
      route: '/ai-center',
      updatedAt: new Date().toISOString(),
      turns: [],
    };
    const next = [blank, ...threads];
    setThreads(next);
    setActiveId(id);
    setPrompt('');
    setError('');
  }

  async function submitPrompt() {
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<StoredCopilotReply>('/v1/ai-center/copilot/ask', {
        method: 'POST',
        body: JSON.stringify({ question: trimmed, route: '/ai-center', threadId: activeThread?.id }),
        redirectOnForbidden: false,
      });
      const turn: StoredCopilotTurn = { question: trimmed, reply: res, askedAt: new Date().toISOString() };
      const targetId = activeThread?.id ?? res.threadId ?? `thread-${Date.now()}`;
      const existing = threads.find((t) => t.id === targetId);
      const updated: StoredCopilotThread = existing
        ? {
            ...existing,
            title: existing.turns.length === 0 ? (trimmed.length > 44 ? `${trimmed.slice(0, 44)}…` : trimmed) : existing.title,
            contextLabel: contextScope,
            updatedAt: turn.askedAt,
            turns: [...existing.turns, turn],
          }
        : {
            id: targetId,
            title: trimmed.length > 44 ? `${trimmed.slice(0, 44)}…` : trimmed,
            contextLabel: contextScope,
            route: '/ai-center',
            updatedAt: turn.askedAt,
            turns: [turn],
          };
      const nextThreads = [updated, ...threads.filter((t) => t.id !== targetId)];
      setThreads(nextThreads);
      setActiveId(targetId);
      saveCopilotState(workspaceId, userId, { activeThreadId: targetId, panelOpen: false, threads: nextThreads });
      setPrompt('');
    } catch (cause: any) {
      setError(cause?.message || 'Không thể gửi yêu cầu tới Trợ lý AI.');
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
          <ul className="space-y-1.5">
            {visibleThreads.map((t) => {
              const selected = activeThread?.id === t.id;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => { setActiveId(t.id); setMobileRailOpen(false); }}
                    className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                      selected
                        ? 'border-[#2457D6]/35 bg-[#EEF4FF] text-[#17233B]'
                        : 'border-transparent hover:bg-muted/40'
                    }`}
                  >
                    <p className="truncate text-xs font-semibold text-[#17233B]">{t.title}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {t.turns.length} lượt · {t.contextLabel}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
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
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5 shadow-xs lg:col-span-9">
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
                  onClick={() => setContextScope(scope)}
                  className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                    contextScope === scope ? 'bg-[#17233B] text-white' : 'bg-muted/50 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {scope}
                </button>
              ))}
            </div>
          </div>

          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{error}</p>}

          {!activeThread || activeThread.turns.length === 0 ? (
            <div className="grid min-h-56 place-items-center text-center">
              <div className="max-w-md space-y-2">
                <Sparkles className="mx-auto size-7 text-[#0D9488]" />
                <p className="text-sm font-semibold text-[#17233B]">Bắt đầu phiên làm việc với Trợ lý AI</p>
                <p className="text-xs text-muted-foreground">
                  Hỏi về hiệu suất quảng cáo, danh sách Lead cần ưu tiên, chính sách đã phê duyệt hoặc yêu cầu lập kế hoạch hành động có dẫn chứng.
                </p>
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
            disabled={busy}
            className="w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              Ngữ cảnh đang gắn: <strong>{contextScope}</strong> · Chỉ đọc & đề xuất (I-03)
            </span>
            <Button type="submit" size="sm" disabled={busy || prompt.trim().length < 2} className="h-9 px-4 text-xs">
              <Send className="mr-1.5 size-3.5" aria-hidden="true" />
              {busy ? 'Đang xử lý…' : 'Gửi yêu cầu'}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
