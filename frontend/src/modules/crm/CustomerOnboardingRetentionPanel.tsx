import { useState, type FormEvent } from 'react';
import { CalendarCheck2, CheckCircle2, ClipboardCheck, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { labelStatus, labelSuppression } from '@/modules/operations/business-labels';
import { northStart } from '@/providers/north-start';
import type { OnboardingPlanItem, RetentionScheduleItem } from '@/api/governance-commercial-types';

interface Props {
  readonly customerId: string;
  readonly canEdit: boolean;
}

export function CustomerOnboardingRetentionPanel({ customerId, canEdit }: Props) {
  const [rev, setRev] = useState(0);
  const [stepText, setStepText] = useState('Xác nhận hợp đồng, Buổi khởi động triển khai, Bàn giao tài khoản');
  const [renewalDate, setRenewalDate] = useState('2027-02-01');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const plans = useRemote<{ items: OnboardingPlanItem[] }>(
    canEdit ? `/v1/lifecycle/onboarding?customerId=${encodeURIComponent(customerId)}&limit=20` : null,
    rev,
  );
  const retentions = useRemote<{ items: RetentionScheduleItem[] }>(
    canEdit ? `/v1/lifecycle/retention?customerId=${encodeURIComponent(customerId)}&limit=20` : null,
    rev,
  );

  async function run(id: string, fn: () => Promise<string | void>, ok: string) {
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const customNotice = await fn();
      setNotice(customNotice || ok);
      setRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Thao tác không thành công.');
    } finally {
      setBusyId(null);
    }
  }

  function createPlan(e: FormEvent) {
    e.preventDefault();
    const stepTitles = stepText.split(',').map(s => s.trim()).filter(Boolean);
    void run('ob-create', async () => {
      await northStart.request('/v1/lifecycle/onboarding', {
        method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ customerId, stepTitles }),
      });
    }, 'Đã tạo kế hoạch bàn giao & triển khai sau bán.');
  }

  function createRetention(e: FormEvent) {
    e.preventDefault();
    if (!renewalDate) return;
    void run('ret-create', async () => {
      const res = await northStart.request<{ salesPushSuppressed?: boolean }>('/v1/lifecycle/retention', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ customerId, renewalDueAt: new Date(`${renewalDate}T09:00:00Z`).toISOString() }),
      });
      if (res.salesPushSuppressed) {
        return 'Đã tạo lịch tái mua/gia hạn — HỆ THỐNG TỰ ĐỘNG TẠM CHẶN ĐẨY BÁN HÀNG vì khách đang có hồ sơ hỗ trợ mở hoặc từ chối liên hệ.';
      }
      return undefined;
    }, 'Đã ghi nhận lịch chăm sóc & tái mua định kỳ.');
  }

  const planItems = plans.data?.items ?? [];
  const retItems = retentions.data?.items ?? [];

  if (!canEdit) {
    return (
      <div className="pt-2 text-xs" data-testid="c360-onboarding-retention-panel">
        <EmptyState title="Giới hạn quyền xem kế hoạch triển khai & tái mua">
          Tài khoản hiện tại chỉ có quyền xem hồ sơ tổng quan — cần quyền Sales hoặc Quản lý để theo dõi và cập nhật kế hoạch sau bán.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-4 pt-2 text-xs" data-testid="c360-onboarding-retention-panel">
      <ErrorNotice message={error || plans.error || retentions.error} />
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">{notice}</p>}

      <div className="space-y-3">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#17233B]">
          <ClipboardCheck className="size-4 text-[#2457D6]" aria-hidden="true" /> Bàn giao &amp; Triển khai sau bán
        </h3>
        {canEdit && (
          <form onSubmit={createPlan} className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-3">
            <div className="min-w-[240px] flex-1 space-y-1">
              <Label htmlFor="ob-steps" className="text-xs">Danh sách mốc triển khai (phân tách bởi dấu phẩy)</Label>
              <Input id="ob-steps" value={stepText} onChange={e => setStepText(e.target.value)} data-testid="ob-steps-input" />
            </div>
            <Button type="submit" size="sm" disabled={busyId === 'ob-create'} data-testid="ob-create-submit">Khởi tạo kế hoạch</Button>
          </form>
        )}

        {planItems.length === 0 ? (
          <EmptyState title="Chưa có kế hoạch triển khai">Tạo kế hoạch bàn giao để theo dõi xác nhận tiếp nhận và tiến độ từng mốc.</EmptyState>
        ) : (
          planItems.map(plan => (
            <div key={plan.id} className="space-y-2.5 rounded-lg border border-border p-3" data-testid={`onboarding-plan-${plan.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#17233B]">Kế hoạch triển khai · {plan.steps.length} mốc</span>
                <div className="flex items-center gap-2">
                  <StatusChip label={labelStatus(plan.handoffStatus)} tone={plan.handoffStatus === 'completed' || plan.handoffStatus === 'accepted' ? 'success' : plan.handoffStatus === 'rejected' ? 'danger' : 'warning'} dot={false} />
                  {canEdit && plan.handoffStatus === 'pending_ack' && (
                    <Button
                      type="button" size="sm" variant="outline" disabled={busyId === plan.id} data-testid={`ob-accept-${plan.id}`}
                      onClick={() => void run(plan.id, async () => {
                        await northStart.request(`/v1/lifecycle/onboarding/${encodeURIComponent(plan.id)}/handoff`, {
                          method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ handoffStatus: 'accepted' }),
                        });
                      }, 'Đã xác nhận tiếp nhận bàn giao triển khai.')}
                    >
                      Xác nhận tiếp nhận
                    </Button>
                  )}
                </div>
              </div>
              <ul className="space-y-1.5 border-t border-border/60 pt-2">
                {plan.steps.map(st => (
                  <li key={st.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{st.stepOrder}. {st.title}</span>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline">{labelStatus(st.status)}</Badge>
                      {canEdit && st.status !== 'completed' && (
                        <Button
                          type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={busyId === st.id}
                          data-testid={`ob-step-done-${st.id}`}
                          onClick={() => void run(st.id, async () => {
                            await northStart.request(`/v1/lifecycle/onboarding/${encodeURIComponent(plan.id)}/steps/${encodeURIComponent(st.id)}`, {
                              method: 'POST', redirectOnForbidden: false, body: JSON.stringify({ status: 'completed', evidenceRef: 'ui:step-confirmed' }),
                            });
                          }, `Đã hoàn thành mốc "${st.title}".`)}
                        >
                          <CheckCircle2 className="mr-1 size-3" aria-hidden="true" /> Hoàn tất
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>

      <div className="space-y-3 border-t border-border pt-4">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#17233B]">
          <CalendarCheck2 className="size-4 text-teal-700" aria-hidden="true" /> Chăm sóc duy trì &amp; Gia hạn
        </h3>
        {canEdit && (
          <form onSubmit={createRetention} className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-3">
            <div className="space-y-1">
              <Label htmlFor="ret-date" className="text-xs">Ngày dự kiến gia hạn / chăm sóc lại</Label>
              <Input id="ret-date" type="date" value={renewalDate} onChange={e => setRenewalDate(e.target.value)} data-testid="ret-date-input" />
            </div>
            <Button type="submit" size="sm" disabled={busyId === 'ret-create'} data-testid="ret-create-submit">Lập lịch chăm sóc</Button>
          </form>
        )}
        {retItems.map(r => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3" data-testid={`retention-row-${r.id}`}>
            <div className="space-y-0.5">
              <p className="font-semibold text-[#17233B]">Hạn chăm sóc: {r.renewalDueAt.slice(0, 10)}</p>
              {r.suppressedReason ? (
                <p className="flex items-center gap-1 text-amber-800" data-testid={`retention-suppressed-${r.id}`}>
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  <strong>{labelSuppression(r.suppressedReason)}</strong>
                </p>
              ) : (
                <p className="text-muted-foreground">Sẵn sàng nhắc lịch chăm sóc định kỳ.</p>
              )}
            </div>
            <StatusChip label={labelStatus(r.healthStatus)} tone={r.suppressedReason ? 'danger' : r.healthStatus === 'healthy' ? 'success' : 'neutral'} dot={false} />
          </div>
        ))}
      </div>
    </div>
  );
}
