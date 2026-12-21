import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { NorthStartPermissionProvider, northStart, useSession } from '@/providers/north-start';
import { formatDateTimeVi } from '@/api/w4-types';
import type {
  AgentActionProposalRecord,
  AgentProposalReviewDecision,
  AgentProposalReviewResponse,
  AgentProposalsListResponse,
  AgentProposalStatus,
  ExecutedProposalWorkItemResponse,
} from '@/api/ai-center-types';
import { formatShortCode } from '@/design-system/terminology';
import { ProposalDetailAndAuditDrawer } from './ProposalDetailAndAuditDrawer';

function humanizeTemplateId(templateId: string): string {
  if (!templateId) return 'Đề xuất vận hành';
  const normalized = templateId.trim().toUpperCase();
  if (normalized.includes('INCOMPLETE_DATA_RECONCILIATION')) return 'Rà soát chất lượng & đối soát dữ liệu';
  if (normalized.includes('FOLLOW_UP') || normalized.includes('SLA')) return 'Nhắc chăm sóc & SLA';
  if (normalized.includes('REENGAGE')) return 'Tái tiếp cận khách hàng';
  return templateId;
}

type ProposalFilterValue = 'all' | 'pending_review' | 'approved' | 'executed' | 'rejected';

const STATUS_FILTERS: ReadonlyArray<readonly [ProposalFilterValue, string]> = [
  ['all', 'Tất cả'], ['pending_review', 'Chờ duyệt'], ['approved', 'Đã duyệt'], ['executed', 'Đã tạo WorkItem'], ['rejected', 'Đã từ chối'],
];

const PROPOSAL_STATUS_LABELS: Readonly<Record<AgentProposalStatus, string>> = {
  pending_review: 'Chờ duyệt', approved: 'Đã duyệt', executed: 'Đã tạo WorkItem', rejected: 'Đã từ chối', cancelled: 'Đã hủy',
};

const TARGET_LABELS: Readonly<Record<AgentActionProposalRecord['targetEntityType'], string>> = {
  lead: 'Lead', customer: 'Khách hàng', knowledge_document: 'Tài liệu KB', workspace: 'Không gian làm việc',
};

function targetHref(p: AgentActionProposalRecord): string | null {
  if (p.targetEntityType === 'lead') return `/leads/${encodeURIComponent(p.targetEntityId)}/show`;
  if (p.targetEntityType === 'customer') return `/customers/${encodeURIComponent(p.targetEntityId)}`;
  return p.targetEntityType === 'knowledge_document' ? '/knowledge' : null;
}

export interface AiCenterProposalInboxProps {
  readonly refreshSignal?: number;
  readonly onProposalChanged?: () => void;
}

/** Persistent AI & Automation ActionProposal Inbox (`AUT-T03` / `AG-06`), I-03 + optimistic locking. */
export function AiCenterProposalInbox({ refreshSignal = 0, onProposalChanged }: AiCenterProposalInboxProps) {
  const { session, generation } = useSession();
  const canReview = NorthStartPermissionProvider.canManage(session);
  const canExecute = NorthStartPermissionProvider.canIntake(session);

  const [statusFilter, setStatusFilter] = useState<ProposalFilterValue>('all');
  const [items, setItems] = useState<AgentActionProposalRecord[]>([]);
  const [loading, setLoading] = useState(canExecute);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [localRev, setLocalRev] = useState(0);
  const epochRef = useRef(0);

  useEffect(() => {
    if (!canExecute) {
      setItems([]);
      setLoading(false);
      return;
    }
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const qs = statusFilter === 'all' ? '' : `?status=${encodeURIComponent(statusFilter)}`;
    northStart
      .request<AgentProposalsListResponse>(`/v1/ai-center/proposals${qs}`, {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((resp) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setItems([...(resp.items ?? [])]);
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation || cause?.name === 'AbortError') return;
        setError(cause?.status === 403 ? 'Vai trò hiện tại không có quyền xem hộp thư đề xuất.' : cause?.message || 'Không thể tải danh sách đề xuất AI.');
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });
    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [canExecute, statusFilter, refreshSignal, localRev, generation]);

  async function submitReview(proposal: AgentActionProposalRecord, decision: AgentProposalReviewDecision) {
    if (busyId) return;
    const ticket = northStart.generation;
    setBusyId(`review:${proposal.id}`);
    setError('');
    setNotice('');
    try {
      const note = (reviewNotes[proposal.id] ?? '').trim();
      await northStart.request<AgentProposalReviewResponse>(
        `/v1/ai-center/proposals/${encodeURIComponent(proposal.id)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision, expectedVersion: proposal.version,
            reviewNote: note || (decision === 'approved' ? 'Phê duyệt đề xuất tại AI Center' : 'Từ chối đề xuất tại AI Center'),
          }),
          redirectOnForbidden: false,
        },
      );
      if (ticket !== northStart.generation) return;
      setNotice(decision === 'approved' ? `Đã phê duyệt đề xuất "${proposal.title}".` : `Đã từ chối đề xuất "${proposal.title}".`);
      setLocalRev((v) => v + 1);
      onProposalChanged?.();
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      if (cause?.status === 409) {
        setError('Đề xuất đã thay đổi phiên bản ở phiên khác (409). Đang tải lại.');
        setLocalRev((v) => v + 1);
      } else {
        setError(cause?.status === 403 ? 'Chỉ Admin/Manager được phê duyệt hoặc từ chối đề xuất.' : cause?.message || 'Không thể cập nhật quyết định duyệt.');
      }
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  async function executeWorkItem(proposal: AgentActionProposalRecord) {
    if (busyId) return;
    const ticket = northStart.generation;
    setBusyId(`exec:${proposal.id}`);
    setError('');
    setNotice('');
    try {
      const resp = await northStart.request<ExecutedProposalWorkItemResponse>(
        `/v1/ai-center/proposals/${encodeURIComponent(proposal.id)}/execute-work-item`,
        { method: 'POST', body: JSON.stringify({ expectedVersion: proposal.version }), redirectOnForbidden: false },
      );
      if (ticket !== northStart.generation) return;
      const workItemId = resp.workItem?.id ?? resp.proposal?.executedWorkItemId;
      setNotice(workItemId ? `Đã tạo WorkItem chính thức (${workItemId}) từ đề xuất đã duyệt.` : 'Đã tạo WorkItem chính thức.');
      setLocalRev((v) => v + 1);
      onProposalChanged?.();
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      if (cause?.status === 409) {
        setError('Phiên bản đề xuất đã thay đổi hoặc đã thực thi trước đó (409). Đang tải lại.');
        setLocalRev((v) => v + 1);
      } else {
        setError(cause?.status === 403 ? 'Bạn không có quyền tạo công việc cho hồ sơ Lead này.' : cause?.message || 'Không thể tạo công việc chính thức.');
      }
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  return (
    <Card data-testid="ai-center-proposal-inbox">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <ClipboardCheck className="size-4 text-teal-700" aria-hidden="true" />
            Hộp thư duyệt đề xuất AI &amp; Tự động hóa
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Mọi đề xuất đều lưu vết kiểm toán, kiểm tra phiên bản chống ghi đè và chỉ tạo công việc sau khi nhân sự phê duyệt.
          </p>
        </div>
        {canExecute && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Lọc trạng thái đề xuất">
              {STATUS_FILTERS.map(([val, label]) => (
                <Button
                  key={val}
                  type="button"
                  size="sm"
                  variant={statusFilter === val ? 'default' : 'outline'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setStatusFilter(val)}
                  data-testid={`proposal-filter-${val}`}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={loading || busyId !== null} onClick={() => setLocalRev((v) => v + 1)}>
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-3 text-xs" aria-busy={loading}>
        <ErrorNotice message={error} />
        {notice && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-950">{notice}</p>}
        {!canExecute ? (
          <EmptyState title="Vai trò Xem chỉ đọc không có quyền truy cập hộp thư đề xuất">
            Hộp thư duyệt đề xuất AI dành cho vai trò Kinh doanh, Quản lý và Quản trị viên trong phạm vi được phân công.
          </EmptyState>
        ) : loading ? (
          <p className="py-3 text-muted-foreground">Đang tải hộp thư đề xuất AI…</p>
        ) : items.length === 0 ? (
          <EmptyState title="Chưa có đề xuất nào trong bộ lọc hiện tại">
            Hãy chạy Trợ lý Tổng hợp Kinh doanh hoặc quy trình tự động để sinh đề xuất chờ nhân sự phê duyệt.
          </EmptyState>
        ) : (
          <ul className="space-y-2.5" data-testid="ai-center-proposals-list">
            {items.map((p) => {
              const href = targetHref(p);
              const canApproveReject = canReview && p.status === 'pending_review';
              const canConvert = p.status === 'approved' && p.proposalKind === 'follow_up_work_item' && p.targetEntityType === 'lead';
              return (
                <li key={p.id} className="rounded-lg border bg-background p-3 space-y-2" data-testid={`proposal-item-${p.id}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">{p.title}</span>
                        <Badge variant={p.status === 'pending_review' ? 'secondary' : 'outline'} className="text-[10px]">
                          {PROPOSAL_STATUS_LABELS[p.status]}
                        </Badge>
                        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">
                          <ShieldAlert className="mr-1 size-3" aria-hidden="true" /> Chỉ đề xuất · Không tự gửi
                        </Badge>
                      </div>
                      <p className="text-muted-foreground">{p.rationale}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {humanizeTemplateId(p.templateId)} · v{p.version} · Đối tượng: <span className="font-medium text-foreground">{TARGET_LABELS[p.targetEntityType]}</span> (
                        {href ? <Link to={href} className="font-mono text-primary hover:underline" title={p.targetEntityId}>{formatShortCode(p.targetEntityId)}</Link> : <span className="font-mono" title={p.targetEntityId}>{formatShortCode(p.targetEntityId)}</span>}
                        ) · {formatDateTimeVi(p.createdAt)}
                        {p.executedWorkItemId ? ` · WorkItem: ${formatShortCode(p.executedWorkItemId)}` : ''}
                      </p>
                      {p.reviewNote && (
                        <p className="rounded bg-muted/40 px-2 py-1 text-[11px] text-foreground">
                          Ghi chú duyệt ({p.reviewedBy ?? 'reviewer'}): {p.reviewNote}
                        </p>
                      )}
                    </div>
                    {canConvert && (
                      <Button type="button" size="sm" disabled={busyId !== null} onClick={() => void executeWorkItem(p)} data-testid={`proposal-execute-btn-${p.id}`}>
                        <CheckCircle2 className="mr-1.5 size-3.5" aria-hidden="true" /> Tạo WorkItem chính thức
                      </Button>
                    )}
                  </div>
                  {canApproveReject && (
                    <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                      <Input
                        className="h-8 flex-1 min-w-[200px] text-xs"
                        placeholder="Ghi chú phê duyệt hoặc từ chối (tùy chọn)..."
                        value={reviewNotes[p.id] ?? ''}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        data-testid={`proposal-review-note-${p.id}`}
                      />
                      <Button type="button" size="sm" disabled={busyId !== null} onClick={() => void submitReview(p, 'approved')} data-testid={`proposal-approve-btn-${p.id}`}>
                        <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Phê duyệt
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={busyId !== null} onClick={() => void submitReview(p, 'rejected')} data-testid={`proposal-reject-btn-${p.id}`}>
                        <XCircle className="mr-1 size-3.5 text-rose-700" aria-hidden="true" /> Từ chối
                      </Button>
                    </div>
                  )}
                  <ProposalDetailAndAuditDrawer
                    proposal={p}
                    canManage={canReview}
                    onMutated={(msg) => {
                      setNotice(msg);
                      setLocalRev((v) => v + 1);
                      onProposalChanged?.();
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
