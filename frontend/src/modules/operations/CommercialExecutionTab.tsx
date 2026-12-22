import { useState, type FormEvent } from 'react';
import { CheckCircle2, GitBranch, Inbox, Layers, UserCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatShortCode } from '@/design-system/terminology';
import { labelEntity, labelStatus } from '@/modules/operations/business-labels';
import { northStart } from '@/providers/north-start';
import type {
  LeadPoolStateItem,
  QualificationCandidateItem,
  WorkflowInstanceItem,
  WorkflowTemplateItem,
} from '@/api/governance-commercial-types';

export function CommercialExecutionTab() {
  const [section, setSection] = useState<'candidates' | 'pool' | 'workflows'>('candidates');
  const [rev, setRev] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Candidate creation fields
  const [candSourceRef, setCandSourceRef] = useState('');
  const [candIntent, setCandIntent] = useState<QualificationCandidateItem['intentClass']>('sales_inquiry');
  const [candProduct, setCandProduct] = useState('');

  // Pool reclaim fields
  const [reclaimLeadId, setReclaimLeadId] = useState('');
  const [reclaimReason, setReclaimReason] = useState('');

  // Workflow template & instance fields
  const [wfKey, setWfKey] = useState('approval_dag_v1');
  const [wfName, setWfName] = useState('Quy trình duyệt đa phòng ban');
  const [wfSteps, setWfSteps] = useState('finance_check,ops_check');
  const [wfTargetId, setWfTargetId] = useState('');

  const candidates = useRemote<{ items: QualificationCandidateItem[] }>(section === 'candidates' ? '/v1/execution/candidates?limit=50' : null, rev);
  const pool = useRemote<{ items: LeadPoolStateItem[] }>(section === 'pool' ? '/v1/execution/lead-pool?limit=50' : null, rev);
  const templates = useRemote<{ items: WorkflowTemplateItem[] }>(section === 'workflows' ? '/v1/execution/workflows/templates' : null, rev);
  const instances = useRemote<{ items: WorkflowInstanceItem[] }>(section === 'workflows' ? '/v1/execution/workflows/instances?limit=30' : null, rev);

  async function runAction(id: string, fn: () => Promise<void>, okMsg: string) {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(okMsg);
      setRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Thao tác thất bại.');
    } finally {
      setBusyId(null);
    }
  }

  function submitCandidate(e: FormEvent) {
    e.preventDefault();
    if (!candSourceRef.trim()) return;
    void runAction('cand-create', async () => {
      await northStart.request('/v1/execution/candidates', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({
          sourceKind: 'conversation',
          sourceRef: candSourceRef.trim(),
          intentClass: candIntent,
          ...(candProduct.trim() ? { productCode: candProduct.trim() } : {}),
        }),
      });
      setCandSourceRef('');
      setCandProduct('');
    }, 'Đã thêm ứng viên vào hàng đợi sơ loại (chưa tự tạo Lead).');
  }

  function submitReclaim(e: FormEvent) {
    e.preventDefault();
    if (!reclaimLeadId.trim() || !reclaimReason.trim()) return;
    void runAction('pool-reclaim', async () => {
      await northStart.request(`/v1/execution/leads/${encodeURIComponent(reclaimLeadId.trim())}/reclaim`, {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({ reason: reclaimReason.trim(), forceManagerOverride: true }),
      });
      setReclaimLeadId('');
      setReclaimReason('');
    }, 'Đã thu hồi Lead về Kho chung (Lead Pool) kèm lịch sử kiểm toán.');
  }

  function submitTemplate(e: FormEvent) {
    e.preventDefault();
    const steps = wfSteps.split(',').map(s => s.trim()).filter(Boolean);
    if (!wfKey.trim() || !wfName.trim() || steps.length === 0) return;
    void runAction('wf-tpl', async () => {
      await northStart.request('/v1/execution/workflows/templates', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({ templateKey: wfKey.trim(), displayName: wfName.trim(), requiredBranchStepKeys: steps }),
      });
    }, 'Đã phát hành phiên bản quy trình mới (không ảnh hưởng các tiến trình đang chạy).');
  }

  return (
    <div className="space-y-4" data-testid="ops-commercial-execution-tab">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={section === 'candidates' ? 'default' : 'outline'} onClick={() => setSection('candidates')} data-testid="exec-subtab-candidates">
          <Inbox className="mr-1.5 size-3.5" aria-hidden="true" /> Hàng đợi sơ loại Lead
        </Button>
        <Button type="button" size="sm" variant={section === 'pool' ? 'default' : 'outline'} onClick={() => setSection('pool')} data-testid="exec-subtab-pool">
          <Layers className="mr-1.5 size-3.5" aria-hidden="true" /> Kho Lead chung &amp; Thu hồi
        </Button>
        <Button type="button" size="sm" variant={section === 'workflows' ? 'default' : 'outline'} onClick={() => setSection('workflows')} data-testid="exec-subtab-workflows">
          <GitBranch className="mr-1.5 size-3.5" aria-hidden="true" /> Quy trình phối hợp đa bước
        </Button>
      </div>

      <ErrorNotice message={error || candidates.error || pool.error || templates.error || instances.error} />
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">{notice}</p>}

      {section === 'candidates' && (
        <div className="space-y-4" data-testid="exec-candidates-section">
          <Card>
            <CardHeader><CardTitle className="text-sm">Tiếp nhận ứng viên sơ loại mới</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitCandidate} className="grid gap-3 text-xs sm:grid-cols-4">
                <div className="grid gap-1 sm:col-span-2">
                  <Label htmlFor="cand-ref">Mã nguồn / Hội thoại *</Label>
                  <Input id="cand-ref" required value={candSourceRef} onChange={e => setCandSourceRef(e.target.value)} placeholder="VD: conv:pancake-1001" data-testid="cand-source-ref-input" />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="cand-intent">Phân loại nhu cầu</Label>
                  <select id="cand-intent" value={candIntent} onChange={e => setCandIntent(e.target.value as typeof candIntent)} className="h-9 rounded-md border bg-background px-2">
                    <option value="sales_inquiry">Tư vấn mua hàng</option>
                    <option value="support">Hỗ trợ sau bán</option>
                    <option value="repeat_inquiry">Tái mua</option>
                    <option value="spam">Spam / Rác</option>
                    <option value="unknown">Chưa rõ</option>
                  </select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="cand-prod">Mã sản phẩm</Label>
                  <Input id="cand-prod" value={candProduct} onChange={e => setCandProduct(e.target.value)} placeholder="VD: IELTS-PRO" />
                </div>
                <div className="flex justify-end sm:col-span-4">
                  <Button type="submit" size="sm" disabled={busyId === 'cand-create'} data-testid="cand-create-submit">Thêm vào hàng đợi sơ loại</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {(candidates.data?.items ?? []).length === 0 ? (
            <EmptyState title="Chưa có ứng viên chờ sơ loại">Hội thoại hoặc form chưa đạt chuẩn sẽ nằm tại đây thay vì tạo Lead rác.</EmptyState>
          ) : (
            <div className="space-y-2.5">
              {(candidates.data?.items ?? []).map(c => (
                <Card key={c.id} data-testid={`candidate-row-${c.id}`}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#17233B]">{c.sourceRef}</span>
                        <Badge variant="outline">{labelStatus(c.intentClass)}</Badge>
                        {c.productCode && <Badge variant="secondary">{c.productCode}</Badge>}
                        {c.promotedLeadId && <Badge variant="outline" className="border-emerald-300 text-emerald-800">Lead: {formatShortCode(c.promotedLeadId)}</Badge>}
                      </div>
                      <p className="text-muted-foreground">
                        {labelStatus(c.status)}{c.dispositionReason ? ` · ${c.dispositionReason}` : ''}
                        {(c.missingRequiredFields?.length ?? 0) > 0 ? ` · Thiếu: ${c.missingRequiredFields!.join(', ')}` : ''}
                        {c.evidenceRefs.length > 0 ? ` · ${c.evidenceRefs.length} bằng chứng` : ''}
                      </p>
                    </div>
                    {(c.status === 'pending_review' || c.status === 'returned_for_info' || c.status === 'deferred_revisit') && (
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          type="button" size="sm" disabled={busyId === c.id} data-testid={`cand-promote-${c.id}`}
                          onClick={() => void runAction(c.id, async () => {
                            await northStart.request(`/v1/execution/candidates/${encodeURIComponent(c.id)}/decision`, {
                              method: 'POST', redirectOnForbidden: false,
                              body: JSON.stringify({ status: 'confirmed_new_lead', dispositionReason: 'Đủ điều kiện tư vấn thương mại', displayName: c.productCode ? `Khách quan tâm ${c.productCode}` : 'Khách tiềm năng từ hội thoại' }),
                            });
                          }, 'Đã nâng hạng ứng viên thành Lead chuẩn kèm WorkItem/SLA.')}
                        >
                          <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" /> Xác nhận thành Lead
                        </Button>
                        <Button
                          type="button" size="sm" variant="outline" disabled={busyId === c.id} data-testid={`cand-defer-${c.id}`}
                          onClick={() => void runAction(c.id, async () => {
                            await northStart.request(`/v1/execution/candidates/${encodeURIComponent(c.id)}/decision`, {
                              method: 'POST', redirectOnForbidden: false,
                              body: JSON.stringify({ status: 'deferred_revisit', dispositionReason: 'Hoãn xem lại sau khi bổ sung thông tin' }),
                            });
                          }, 'Đã hoãn ứng viên để theo dõi lại.')}
                        >
                          Hoãn
                        </Button>
                        <Button
                          type="button" size="sm" variant="outline" disabled={busyId === c.id} data-testid={`cand-reject-${c.id}`}
                          onClick={() => void runAction(c.id, async () => {
                            await northStart.request(`/v1/execution/candidates/${encodeURIComponent(c.id)}/decision`, {
                              method: 'POST', redirectOnForbidden: false,
                              body: JSON.stringify({ status: 'rejected_unqualified', dispositionReason: 'Không đạt tiêu chuẩn sơ loại' }),
                            });
                          }, 'Đã từ chối ứng viên (không tạo Lead).')}
                        >
                          Từ chối
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'pool' && (
        <div className="space-y-4" data-testid="exec-pool-section">
          <Card>
            <CardHeader><CardTitle className="text-sm">Thu hồi Lead về Kho chung</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitReclaim} className="grid gap-3 text-xs sm:grid-cols-3">
                <Input required value={reclaimLeadId} onChange={e => setReclaimLeadId(e.target.value)} placeholder="Mã hồ sơ Lead cần thu hồi" data-testid="pool-reclaim-lead-input" />
                <Input required value={reclaimReason} onChange={e => setReclaimReason(e.target.value)} placeholder="Lý do thu hồi (quá hạn không tương tác)…" data-testid="pool-reclaim-reason-input" />
                <Button type="submit" size="sm" disabled={busyId === 'pool-reclaim'} data-testid="pool-reclaim-submit">Thu hồi về Kho chung</Button>
              </form>
            </CardContent>
          </Card>

          {(pool.data?.items ?? []).length === 0 ? (
            <EmptyState title="Kho Lead chung đang trống">Lead bị thu hồi sẽ hiển thị tại đây để nhân sự nhận quyền phụ trách duy nhất.</EmptyState>
          ) : (
            <div className="space-y-2.5">
              {(pool.data?.items ?? []).map(p => (
                <Card key={p.leadId} data-testid={`pool-row-${p.leadId}`}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-4 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-[#17233B]" title={p.leadId}>Khách tiềm năng trong kho chung <span className="font-normal text-muted-foreground">({formatShortCode(p.leadId)})</span></p>
                      <p className="text-muted-foreground">{p.protectionReason || 'Sẵn sàng nhận từ Kho chung'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusChip label={labelStatus(p.poolStatus)} tone={p.poolStatus === 'in_pool' ? 'warning' : 'info'} dot={false} />
                      {p.poolStatus === 'in_pool' && (
                        <Button
                          type="button" size="sm" disabled={busyId === p.leadId} data-testid={`pool-claim-${p.leadId}`}
                          onClick={() => void runAction(p.leadId, async () => {
                            await northStart.request(`/v1/execution/leads/${encodeURIComponent(p.leadId)}/claim`, {
                              method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ reason: 'Nhận phụ trách từ Lead Pool' }),
                            });
                          }, 'Đã nhận Lead thành công từ Kho chung.')}
                        >
                          <UserCheck className="mr-1 size-3.5" aria-hidden="true" /> Nhận Lead
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'workflows' && (
        <div className="space-y-4" data-testid="exec-workflows-section">
          <Card>
            <CardHeader><CardTitle className="text-sm">Phát hành mẫu quy trình theo phiên bản</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitTemplate} className="grid gap-3 text-xs sm:grid-cols-3">
                <Input required value={wfKey} onChange={e => setWfKey(e.target.value)} placeholder="Mã quy trình" />
                <Input required value={wfName} onChange={e => setWfName(e.target.value)} placeholder="Tên hiển thị" />
                <Input required value={wfSteps} onChange={e => setWfSteps(e.target.value)} placeholder="Các bước song song (cách bởi dấu phẩy)" />
                <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
                  <div className="flex items-center gap-2">
                    <Input value={wfTargetId} onChange={e => setWfTargetId(e.target.value)} placeholder="ID hồ sơ khởi chạy quy trình…" className="h-8 w-64 text-xs" data-testid="wf-target-id-input" />
                    <Button
                      type="button" size="sm" variant="outline" disabled={!wfTargetId.trim() || busyId === 'wf-start'} data-testid="wf-start-btn"
                      onClick={() => void runAction('wf-start', async () => {
                        await northStart.request('/v1/execution/workflows/instances', {
                          method: 'POST', redirectOnForbidden: false,
                          body: JSON.stringify({ templateKey: wfKey.trim(), targetEntityType: 'lead', targetEntityId: wfTargetId.trim() }),
                        });
                        setWfTargetId('');
                      }, 'Đã khởi chạy tiến trình quy trình mới (khóa theo phiên bản hiện hành).')}
                    >
                      Khởi chạy
                    </Button>
                  </div>
                  <Button type="submit" size="sm" disabled={busyId === 'wf-tpl'} data-testid="wf-publish-btn">Phát hành phiên bản</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {(instances.data?.items ?? []).map(inst => (
            <Card key={inst.id} data-testid={`wf-instance-${inst.id}`}>
              <CardContent className="space-y-2.5 pt-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#17233B]">{inst.templateKey} (v{inst.pinnedVersion}) · {labelEntity(inst.targetEntityType)} {formatShortCode(inst.targetEntityId)}</span>
                  <StatusChip label={labelStatus(inst.status)} tone={inst.status === 'completed' ? 'success' : inst.status === 'cancelled' ? 'danger' : 'info'} dot={false} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {inst.requiredBranchStepKeys.map(stepKey => {
                    const latest = [...inst.steps].reverse().find(s => s.stepKey === stepKey);
                    const done = latest?.status === 'completed';
                    return (
                      <div key={stepKey} className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5">
                        <span className="font-medium">{stepKey}</span>
                        <Badge variant="outline">{labelStatus(latest?.status ?? 'pending')}</Badge>
                        {!done && inst.status === 'running' && (
                          <Button
                            type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={busyId === `${inst.id}:${stepKey}`}
                            data-testid={`wf-step-complete-${inst.id}-${stepKey}`}
                            onClick={() => void runAction(`${inst.id}:${stepKey}`, async () => {
                              await northStart.request(`/v1/execution/workflows/instances/${encodeURIComponent(inst.id)}/steps`, {
                                method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ stepKey, status: 'completed' }),
                              });
                            }, `Đã hoàn thành bước ${stepKey}.`)}
                          >
                            Hoàn tất
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
