import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Copy, ExternalLink, ShieldAlert, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { CopilotCorrectionSection } from './CopilotCorrectionSection';
import type {
  CopilotAnalysisResponse,
  CopilotDraftStatus,
  CopilotGenerationMode,
  CopilotNeedField,
  CopilotObjectionKind,
  CopilotProfileFamily,
  EpistemicStatus,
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

const EDUCATION_NEED_LABELS: Readonly<Record<CopilotNeedField, string>> = {
  courseInterest: 'Khóa học quan tâm',
  levelSignal: 'Trình độ hiện tại',
  schedulePreference: 'Khung giờ mong muốn',
  goalSignal: 'Mục tiêu học tập',
  phoneMentioned: 'Số điện thoại nhắc tới',
};

const GENERIC_NEED_LABELS: Readonly<Record<CopilotNeedField, string>> = {
  courseInterest: 'Sản phẩm / Dịch vụ quan tâm',
  levelSignal: 'Hiện trạng / Quy mô nhu cầu',
  schedulePreference: 'Khung thời gian triển khai',
  goalSignal: 'Mục tiêu kinh doanh',
  phoneMentioned: 'Số điện thoại nhắc tới',
};

const EDUCATION_OBJECTION_LABELS: Readonly<Record<CopilotObjectionKind, string>> = {
  tuition: 'Rào cản học phí / ưu đãi',
  schedule: 'Rào cản lịch học / thời gian',
  distance_or_online: 'Rào cản khoảng cách / hình thức học',
};

const GENERIC_OBJECTION_LABELS: Readonly<Record<CopilotObjectionKind, string>> = {
  tuition: 'Rào cản ngân sách / báo giá',
  schedule: 'Rào cản tiến độ / thời gian',
  distance_or_online: 'Rào cản hình thức triển khai / địa điểm',
};

const EDUCATION_QUAL_LABELS: ReadonlyArray<readonly [keyof CopilotAnalysisResponse['suggestedQualification']['fields'], string]> = [
  ['current_level', 'Trình độ hiện tại'],
  ['target_course', 'Khóa học mục tiêu'],
  ['learning_goal', 'Mục tiêu học tập'],
  ['preferred_schedule', 'Lịch học ưu tiên'],
];

const GENERIC_QUAL_LABELS: ReadonlyArray<readonly [keyof CopilotAnalysisResponse['suggestedQualification']['fields'], string]> = [
  ['current_level', 'Hiện trạng / Quy mô'],
  ['target_course', 'Sản phẩm / Dịch vụ mục tiêu'],
  ['learning_goal', 'Mục tiêu thương mại'],
  ['preferred_schedule', 'Thời gian triển khai ưu tiên'],
];

const DRAFT_STATUS_LABELS: Readonly<Record<CopilotDraftStatus, string>> = {
  DRAFT_AVAILABLE: 'Nháp từ Kho tri thức',
  NO_SUPPORTED_KNOWLEDGE: 'Chưa có tài liệu KB khớp',
  INSUFFICIENT_CONTEXT: 'Chưa đủ ngữ cảnh hội thoại',
};

const GENERATION_MODE_LABELS: Readonly<Record<CopilotGenerationMode, string>> = {
  DETERMINISTIC_RULES: 'Quy tắc xác định + Kho tri thức (Model tắt — không dùng LLM)',
  MODEL_ASSISTED_TEST_DOUBLE: 'Mô hình kiểm thử cục bộ (Test Double — không gọi vendor)',
  MODEL_ASSISTED: 'Mô hình AI hỗ trợ (I-03 Draft-only)',
};

const EPISTEMIC_BADGE_CLASSES: Readonly<Record<EpistemicStatus, string>> = {
  Confirmed: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  Inferred: 'border-amber-300 bg-amber-50 text-amber-900',
  Unknown: 'border-slate-300 bg-slate-100 text-slate-700',
};

function epistemicBadgeClass(status: EpistemicStatus): string {
  return EPISTEMIC_BADGE_CLASSES[status] ?? EPISTEMIC_BADGE_CLASSES.Unknown;
}

function emptyDraftNotice(status: CopilotDraftStatus): string {
  if (status === 'NO_SUPPORTED_KNOWLEDGE') {
    return 'Chưa có tài liệu Kho tri thức đã phê duyệt khớp ngữ cảnh để tạo nháp phản hồi.';
  }
  if (status === 'INSUFFICIENT_CONTEXT') {
    return 'Chưa đủ ngữ cảnh tin nhắn từ khách hàng (hoặc lịch sử bị cắt bớt) để tạo nháp phản hồi.';
  }
  return 'Chưa có nháp phản hồi (thiếu tài liệu Kho tri thức hoặc ngữ cảnh phù hợp).';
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
    if (props.mode === 'conversation' && (!props.pageId || !props.pageId.trim())) {
      setError('Thiếu mã Trang (pageId) để chạy phân tích hội thoại.');
      return;
    }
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
          pageId: props.pageId,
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

  const extractedNeeds = analysis?.extractedNeeds ?? [];
  const objections = analysis?.objections ?? [];
  const sources = analysis?.sources ?? [];
  const draftText = analysis?.replyDraft ?? '';
  const profileFamily: CopilotProfileFamily = analysis?.profileFamily ?? 'generic';
  const needFieldLabels = profileFamily === 'education' ? EDUCATION_NEED_LABELS : GENERIC_NEED_LABELS;
  const objectionLabels = profileFamily === 'education' ? EDUCATION_OBJECTION_LABELS : GENERIC_OBJECTION_LABELS;
  const qualificationFieldLabels = profileFamily === 'education' ? EDUCATION_QUAL_LABELS : GENERIC_QUAL_LABELS;
  const qualificationFields = analysis?.suggestedQualification?.fields;
  const missingQualificationFields = qualificationFields
    ? qualificationFieldLabels.filter(([key]) => !qualificationFields[key]).map(([, label]) => label)
    : [];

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
            <Badge
              variant="outline"
              className="border-slate-300 bg-slate-50 text-slate-700"
              data-testid="copilot-generation-mode-badge"
            >
              {GENERATION_MODE_LABELS[analysis?.generationMode ?? 'DETERMINISTIC_RULES']}
            </Badge>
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
                <h4 className="text-xs font-semibold text-foreground">
                  Tóm tắt &amp; Trích xuất nhu cầu / Rào cản
                </h4>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {analysis.speakerBreakdown.total} bản ghi ({analysis.speakerBreakdown.customer} khách · {analysis.speakerBreakdown.staff} tư vấn) · {String(analysis.completeness) === 'COMPLETE' ? 'Lịch sử đầy đủ' : 'Chưa xác nhận toàn bộ'}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                {analysis.summary || 'Chưa đủ ngữ cảnh hội thoại để tóm tắt.'}
              </p>

              {extractedNeeds.length > 0 && (
                <ul className="mt-3 space-y-2" data-testid="copilot-extracted-needs">
                  {extractedNeeds.map((need) => (
                    <li key={need.field} className="rounded-md border bg-background p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">Nhu cầu · {needFieldLabels[need.field]}</span>
                        <Badge variant="outline" className={epistemicBadgeClass(need.evidenceTier)}>
                          {need.evidenceTier}
                        </Badge>
                      </div>
                      <p className="mt-1 text-foreground">{need.value ?? 'Chưa ghi nhận tín hiệu rõ ràng'}</p>
                      {(need.excerpt || need.receiptId) && (
                        <div className="mt-1.5 rounded border border-teal-200/70 bg-teal-50/40 px-2.5 py-1.5 text-[11px] italic text-muted-foreground">
                          Trích dẫn: {need.excerpt ? `“${need.excerpt}”` : 'Không có trích đoạn'}
                          {need.receiptId && (
                            <details className="mt-1 not-italic text-[10px]">
                              <summary className="cursor-pointer font-medium hover:text-foreground">Mã đối chiếu bằng chứng</summary>
                              <span className="font-mono">{need.receiptId}</span>
                            </details>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {objections.length > 0 ? (
                <ul className="mt-2.5 space-y-2" data-testid="copilot-objections">
                  {objections.map((obj, idx) => (
                    <li key={`${obj.kind}-${idx}`} className="rounded-md border border-amber-200 bg-background p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">Rào cản · {objectionLabels[obj.kind]}</span>
                        <Badge variant="outline" className={epistemicBadgeClass(obj.evidenceTier)}>
                          {obj.evidenceTier}
                        </Badge>
                      </div>
                      <div className="mt-1.5 rounded border border-amber-200/80 bg-amber-50/40 px-2.5 py-1.5 text-[11px] italic text-muted-foreground">
                        Trích dẫn: “{obj.excerpt}”
                        {obj.receiptId && (
                          <details className="mt-1 not-italic text-[10px]">
                            <summary className="cursor-pointer font-medium hover:text-foreground">Mã đối chiếu bằng chứng</summary>
                            <span className="font-mono">{obj.receiptId}</span>
                          </details>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">Chưa ghi nhận rào cản rõ ràng từ hội thoại.</p>
              )}
            </section>

            {/* Tier 2: Next Best Action & Advisory Qualification */}
            <section className="rounded-lg border border-teal-200 bg-teal-50/40 p-3.5" data-testid="copilot-tier-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-teal-950">
                  Đề xuất bước tiếp theo &amp; Sơ loại
                </h4>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">
                    Chỉ gợi ý · Không tự ghi
                  </Badge>
                </div>
              </div>
              <div className="mt-2 space-y-2 text-xs">
                <p className="text-sm font-semibold text-teal-950" title={analysis.nextBestAction.actionCode}>{analysis.nextBestAction.label}</p>
                <p className="text-muted-foreground">{analysis.nextBestAction.rationale}</p>

                {qualificationFields && (
                  <dl className="grid gap-2 pt-1 sm:grid-cols-2" data-testid="copilot-suggested-qualification">
                    {qualificationFieldLabels.map(([key, label]) => (
                      <div key={key} className="rounded-md border bg-white/80 px-2.5 py-1.5">
                        <dt className="text-[11px] text-muted-foreground">{label}</dt>
                        <dd className="font-medium text-foreground">{qualificationFields[key] ?? 'Chưa xác định'}</dd>
                      </div>
                    ))}
                  </dl>
                )}

                {missingQualificationFields.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="font-medium text-muted-foreground">Cần làm rõ:</span>
                    {missingQualificationFields.map((label) => (
                      <Badge key={label} variant="secondary">{label}</Badge>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Tier 3: Reply Draft & Handoff Brief grounded in Real KB */}
            <section className="rounded-lg border p-3.5" data-testid="copilot-tier-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-xs font-semibold text-foreground">
                    Nháp phản hồi &amp; Tóm tắt bàn giao từ Kho tri thức
                  </h4>
                  <Badge variant="outline" className="text-[10px]" data-testid="copilot-draft-status">
                    {DRAFT_STATUS_LABELS[analysis.draftStatus]}
                  </Badge>
                </div>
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

              {analysis.modelFallbackCode && (
                <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950" data-testid="copilot-fallback-notice">
                  Chế độ dự phòng xác định đang hoạt động (mã: <span className="font-mono">{analysis.modelFallbackCode}</span>) — không có lệnh gọi mô hình ngoài được áp dụng.
                </p>
              )}

              <div className="mt-2.5 rounded-md border bg-muted/30 p-3 text-sm leading-6 whitespace-pre-wrap">
                {draftText || emptyDraftNotice(analysis.draftStatus)}
              </div>

              {props.mode === 'lead' && (
                <CopilotCorrectionSection
                  leadId={props.leadId}
                  originalDraft={draftText}
                  generationMode={analysis.generationMode ?? 'DETERMINISTIC_RULES'}
                  sourceDocumentIds={sources.map((src) => src.documentId)}
                />
              )}

              {analysis.handoffBrief && (
                <div className="mt-3 rounded-md border bg-slate-50 p-3 text-xs">
                  <p className="font-semibold text-foreground">Bản tóm tắt bàn giao (Handoff Brief)</p>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{analysis.handoffBrief}</p>
                </div>
              )}

              <div className="mt-3 border-t pt-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <BookOpen className="size-3.5" />
                  Nguồn trích dẫn từ Kho tri thức ({sources.length})
                </p>
                {sources.length > 0 ? (
                  <ul className="mt-2 space-y-1.5" data-testid="copilot-kb-sources">
                    {sources.map((src) => (
                      <li key={`${src.documentId}:${src.revisionNumber}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">
                            {src.title}{' '}
                            <span className="font-normal text-muted-foreground">· Phiên bản {src.revisionNumber}</span>
                          </p>
                          {src.excerpt && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{src.excerpt}</p>
                          )}
                        </div>
                        <Link
                          to={`/knowledge?document=${encodeURIComponent(src.documentId)}`}
                          className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
                        >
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
