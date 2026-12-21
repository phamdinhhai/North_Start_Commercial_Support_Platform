import { useState, type FormEvent } from 'react';
import { CheckCircle2, HelpCircle, RotateCcw, ShieldAlert, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatShortCode } from '@/design-system/terminology';
import { labelEntity } from '@/modules/operations/business-labels';
import { resolveAssigneeDisplayName } from '@/modules/crm/assignee-display';
import { useAssigneeDirectory } from '@/modules/crm/use-assignee-directory';
import { northStart, useSession } from '@/providers/north-start';
import type { BusinessApprovalItem } from '@/api/governance-commercial-types';

const STATUS_META: Record<BusinessApprovalItem['status'], { label: string; tone: 'neutral' | 'info' | 'warning' | 'danger' | 'success' }> = {
  pending: { label: 'Chờ phê duyệt', tone: 'warning' },
  approved: { label: 'Đã phê duyệt', tone: 'success' },
  rejected: { label: 'Từ chối', tone: 'danger' },
  returned_for_info: { label: 'Trả về bổ sung', tone: 'info' },
  pending_clarification: { label: 'Chờ làm rõ', tone: 'info' },
  stale: { label: 'Hết hiệu lực', tone: 'neutral' },
  cancelled: { label: 'Đã hủy', tone: 'neutral' },
};

const APPROVAL_KIND_LABELS: Record<string, string> = {
  discount_exception: 'Ngoại lệ chiết khấu',
  outcome_correction: 'Điều chỉnh kết quả thương mại',
  lead_reclaim_transfer: 'Thu hồi / chuyển nhượng Lead',
  identity_merge_split: 'Liên kết / tách định danh',
  workflow_step: 'Bước duyệt quy trình',
  agent_proposal: 'Đề xuất AI cần duyệt',
};

export function BusinessApprovalsTab() {
  const { session } = useSession();
  const assigneeDirectory = useAssigneeDirectory();
  const currentUserId = session.context?.userId ?? '';
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [rev, setRev] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [decisionNote, setDecisionNote] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [approvalKind, setApprovalKind] = useState('discount_exception');
  const [targetEntityType, setTargetEntityType] = useState<'lead' | 'crm_deal' | 'crm_quote' | 'crm_order'>('crm_deal');
  const [targetEntityId, setTargetEntityId] = useState('');
  const [rationale, setRationale] = useState('');

  const query = statusFilter === 'all' ? '/v1/governance/approvals?limit=50' : `/v1/governance/approvals?status=${statusFilter}&limit=50`;
  const res = useRemote<{ items: BusinessApprovalItem[] }>(query, rev);
  const items = res.data?.items ?? [];

  async function decide(id: string, decision: 'approve' | 'reject' | 'return_for_info' | 'pending_clarification') {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const reason = (decisionNote[id] ?? '').trim() || (decision === 'approve' ? 'Đã đối chiếu chứng cứ và phê duyệt.' : 'Cần bổ sung căn cứ.');
      await northStart.request(`/v1/governance/approvals/${encodeURIComponent(id)}/decision`, {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({ decision, reason }),
      });
      const decisionLabel =
        decision === 'approve' ? 'phê duyệt' : decision === 'reject' ? 'từ chối' : decision === 'return_for_info' ? 'trả về bổ sung' : 'yêu cầu làm rõ';
      setNotice(`Đã ghi nhận quyết định ${decisionLabel}.`);
      setRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể xử lý yêu cầu phê duyệt.');
    } finally {
      setBusyId(null);
    }
  }

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (!targetEntityId.trim() || !rationale.trim()) return;
    setBusyId('create');
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/governance/approvals', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({
          approvalKind,
          targetEntityType,
          targetEntityId: targetEntityId.trim(),
          impactPreview: { rationale: rationale.trim(), submittedFrom: 'operations-center' },
          idempotencyKey: `ui-${approvalKind}-${targetEntityId.trim().slice(0, 8)}-${Date.now()}`,
        }),
      });
      setTargetEntityId('');
      setRationale('');
      setShowCreate(false);
      setNotice('Đã tạo yêu cầu phê duyệt nghiệp vụ (áp dụng nguyên tắc tách biệt người tạo và người duyệt).');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tạo yêu cầu phê duyệt.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4" data-testid="ops-business-approvals-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc trạng thái phê duyệt">
          {([
            ['pending', 'Chờ duyệt'],
            ['approved', 'Đã duyệt'],
            ['rejected', 'Từ chối'],
            ['all', 'Tất cả'],
          ] as const).map(([val, label]) => (
            <Button
              key={val}
              type="button"
              size="sm"
              variant={statusFilter === val ? 'default' : 'outline'}
              onClick={() => setStatusFilter(val)}
              data-testid={`approvals-filter-${val}`}
            >
              {label}
            </Button>
          ))}
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setShowCreate(v => !v)} data-testid="approvals-toggle-create">
          {showCreate ? 'Đóng biểu mẫu' : '+ Tạo yêu cầu phê duyệt'}
        </Button>
      </div>

      <ErrorNotice message={error || res.error} />
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">{notice}</p>}

      {showCreate && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Tạo yêu cầu phê duyệt nghiệp vụ</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={e => void submitCreate(e)} className="grid gap-3 text-xs sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="ap-type">Loại phê duyệt</Label>
                <select id="ap-type" value={approvalKind} onChange={e => setApprovalKind(e.target.value)} className="h-9 rounded-md border bg-background px-2">
                  {Object.entries(APPROVAL_KIND_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ap-entity-type">Đối tượng đích</Label>
                <select id="ap-entity-type" value={targetEntityType} onChange={e => setTargetEntityType(e.target.value as typeof targetEntityType)} className="h-9 rounded-md border bg-background px-2">
                  <option value="crm_deal">Cơ hội bán hàng</option>
                  <option value="crm_quote">Báo giá</option>
                  <option value="crm_order">Đơn hàng</option>
                  <option value="lead">Hồ sơ Lead</option>
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ap-entity-id">Mã hồ sơ đích *</Label>
                <Input id="ap-entity-id" required value={targetEntityId} onChange={e => setTargetEntityId(e.target.value)} placeholder="Nhập mã hồ sơ cần xét duyệt" data-testid="ap-entity-id-input" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="ap-rationale">Lý do &amp; tác động dự kiến *</Label>
                <Input id="ap-rationale" required value={rationale} onChange={e => setRationale(e.target.value)} placeholder="VD: Xin duyệt giảm 12% cho học viên đăng ký sớm" data-testid="ap-rationale-input" />
              </div>
              <div className="flex justify-end sm:col-span-2">
                <Button type="submit" size="sm" disabled={busyId === 'create'} data-testid="approvals-submit-create">Gửi yêu cầu duyệt</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {res.loading && !items.length ? (
        <p className="text-xs text-muted-foreground">Đang tải danh sách phê duyệt nghiệp vụ…</p>
      ) : items.length === 0 ? (
        <EmptyState title="Không có yêu cầu phê duyệt nào">
          Các đề xuất ngoại lệ chiết khấu, điều chỉnh đơn hàng hoặc chuyển giao phụ trách cần quản lý xét duyệt sẽ hiển thị tại đây.
        </EmptyState>
      ) : (
        <div className="space-y-3" data-testid="approvals-list">
          {items.map(item => {
            const meta = STATUS_META[item.status] ?? { label: item.status, tone: 'neutral' as const };
            const isRequester = Boolean(currentUserId && item.requesterUserId === currentUserId);
            const canDecide = item.status === 'pending' && !isRequester;
            return (
              <Card key={item.id} data-testid={`approval-card-${item.id}`}>
                <CardContent className="space-y-3 pt-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#17233B]">
                          {APPROVAL_KIND_LABELS[item.approvalKind] ?? item.approvalKind}
                        </span>
                        <Badge variant="outline">{labelEntity(item.targetEntityType)} · {formatShortCode(item.targetEntityId)}</Badge>
                        <Badge variant="secondary">Phiên bản {item.targetEntityVersion}</Badge>
                      </div>
                      <p className="text-muted-foreground">
                        Người đề xuất: <strong className="text-foreground">{resolveAssigneeDisplayName(item.requesterUserId, assigneeDirectory)}</strong>
                      </p>
                    </div>
                    <StatusChip label={meta.label} tone={meta.tone} dot={false} />
                  </div>

                  {Object.keys(item.impactPreview ?? {}).filter((k) => k !== 'submittedFrom').length > 0 && (
                    <div className="rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">Tóm tắt tác động: </span>
                      {Object.entries(item.impactPreview)
                        .filter(([k]) => k !== 'submittedFrom')
                        .map(([k, v]) => `${k === 'requestedDiscountPct' ? 'Mức chiết khấu đề nghị (%)' : k === 'rationale' || k === 'reason' ? 'Lý do' : k}: ${String(v)}`)
                        .join(' · ')}
                    </div>
                  )}

                  {item.status === 'pending' && (
                    <div className="space-y-2 border-t border-border/70 pt-3">
                      {isRequester ? (
                        <p className="flex items-center gap-1.5 text-amber-800" data-testid={`approval-sod-blocked-${item.id}`}>
                          <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                          Bạn là người gửi đề xuất nên không thể tự duyệt. Cần Quản lý hoặc Quản trị viên khác xét duyệt.
                        </p>
                      ) : (
                        <>
                          <Input
                            value={decisionNote[item.id] ?? ''}
                            onChange={e => setDecisionNote(prev => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="Ghi chú quyết định phê duyệt / lý do từ chối…"
                            className="h-8 text-xs"
                            data-testid={`approval-note-${item.id}`}
                          />
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" disabled={!canDecide || busyId === item.id} onClick={() => void decide(item.id, 'approve')} data-testid={`approval-approve-${item.id}`}>
                              <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Phê duyệt
                            </Button>
                            <Button type="button" size="sm" variant="destructive" disabled={!canDecide || busyId === item.id} onClick={() => void decide(item.id, 'reject')} data-testid={`approval-reject-${item.id}`}>
                              <XCircle className="mr-1 size-3.5" aria-hidden="true" /> Từ chối
                            </Button>
                            <Button type="button" size="sm" variant="outline" disabled={!canDecide || busyId === item.id} onClick={() => void decide(item.id, 'return_for_info')}>
                              <RotateCcw className="mr-1 size-3.5" aria-hidden="true" /> Trả về sửa
                            </Button>
                            <Button type="button" size="sm" variant="ghost" disabled={!canDecide || busyId === item.id} onClick={() => void decide(item.id, 'pending_clarification')}>
                              <HelpCircle className="mr-1 size-3.5" aria-hidden="true" /> Hỏi thêm thông tin
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {item.decisionReason && item.status !== 'pending' && (
                    <p className="border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                      Kết quả bởi <strong>{item.reviewerUserId ? resolveAssigneeDisplayName(item.reviewerUserId, assigneeDirectory) : 'Hệ thống'}</strong>: {item.decisionReason}
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
