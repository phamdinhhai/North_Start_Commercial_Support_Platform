import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Clock, RefreshCw, Save } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type AttentionObligationSummaryItem,
  type AttentionPolicyResponse,
  type AttentionSlaPolicySnapshot,
} from '@/api/w4-types';

const COMMON_TIMEZONES = [
  'Asia/Ho_Chi_Minh',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Tokyo',
  'UTC',
];

const WEEKDAYS: ReadonlyArray<readonly [number, string]> = [
  [1, 'T2'],
  [2, 'T3'],
  [3, 'T4'],
  [4, 'T5'],
  [5, 'T6'],
  [6, 'T7'],
  [7, 'CN'],
];

function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1439, totalMinutes));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function hhmmToMinutes(value: string, fallback: number): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return fallback;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function AttentionSlaTab() {
  const { session, generation } = useSession();
  const canConfigure = NorthStartPermissionProvider.canManage(session);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [policyResp, setPolicyResp] = useState<AttentionPolicyResponse | null>(null);
  const [obligations, setObligations] = useState<AttentionObligationSummaryItem[]>([]);
  const [revision, setRevision] = useState(0);

  // Policy form state
  const [enabled, setEnabled] = useState(true);
  const [ianaTimezone, setIanaTimezone] = useState('Asia/Ho_Chi_Minh');
  const [clockMode, setClockMode] = useState<AttentionSlaPolicySnapshot['clockMode']>('workspace_working_time');
  const [revisionStrategy, setRevisionStrategy] = useState<AttentionSlaPolicySnapshot['revisionStrategy']>('freeze_snapshot');
  const [firstResponseMinutes, setFirstResponseMinutes] = useState(15);
  const [nextResponseMode, setNextResponseMode] = useState<AttentionSlaPolicySnapshot['nextResponseMode']>('after_each_human_reply');
  const [nextResponseMinutes, setNextResponseMinutes] = useState(30);
  const [warningPercent, setWarningPercent] = useState(80);
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [startTime, setStartTime] = useState('08:30');
  const [endTime, setEndTime] = useState('17:30');
  const [reason, setReason] = useState('Cập nhật khung giờ làm việc và mục tiêu phản hồi SLA');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  const epochRef = useRef(0);

  useEffect(() => {
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPolicyResp(null);
    setObligations([]);

    Promise.all([
      northStart.request<AttentionPolicyResponse>('/v1/attention/policy', {
        signal: controller.signal,
        redirectOnForbidden: false,
      }),
      northStart.request<{ items: AttentionObligationSummaryItem[] }>('/v1/attention/obligations?limit=50', {
        signal: controller.signal,
        redirectOnForbidden: false,
      }),
    ])
      .then(([policy, obPage]) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setPolicyResp(policy);
        setObligations(obPage.items ?? []);
        if (policy.active) {
          const p = policy.active;
          setEnabled(p.enabled);
          setIanaTimezone(p.ianaTimezone || 'Asia/Ho_Chi_Minh');
          setClockMode(p.clockMode);
          setRevisionStrategy(p.revisionStrategy);
          setFirstResponseMinutes(Math.max(1, Math.round(p.firstResponseTargetSeconds / 60)));
          setNextResponseMode(p.nextResponseMode);
          setNextResponseMinutes(p.nextResponseTargetSeconds ? Math.max(1, Math.round(p.nextResponseTargetSeconds / 60)) : 30);
          setWarningPercent(p.breachWarningRatioPercent);
          const days = Object.entries(p.weeklySchedule ?? {})
            .filter(([, ivs]) => Array.isArray(ivs) && ivs.length > 0)
            .map(([day]) => Number(day))
            .filter(d => d >= 1 && d <= 7);
          if (days.length > 0) {
            setWorkDays(days);
            const sample = p.weeklySchedule[String(days[0])]?.[0];
            if (sample) {
              setStartTime(minutesToHhmm(sample.startMinute));
              setEndTime(minutesToHhmm(sample.endMinute));
            }
          }
        }
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        if (cause?.name === 'AbortError') return;
        setError(
          cause?.status === 404
            ? 'Tính năng Attention SLA hiện đang tắt trên máy chủ.'
            : cause?.status === 403
              ? 'Bạn không có quyền truy cập cấu hình Attention SLA.'
              : cause?.message || 'Không thể tải dữ liệu Attention SLA.',
        );
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [revision, generation]);

  function toggleDay(day: number) {
    setWorkDays(prev => (prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day].sort((a, b) => a - b)));
  }

  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canConfigure) return;
    setSaveError('');
    setSaveMessage('');

    const startMinute = hhmmToMinutes(startTime, 510);
    const endMinute = hhmmToMinutes(endTime, 1050);
    if (startMinute === endMinute) {
      setSaveError('Giờ bắt đầu và giờ kết thúc không được trùng nhau.');
      return;
    }
    if (workDays.length === 0 && clockMode !== 'elapsed') {
      setSaveError('Chọn ít nhất 1 ngày làm việc trong tuần cho chế độ giờ làm việc.');
      return;
    }

    const weeklySchedule: Record<string, Array<{ startMinute: number; endMinute: number }>> = {};
    for (const day of workDays) {
      weeklySchedule[String(day)] = [{ startMinute, endMinute }];
    }

    const payload = {
      archivePolicy: 'lifecycle_only' as const,
      breachWarningRatioPercent: Math.max(1, Math.min(99, Math.round(warningPercent))),
      clockMode,
      dstAmbiguityPolicy: policyResp?.active?.dstAmbiguityPolicy ?? ('reject_unknown' as const),
      enabled,
      expectedRevision: policyResp?.active?.policyRevision ?? 0,
      firstResponseTargetSeconds: Math.max(60, Math.round(firstResponseMinutes) * 60),
      holidayOverrides: policyResp?.active?.holidayOverrides ?? [],
      ianaTimezone: ianaTimezone.trim() || 'Asia/Ho_Chi_Minh',
      idempotencyKey: `ui-attention-policy-${crypto.randomUUID()}`,
      nextResponseMode,
      nextResponseTargetSeconds: nextResponseMode === 'none' ? null : Math.max(60, Math.round(nextResponseMinutes) * 60),
      reason: reason.trim() || 'Cập nhật chính sách Attention SLA từ Trung tâm điều hành',
      revisionStrategy,
      weeklySchedule,
    };

    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setSaving(true);
    try {
      const updated = await northStart.request<AttentionSlaPolicySnapshot>('/v1/attention/policy', {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setSaveMessage(`Đã lưu chính sách SLA phiên bản #${updated.policyRevision} (${updated.ianaTimezone}).`);
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setSaveError(
        cause?.status === 403
          ? 'Chỉ tài khoản được cấp quyền cấu hình chính sách (Admin) mới được lưu thay đổi SLA.'
          : cause?.status === 409
            ? 'Phiên bản chính sách đã thay đổi. Vui lòng làm mới và thử lại.'
            : cause?.message || 'Không thể lưu chính sách Attention SLA.',
      );
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setSaving(false);
    }
  }

  const breaching = obligations.filter(o => (o.effectiveLifecycleState ?? o.lifecycleState) === 'BREACHING');
  const openActive = obligations.filter(o =>
    ['OPEN_SCHEDULED', 'OPEN_UNSCHEDULED', 'BREACHING', 'UNKNOWN'].includes(o.effectiveLifecycleState ?? o.lifecycleState),
  );

  return (
    <div className="space-y-5" data-testid="attention-sla-tab">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Trạng thái chính sách SLA</p>
            <p className="mt-2 text-lg font-semibold">
              {loading ? '…' : policyResp?.ownerPolicyStatus === 'CONFIGURED'
                ? `Đã cấu hình (Rev #${policyResp.active?.policyRevision ?? 1})`
                : 'Chưa cấu hình (UNKNOWN)'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Múi giờ IANA: {policyResp?.active?.ianaTimezone ?? 'Asia/Ho_Chi_Minh'}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Nghĩa vụ đang mở</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{loading ? '…' : openActive.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">Không tự thay đổi trạng thái Lead</p>
          </CardContent>
        </Card>
        <Card className={breaching.length > 0 ? 'border-red-200 bg-red-50/40' : ''}>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Quá hạn SLA (BREACHING)</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-red-700">{loading ? '…' : breaching.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">Cần ưu tiên phản hồi của nhân sự</p>
          </CardContent>
        </Card>
      </div>

      <ErrorNotice message={error} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="size-4" /> Nghĩa vụ phản hồi đang mở & quá hạn
            </CardTitle>
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              title={loading ? 'Đang tải danh sách nghĩa vụ phản hồi…' : 'Làm mới danh sách nghĩa vụ phản hồi'}
              onClick={() => setRevision(v => v + 1)}
            >
              <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
            </Button>
          </CardHeader>
          <CardContent aria-busy={loading}>
            <div aria-live="polite" aria-atomic="true">
              {loading && <p className="py-4 text-sm text-muted-foreground">Đang tải danh sách nghĩa vụ phản hồi…</p>}
            </div>
            {!loading && obligations.length === 0 && (
              <EmptyState title="Chưa có nghĩa vụ phản hồi đang mở">
                Độ đầy đủ nguồn bên ngoài vẫn là UNKNOWN cho tới khi đồng bộ xác nhận.
              </EmptyState>
            )}
            {!loading && obligations.length > 0 && (
              <ul className="space-y-2.5">
                {obligations.map(item => {
                  const state = item.effectiveLifecycleState ?? item.lifecycleState;
                  const leadId = item.leadScope?.effectiveLeadId;
                  return (
                    <li key={item.obligationId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs">
                      <div className="min-w-0">
                        <p className="break-all font-medium">
                          {item.conversationRef.sourceSystem} · {item.conversationRef.nativeConversationId}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          Hạn phản hồi: {formatDateTimeVi(item.dueAt)} · Trạng thái hạn: {item.deadlineStatus}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className={state === 'BREACHING' ? 'border-red-300 bg-red-50 text-red-900' : ''}>
                          {state}
                        </Badge>
                        {leadId && (
                          <Button size="sm" variant="ghost" render={<Link to={`/leads/${encodeURIComponent(leadId)}/show`} />}>
                            Lead <ArrowUpRight className="ml-1 size-3" />
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        {canConfigure && (
          <Card data-testid="attention-policy-form-card">
            <CardHeader>
              <CardTitle className="text-base">Cấu hình Múi giờ IANA & Giờ làm việc SLA</CardTitle>
              <p className="text-xs text-muted-foreground">
                Sử dụng chuẩn múi giờ IANA (VD: Asia/Ho_Chi_Minh), cấm dùng offset POSIX (+07:00). Lưu thành phiên bản mới bất biến.
              </p>
            </CardHeader>
            <CardContent>
              <form className="space-y-3.5 text-xs" onSubmit={event => void savePolicy(event)} aria-busy={saving}>
                <ErrorNotice message={saveError} />
                <div aria-live="polite" aria-atomic="true">
                  {saveMessage && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">{saveMessage}</p>}
                </div>

                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
                  Bật tính hạn phản hồi SLA theo chính sách này
                </label>

                <div className="grid gap-1.5">
                  <Label htmlFor="sla-timezone">Múi giờ IANA</Label>
                  <select
                    id="sla-timezone"
                    value={ianaTimezone}
                    onChange={e => setIanaTimezone(e.target.value)}
                    className="h-9 rounded-md border bg-background px-2.5 text-xs"
                  >
                    {COMMON_TIMEZONES.map(tz => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-clock-mode">Chế độ đồng hồ</Label>
                    <select
                      id="sla-clock-mode"
                      value={clockMode}
                      onChange={e => setClockMode(e.target.value as AttentionSlaPolicySnapshot['clockMode'])}
                      className="h-9 rounded-md border bg-background px-2.5 text-xs"
                    >
                      <option value="workspace_working_time">Giờ làm việc Workspace</option>
                      <option value="elapsed">Thời gian thực 24/7 (elapsed)</option>
                      <option value="assignee_working_time">Giờ làm việc nhân sự</option>
                    </select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-rev-strategy">Áp dụng khi đổi phiên bản</Label>
                    <select
                      id="sla-rev-strategy"
                      value={revisionStrategy}
                      onChange={e => setRevisionStrategy(e.target.value as AttentionSlaPolicySnapshot['revisionStrategy'])}
                      className="h-9 rounded-md border bg-background px-2.5 text-xs"
                    >
                      <option value="freeze_snapshot">Giữ nguyên hạn cũ (freeze_snapshot)</option>
                      <option value="recompute_in_place">Tính lại trực tiếp (recompute_in_place)</option>
                      <option value="conflict_manual_review">Đánh dấu rà soát thủ công</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-first-min">Phản hồi đầu (phút)</Label>
                    <Input id="sla-first-min" type="number" min={1} max={43200} value={firstResponseMinutes} onChange={e => setFirstResponseMinutes(Number(e.target.value) || 1)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-next-min">Phản hồi tiếp (phút)</Label>
                    <Input id="sla-next-min" type="number" min={1} max={43200} disabled={nextResponseMode === 'none'} value={nextResponseMinutes} onChange={e => setNextResponseMinutes(Number(e.target.value) || 1)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-warn-pct">Cảnh báo sớm (%)</Label>
                    <Input id="sla-warn-pct" type="number" min={1} max={99} value={warningPercent} onChange={e => setWarningPercent(Number(e.target.value) || 80)} />
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="sla-next-mode">Chu kỳ phản hồi tiếp theo</Label>
                  <select
                    id="sla-next-mode"
                    value={nextResponseMode}
                    onChange={e => setNextResponseMode(e.target.value as AttentionSlaPolicySnapshot['nextResponseMode'])}
                    className="h-9 rounded-md border bg-background px-2.5 text-xs"
                  >
                    <option value="after_each_human_reply">Sau mỗi lần nhân sự phản hồi</option>
                    <option value="once_per_cycle">Một lần mỗi chu kỳ</option>
                    <option value="none">Chỉ tính phản hồi đầu tiên</option>
                  </select>
                </div>

                <div className="grid gap-1.5">
                  <Label>Ngày làm việc trong tuần</Label>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ngày làm việc trong tuần">
                    {WEEKDAYS.map(([day, label]) => {
                      const active = workDays.includes(day);
                      return (
                        <Button
                          key={day}
                          type="button"
                          size="sm"
                          variant={active ? 'default' : 'outline'}
                          aria-pressed={active}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => toggleDay(day)}
                        >
                          {label}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-start-time">Giờ bắt đầu</Label>
                    <Input id="sla-start-time" type="time" value={startTime} onChange={e => setStartTime(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-end-time">Giờ kết thúc</Label>
                    <Input id="sla-end-time" type="time" value={endTime} onChange={e => setEndTime(e.target.value)} />
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="sla-reason">Lý do cập nhật kiểm toán</Label>
                  <Input id="sla-reason" required value={reason} onChange={e => setReason(e.target.value)} />
                </div>

                <Button
                  type="submit"
                  disabled={saving}
                  title={saving ? 'Đang lưu chính sách SLA…' : 'Lưu phiên bản chính sách SLA mới'}
                  data-testid="save-attention-policy-button"
                >
                  <Save className="mr-1.5 size-4" />
                  {saving ? 'Đang lưu chính sách…' : 'Lưu chính sách SLA'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
