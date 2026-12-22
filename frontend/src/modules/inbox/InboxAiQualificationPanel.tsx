import { useState } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, Link2, Sparkles, XCircle } from 'lucide-react';
import { northStart } from '@/providers/north-start';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatShortCode } from '@/design-system/terminology';

const INTENT_LABEL: Record<string, string> = {
  sales_inquiry: 'Tư vấn mua hàng',
  support: 'Hỗ trợ CSKH',
  order_follow_up: 'Theo dõi đơn hàng',
  repeat_inquiry: 'Khách quay lại / tái mua',
  spam: 'Spam / Rác',
  unknown: 'Chưa xác định',
};

interface ProposalEvidenceRef {
  readonly receiptId: string;
  readonly observedAt: string;
  readonly speaker: string;
  readonly excerpt: string;
}

interface ConversationQualificationProposal {
  readonly proposalId: string;
  readonly candidateId: string;
  readonly createdNewCandidate: boolean;
  readonly conversationId: string;
  readonly customerId: string | null;
  readonly intentClass: 'sales_inquiry' | 'support' | 'order_follow_up' | 'repeat_inquiry' | 'spam' | 'unknown';
  readonly proposedStage: 'Qualified' | 'Inquiry' | 'Support' | 'Needs Clarification';
  readonly productInterest: string | null;
  readonly confidence: number;
  readonly confidenceBand: 'high' | 'medium' | 'low';
  readonly purchaseIntentSignals: readonly string[];
  readonly serviceComplaintSignals: readonly string[];
  readonly unresolvedQuestions: readonly string[];
  readonly missingRequiredFields: readonly string[];
  readonly duplicateLeadIds: readonly string[];
  readonly evidenceRefs: readonly ProposalEvidenceRef[];
  readonly recommendedHumanAction: 'confirm_new_lead' | 'link_existing_lead' | 'route_support_case' | 'request_more_info' | 'dismiss';
}

interface DecisionResponse {
  readonly promotedLeadId: string | null;
  readonly candidate: { readonly id: string; readonly status: string };
}

const STAGE_LABEL: Record<ConversationQualificationProposal['proposedStage'], string> = {
  Qualified: 'Đủ điều kiện tư vấn',
  Inquiry: 'Quan tâm ban đầu',
  Support: 'Hỗ trợ / CSKH',
  'Needs Clarification': 'Cần hỏi thêm thông tin',
};

const BAND_LABEL: Record<ConversationQualificationProposal['confidenceBand'], string> = {
  high: 'Tín hiệu rõ',
  medium: 'Tín hiệu trung bình',
  low: 'Chưa chắc chắn',
};

export function InboxAiQualificationPanel({
  connectionId,
  conversationId,
  defaultDisplayName,
  onLeadChanged,
}: {
  readonly connectionId: string;
  readonly conversationId: string;
  readonly defaultDisplayName?: string | null;
  readonly onLeadChanged?: () => void;
}) {
  const [proposal, setProposal] = useState<ConversationQualificationProposal | null>(null);
  const [loading, setLoading] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [promotedLeadId, setPromotedLeadId] = useState<string | null>(null);

  const [editName, setEditName] = useState(defaultDisplayName ?? '');
  const [editIntent, setEditIntent] = useState<ConversationQualificationProposal['intentClass']>('sales_inquiry');
  const [editProduct, setEditProduct] = useState('');
  const [editReason, setEditReason] = useState('Nhân sự đã rà soát bằng chứng hội thoại');

  async function requestAnalysis() {
    setLoading(true);
    setError('');
    setNotice('');
    setPromotedLeadId(null);
    try {
      const res = await northStart.request<ConversationQualificationProposal>(
        '/v1/execution/candidates/propose-from-conversation',
        {
          method: 'POST',
          redirectOnForbidden: false,
          body: JSON.stringify({ connectionId, conversationId }),
        },
      );
      setProposal(res);
      setEditIntent(res.intentClass);
      setEditProduct(res.productInterest ?? '');
      setEditName(defaultDisplayName?.trim() || (res.productInterest ? `Khách quan tâm ${res.productInterest}` : 'Khách tiềm năng từ hội thoại'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể phân tích hội thoại lúc này.');
    } finally {
      setLoading(false);
    }
  }

  async function submitDecision(status: 'confirmed_new_lead' | 'linked_existing_lead' | 'deferred_revisit' | 'rejected_unqualified', linkId?: string) {
    if (!proposal) return;
    setDeciding(true);
    setError('');
    try {
      const res = await northStart.request<DecisionResponse>(
        `/v1/execution/candidates/${encodeURIComponent(proposal.candidateId)}/decision`,
        {
          method: 'POST',
          redirectOnForbidden: false,
          body: JSON.stringify({
            status,
            dispositionReason: editReason.trim() || 'Đã rà soát đề xuất sơ loại',
            intentClass: editIntent,
            productCode: editProduct.trim() || null,
            ...(status === 'confirmed_new_lead' ? { displayName: editName.trim() || 'Khách tiềm năng từ hội thoại' } : {}),
            ...(status === 'linked_existing_lead' && linkId ? { promotedLeadId: linkId } : {}),
          }),
        },
      );
      if (res.promotedLeadId) {
        setPromotedLeadId(res.promotedLeadId);
        setNotice(status === 'confirmed_new_lead'
          ? 'Đã tạo Lead chuẩn kèm bàn giao & công việc theo dõi SLA (4 giờ).'
          : 'Đã liên kết hội thoại với Lead hiện có.');
      } else {
        setNotice(status === 'deferred_revisit' ? 'Đã hoãn ứng viên để theo dõi sau.' : 'Đã bỏ qua đề xuất (không tạo Lead).');
      }
      onLeadChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể ghi nhận quyết định sơ loại.');
    } finally {
      setDeciding(false);
    }
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-border/80 bg-card p-3 text-xs" data-testid="inbox-ai-qualification-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[#18273A]">
          <Sparkles className="size-3.5 text-[#146760]" aria-hidden="true" />
          <span>Sơ loại hội thoại &amp; đề xuất Lead (chỉ nháp)</span>
        </div>
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={loading} onClick={() => void requestAnalysis()} data-testid="inbox-ai-qualify-btn">
          {loading ? 'Đang phân tích…' : proposal ? 'Phân tích lại' : 'Phân tích AI'}
        </Button>
      </div>

      {error && <p role="alert" className="rounded bg-[#FDE9E7] px-2.5 py-1.5 text-[#A52B28]">{error}</p>}
      {notice && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#E8F6F0] px-2.5 py-1.5 text-[#115E59]">
          <span>{notice}</span>
          {promotedLeadId && (
            <Link to={`/leads/${promotedLeadId}`} className="font-semibold underline" data-testid="inbox-qual-promoted-lead-link">
              Mở Lead {formatShortCode(promotedLeadId)} →
            </Link>
          )}
        </div>
      )}

      {proposal && (
        <div className="space-y-2.5 border-t border-border/60 pt-2.5" data-testid="inbox-ai-qualify-result">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{INTENT_LABEL[proposal.intentClass] ?? proposal.intentClass}</Badge>
            <Badge variant="secondary">{STAGE_LABEL[proposal.proposedStage]}</Badge>
            {proposal.productInterest && <Badge variant="secondary">Sản phẩm: {proposal.productInterest}</Badge>}
            <Badge variant="outline" title="Chỉ số định tính theo quy tắc bằng chứng, chưa hiệu chuẩn xác suất thống kê">
              {BAND_LABEL[proposal.confidenceBand]}
            </Badge>
          </div>

          {proposal.duplicateLeadIds.length > 0 && (
            <div className="rounded bg-[#FFF8E6] px-2.5 py-1.5 text-[#8A5A00]">
              Đã có Lead liên quan:{' '}
              {proposal.duplicateLeadIds.map((lid) => (
                <Link key={lid} to={`/leads/${lid}`} className="mr-2 font-semibold underline">{formatShortCode(lid)}</Link>
              ))}
            </div>
          )}

          {proposal.missingRequiredFields.length > 0 && (
            <p className="text-[11px] text-[#8A5A00]">Thiếu thông tin: {proposal.missingRequiredFields.join(', ')}</p>
          )}

          {proposal.evidenceRefs.length > 0 && (
            <details className="rounded bg-[#F4F7FB] px-2.5 py-1.5">
              <summary className="cursor-pointer font-medium text-[#18273A]">Bằng chứng hội thoại ({proposal.evidenceRefs.length} tin nhắn)</summary>
              <ul className="mt-1.5 space-y-1 text-[11px] text-[#52657A]">
                {proposal.evidenceRefs.slice(0, 4).map((e) => (
                  <li key={e.receiptId} className="border-l-2 border-[#146760]/40 pl-2">
                    <span className="font-medium text-[#18273A]">{e.speaker}:</span> {e.excerpt}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="grid gap-2 sm:grid-cols-3">
            <Input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Tên hiển thị Lead" aria-label="Tên hiển thị Lead" className="h-7 text-xs" />
            <select value={editIntent} onChange={(e) => setEditIntent(e.target.value as ConversationQualificationProposal['intentClass'])} aria-label="Phân loại nhu cầu" className="h-7 rounded-md border bg-background px-2 text-xs">
              <option value="sales_inquiry">Tư vấn mua hàng</option>
              <option value="repeat_inquiry">Tái mua</option>
              <option value="order_follow_up">Theo dõi đơn</option>
              <option value="support">Hỗ trợ CSKH</option>
              <option value="unknown">Chưa rõ</option>
            </select>
            <Input value={editProduct} onChange={(e) => setEditProduct(e.target.value)} placeholder="Mã sản phẩm/khóa học" aria-label="Mã sản phẩm" className="h-7 text-xs" />
          </div>
          <Input value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="Lý do rà soát / ghi chú bàn giao" aria-label="Lý do quyết định" className="h-7 text-xs" />

          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="sm" className="h-7 text-xs" disabled={deciding || Boolean(promotedLeadId)} onClick={() => void submitDecision('confirmed_new_lead')} data-testid="inbox-qual-confirm-lead-btn">
              <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Xác nhận &amp; Tạo Lead
            </Button>
            {proposal.duplicateLeadIds[0] && (
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={deciding || Boolean(promotedLeadId)} onClick={() => void submitDecision('linked_existing_lead', proposal.duplicateLeadIds[0])} data-testid="inbox-qual-link-lead-btn">
                <Link2 className="mr-1 size-3.5" aria-hidden="true" /> Liên kết Lead có sẵn
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={deciding || Boolean(promotedLeadId)} onClick={() => void submitDecision('deferred_revisit')}>
              Hoãn xem lại
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs text-[#A52B28]" disabled={deciding || Boolean(promotedLeadId)} onClick={() => void submitDecision('rejected_unqualified')} data-testid="inbox-qual-dismiss-btn">
              <XCircle className="mr-1 size-3.5" aria-hidden="true" /> Bỏ qua
            </Button>
          </div>
          <p className="text-[10px] text-[#52657A]">
            Hội thoại không tự động tạo Lead. Đề xuất AI chỉ mang tính tham khảo theo bằng chứng gốc và cần nhân sự xác nhận.
          </p>
        </div>
      )}
    </div>
  );
}
