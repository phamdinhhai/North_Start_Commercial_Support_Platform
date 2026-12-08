import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Copy, ExternalLink, ShieldAlert, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type CopilotAnalysisResponse,
  type CopilotExtractedItem,
  type CopilotKnowledgeSource,
} from '@/api/w4-types';

export type AiCopilotPanelProps =
  | {
      readonly mode: 'conversation';
      readonly connectionId: string;
      readonly conversationId: string;
      readonly pageId?: string | null;
      readonly provider?: string | null;
    }
  | {
      readonly mode: 'lead';
      readonly leadId: string;
    };

function normalizeEpistemic(item: CopilotExtractedItem): 'Confirmed' | 'Inferred' | 'Unknown' {
  const raw = String(item.epistemicStatus ?? item.certainty ?? item.status ?? 'Unknown').toLowerCase();
  if (raw === 'confirmed' || raw === 'verified') return 'Confirmed';
  if (raw === 'inferred' || raw === 'estimated' || raw === 'suggested') return 'Inferred';
  return 'Unknown';
}

function epistemicBadgeClass(status: 'Confirmed' | 'Inferred' | 'Unknown'): string {
  if (status === 'Confirmed') return 'border-emerald-300 bg-emerald-50 text-emerald-900';
  if (status === 'Inferred') return 'border-amber-300 bg-amber-50 text-amber-900';
  return 'border-slate-300 bg-slate-100 text-slate-700';
}

function extractCitationText(item: CopilotExtractedItem): string | null {
  if (item.excerpt?.trim()) return item.excerpt.trim();
  if (typeof item.citation === 'string' && item.citation.trim()) return item.citation.trim();
  if (item.citation && typeof item.citation === 'object') {
    const parts = [item.citation.excerpt, item.citation.source, item.citation.receiptId]
      .filter((v): v is string => Boolean(v && v.trim()));
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  return null;
}

function collectTier1Items(data: CopilotAnalysisResponse): CopilotExtractedItem[] {
  const merged: CopilotExtractedItem[] = [];
  for (const item of data.extractedFacts ?? []) merged.push(item);
  for (const item of data.needs ?? []) merged.push({ ...item, category: item.category ?? 'Nhu cầu' });
  for (const item of data.objections ?? []) merged.push({ ...item, category: item.category ?? 'Rào cản' });
  return merged;
}

function collectSources(data: CopilotAnalysisResponse): CopilotKnowledgeSource[] {
  const byKey = new Map<string, CopilotKnowledgeSource>();
  const draftSources = typeof data.replyDraft === 'object' && data.replyDraft ? (data.replyDraft.sources ?? []) : [];
  for (const src of [...(data.sources ?? []), ...draftSources]) {
    const key = src.documentId ?? src.id ?? src.title;
    if (!byKey.has(key)) byKey.set(key, src);
  }
  return Array.from(byKey.values());
}

function extractReplyDraftText(data: CopilotAnalysisResponse): string {
  if (typeof data.replyDraft === 'string') return data.replyDraft;
  return data.replyDraft?.text ?? data.replyDraft?.content ?? data.replyDraft?.body ?? '';
}

export function AiCopilotPanel(props: AiCopilotPanelProps) {
  const { session, generation } = useSession();
  const canUse = NorthStartPermissionProvider.canIntake(session);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState<CopilotAnalysisResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const epochRef = useRef(0);

  const scopeKey = props.mode === 'conversation'
    ? `conversation:${props.connectionId}:${props.conversationId}:${props.pageId ?? ''}:${props.provider ?? ''}`
    : `lead:${props.leadId}`;

  useEffect(() => {
    epochRef.current += 1;
    setLoading(false);
    setError('');
    setAnalysis(null);
    setCopied(false);
  }, [scopeKey, generation]);

  if (!canUse) return null;

  async function analyze() {
    if (loading) return;
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setLoading(true);
    setError('');
    setCopied(false);

    const endpoint = props.mode === 'conversation'
      ? '/v1/copilot/analyze-conversation'
      : '/v1/copilot/analyze-lead';
    const body = props.mode === 'conversation'
      ? {
          connectionId: props.connectionId,
          conversationId: props.conversationId,
          ...(props.pageId ? { pageId: props.pageId } : {}),
          ...(props.provider ? { provider: props.provider } : {}),
        }
      : { leadId: props.leadId };

    try {
      const response = await northStart.request<CopilotAnalysisResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setAnalysis(response);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setAnalysis(null);
      setError(
        cause?.status === 403
          ? 'Bạn không có quyền chạy AI Sales Copilot trong phạm vi này.'
          : cause?.status === 404
            ? 'Dịch vụ AI Sales Copilot chưa được bật trên máy chủ.'
            : cause?.message || 'Không thể phân tích AI Sales Copilot. Hãy thử lại.',
      );
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) {
        setLoading(false);
      }
    }
  }

  async function copyDraft(text: string) {
    if (!text) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      }
    } catch {
      setCopied(false);
    }
  }

  const tier1Items = analysis ? collectTier1Items(analysis) : [];
  const sources = analysis ? collectSources(analysis) : [];
  const draftText = analysis ? extractReplyDraftText(analysis) : '';
  const nba = analysis?.nextBestAction;
  const nbaAction = typeof nba === 'string' ? nba : nba?.action ?? '';
  const nbaTitle = typeof nba === 'object' && nba ? nba.title : undefined;
  const nbaRationale = typeof nba === 'object' && nba ? nba.rationale : undefined;
  const handoff = analysis?.handoffBrief;

  return (
    <Card className="mt-5 border-teal-200/80" data-testid="ai-copilot-panel">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="size-4 text-teal-700" aria-hidden="true" />
            AI Sales Copilot · Trợ lý tư vấn 4 tầng
          </CardTitle>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-950" data-testid="copilot-i03-badge">
              <ShieldAlert className="mr-1 size-3" aria-hidden="true" />
              Chỉ tạo nháp — cần nhân sự xem xét, không tự gửi
            </Badge>
            <Badge variant="outline">I-03 · Draft-only</Badge>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => void analyze()}
          disabled={loading}
          aria-busy={loading}
          data-testid="copilot-analyze-button"
        >
          <Sparkles className="mr-1.5 size-4" aria-hidden="true" />
          {loading ? 'Đang phân tích…' : 'Phân tích & Gợi ý trả lời (AI Copilot)'}
        </Button>
      </CardHeader>

      <CardContent className="space-y-4 text-sm" aria-busy={loading}>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {copied
            ? 'Đã sao chép nháp phản hồi vào bộ nhớ tạm.'
            : loading
              ? 'Đang phân tích bằng AI Sales Copilot…'
              : analysis
                ? 'Đã hoàn tất phân tích AI Sales Copilot.'
                : ''}
        </div>
        <ErrorNotice message={error} />

        {!analysis && !loading && !error && (
          <p className="text-xs leading-5 text-muted-foreground">
            Nhấn nút phân tích để tổng hợp nhu cầu/rào cản có trích dẫn, đề xuất bước tiếp theo và tạo nháp trả lời dựa trên Kho tri thức đã phê duyệt. AI không bao giờ tự gửi tin nhắn hay thay đổi trạng thái Lead.
          </p>
        )}

        {analysis && (
          <div className="space-y-4" data-testid="copilot-analysis-result">
            {/* Tier 1: Summary & Needs/Objections Extraction */}
            <section className="rounded-lg border bg-muted/20 p-3.5" data-testid="copilot-tier-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Tầng 1 · Tóm tắt & Trích xuất nhu cầu / Rào cản
                </h4>
                <span className="text-[11px] text-muted-foreground">
                  {analysis.generatedAt ? `Phân tích lúc ${formatDateTimeVi(analysis.generatedAt)}` : 'Chỉ đọc · Có trích dẫn'}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                {analysis.summary || 'UNKNOWN — Chưa đủ ngữ cảnh hội thoại để tóm tắt.'}
              </p>
              {tier1Items.length > 0 ? (
                <ul className="mt-3 space-y-2">
                  {tier1Items.map((item, idx) => {
                    const status = normalizeEpistemic(item);
                    const citation = extractCitationText(item);
                    return (
                      <li key={`${item.key ?? item.label ?? 'fact'}-${idx}`} className="rounded-md border bg-background p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">
                            {item.category ? `[${item.category}] ` : ''}
                            {item.label ?? item.key ?? 'Thông tin trích xuất'}
                          </span>
                          <Badge variant="outline" className={epistemicBadgeClass(status)}>
                            {status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-foreground">{item.value}</p>
                        {citation && (
                          <p className="mt-1.5 border-l-2 border-teal-300 pl-2 text-[11px] italic text-muted-foreground">
                            Trích dẫn: “{citation}”
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  Chưa có nhu cầu hoặc rào cản được trích xuất (trạng thái: Unknown).
                </p>
              )}
            </section>

            {/* Tier 2: Next Best Action & Qualification */}
            <section className="rounded-lg border border-teal-200 bg-teal-50/40 p-3.5" data-testid="copilot-tier-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-teal-950">
                  Tầng 2 · Đề xuất Next Best Action & Qualification
                </h4>
                {analysis.qualification?.status && (
                  <Badge variant="outline" className="border-teal-300 bg-white text-teal-900">
                    Qualification: {analysis.qualification.status}
                  </Badge>
                )}
              </div>
              <div className="mt-2 space-y-2 text-xs">
                {nbaTitle && <p className="font-semibold text-teal-950">{nbaTitle}</p>}
                <p className="text-sm font-medium text-foreground">
                  {nbaAction || 'UNKNOWN — Cần nhân sự xác minh thêm thông tin trước khi hành động.'}
                </p>
                {nbaRationale && <p className="text-muted-foreground">{nbaRationale}</p>}
                {analysis.qualification?.summary && (
                  <p className="text-muted-foreground">{analysis.qualification.summary}</p>
                )}
                {analysis.qualification?.missingFields && analysis.qualification.missingFields.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="font-medium text-muted-foreground">Cần làm rõ:</span>
                    {analysis.qualification.missingFields.map(field => (
                      <Badge key={field} variant="secondary">{field}</Badge>
                    ))}
                  </div>
                )}
                {analysis.qualification?.suggestedQuestions && analysis.qualification.suggestedQuestions.length > 0 && (
                  <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                    {analysis.qualification.suggestedQuestions.map((q, i) => <li key={i}>{q}</li>)}
                  </ul>
                )}
              </div>
            </section>

            {/* Tier 3: Reply Draft & Handoff Brief grounded in Real KB */}
            <section className="rounded-lg border p-3.5" data-testid="copilot-tier-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Tầng 3 · Nháp phản hồi & Bản tóm tắt bàn giao từ Kho tri thức thật
                </h4>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!draftText}
                  aria-label="Sao chép nháp phản hồi từ AI Copilot"
                  onClick={() => void copyDraft(draftText)}
                  data-testid="copilot-copy-draft-button"
                >
                  {copied ? <Check className="mr-1.5 size-3.5 text-emerald-700" aria-hidden="true" /> : <Copy className="mr-1.5 size-3.5" aria-hidden="true" />}
                  {copied ? 'Đã sao chép nháp' : 'Sao chép nháp'}
                </Button>
              </div>

              <div className="mt-2.5 rounded-md border bg-muted/30 p-3 text-sm leading-6 whitespace-pre-wrap">
                {draftText || 'Chưa có nháp phản hồi (thiếu tài liệu Kho tri thức hoặc ngữ cảnh phù hợp).'}
              </div>

              {handoff && (
                <div className="mt-3 rounded-md border bg-slate-50 p-3 text-xs">
                  <p className="font-semibold text-foreground">Bản tóm tắt bàn giao (Handoff Brief)</p>
                  {typeof handoff === 'string' ? (
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{handoff}</p>
                  ) : (
                    <div className="mt-1 space-y-1 text-muted-foreground">
                      {handoff.summary && <p>{handoff.summary}</p>}
                      {handoff.context && <p>Ngữ cảnh: {handoff.context}</p>}
                      {handoff.proposedAction && <p>Đề xuất tiếp theo: {handoff.proposedAction}</p>}
                    </div>
                  )}
                </div>
              )}

              <div className="mt-3 border-t pt-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <BookOpen className="size-3.5" />
                  Nguồn trích dẫn từ Kho tri thức ({sources.length})
                </p>
                {sources.length > 0 ? (
                  <ul className="mt-2 space-y-1.5" data-testid="copilot-kb-sources">
                    {sources.map((src, idx) => (
                      <li key={src.documentId ?? src.id ?? `${src.title}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">{src.title}</p>
                          {(src.snippet ?? src.excerpt) && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                              {src.snippet ?? src.excerpt}
                            </p>
                          )}
                        </div>
                        <Link to="/knowledge" className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline">
                          Xem Kho tri thức <ExternalLink className="size-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Chưa có tài liệu Kho tri thức khớp ngữ cảnh.{' '}
                    <Link to="/knowledge" className="text-primary hover:underline">Mở Kho tri thức</Link>
                  </p>
                )}
              </div>
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
