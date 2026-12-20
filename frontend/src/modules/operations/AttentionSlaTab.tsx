import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Clock, RefreshCw, Save } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice } from '@/app/shared';
import { MetricStrip, StatusChip, type MetricStripItem } from '@/design-system/components';
import { formatShortCode, formatUnavailableState, type SemanticTone } from '@/design-system/terminology';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  type AttentionObligationSummaryItem,
  type AttentionPolicyResponse,
  type AttentionSlaPolicySnapshot,
} from '@/api/w4-types';

type AttentionSlaPolicySnapshotExt = AttentionSlaPolicySnapshot & { readonly breachWarningElapsedSeconds?: number | null };
type AttentionPolicyResponseExt = Omit<AttentionPolicyResponse, 'active'> & { readonly active: AttentionSlaPolicySnapshotExt | null };

const COMMON_TIMEZONES = ['Asia/Ho_Chi_Minh', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Tokyo', 'UTC'];
const WEEKDAYS: ReadonlyArray<readonly [number, string]> = [[1, 'T2'], [2, 'T3'], [3, 'T4'], [4, 'T5'], [5, 'T6'], [6, 'T7'], [7, 'CN']];
const SELECT_CLASS = 'h-9 rounded-md border bg-background px-2.5 text-xs';

function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1439, totalMinutes));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

function hhmmToMinutes(value: string, fallback: number): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : fallback;
}

function formatExactSecondsLabel(seconds: number): string {
  const minutes = seconds / 60;
  return `${seconds} giây (${Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1)} phút)`;
}

function formatObligationState(state: string): { readonly label: string; readonly tone: SemanticTone } {
  switch (state) {
    case 'BREACHING': return { label: 'Quá hạn SLA', tone: 'danger' };
    case 'OPEN_SCHEDULED': return { label: 'Đang theo dõi', tone: 'info' };
    case 'OPEN_UNSCHEDULED': return { label: 'Chưa có lịch hạn', tone: 'warning' };
    case 'CLOSED_HUMAN':
    case 'CLOSED': return { label: 'Đã phản hồi', tone: 'success' };
    case 'CLOSED_ARCHIVED':
    case 'ARCHIVED': return { label: 'Đã lưu trữ', tone: 'neutral' };
    default: return { label: formatUnavailableState('unknown'), tone: 'neutral' };
  }
}

export function AttentionSlaTab() {
  const { session, generation } = useSession();
  const canConfigure = NorthStartPermissionProvider.canManage(session);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [policyResp, setPolicyResp] = useState<AttentionPolicyResponseExt | null>(null);
  const [obligations, setObligations] = useState<AttentionObligationSummaryItem[]>([]);
  const [revision, setRevision] = useState(0);

  const [enabled, setEnabled] = useState(true);
  const [ianaTimezone, setIanaTimezone] = useState('Asia/Ho_Chi_Minh');
  const [clockMode, setClockMode] = useState<AttentionSlaPolicySnapshot['clockMode']>('workspace_working_time');
  const [revisionStrategy, setRevisionStrategy] = useState<AttentionSlaPolicySnapshot['revisionStrategy']>('freeze_snapshot');
  const [firstResponseMinutes, setFirstResponseMinutes] = useState(15);
  const [nextResponseMode, setNextResponseMode] = useState<AttentionSlaPolicySnapshot['nextResponseMode']>('after_each_human_reply');
  const [nextResponseMinutes, setNextResponseMinutes] = useState(30);
  const [warningPercent, setWarningPercent] = useState(80);
  const [warningElapsedSeconds, setWarningElapsedSeconds] = useState<string>('600');
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [startTime, setStartTime] = useState('08:30');
  const [endTime, setEndTime] = useState('17:30');
  const [reason, setReason] = useState('Cập nhật khung giờ làm việc và mục tiêu phản hồi SLA');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [slaSubTab, setSlaSubTab] = useState<'queue' | 'settings'>('queue');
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
      northStart.request<AttentionPolicyResponseExt>('/v1/attention/policy', { signal: controller.signal, redirectOnForbidden: false }),
      northStart.request<{ items: AttentionObligationSummaryItem[] }>('/v1/attention/obligations?limit=50', { signal: controller.signal, redirectOnForbidden: false }),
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
          setWarningElapsedSeconds(
            typeof p.breachWarningElapsedSeconds === 'number' && Number.isFinite(p.breachWarningElapsedSeconds) && p.breachWarningElapsedSeconds > 0
              ? String(Math.round(p.breachWarningElapsedSeconds))
              : '',
          );
          const days = Object.entries(p.weeklySchedule ?? {})
            .filter(([, ivs]) => Array.isArray(ivs) && ivs.length > 0)
            .map(([day]) => Number(day))
            .filter((d) => d >= 1 && d <= 7);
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
        if (token !== epochRef.current || ticket !== northStart.generation || cause?.name === 'AbortError') return;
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

    return () => { epochRef.current += 1; controller.abort(); };
  }, [revision, generation]);

  const toggleDay = (day: number) => setWorkDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)));

  const trimmedWarningSeconds = warningElapsedSeconds.trim();
  const parsedWarningSeconds = trimmedWarningSeconds === '' ? null : Number(trimmedWarningSeconds);
  const validWarningSeconds = parsedWarningSeconds !== null && Number.isInteger(parsedWarningSeconds) && parsedWarningSeconds >= 1
    ? parsedWarningSeconds
    : null;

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

    const firstResponseTargetSeconds = Math.max(60, Math.round(firstResponseMinutes) * 60);
    let resolvedElapsedWarning: number | null = null;
    if (trimmedWarningSeconds !== '') {
      if (validWarningSeconds === null) {
        setSaveError('Cảnh báo sớm theo giây phải là số nguyên dương (VD: 600).');
        return;
      }
      if (validWarningSeconds >= firstResponseTargetSeconds) {
        setSaveError(`Cảnh báo sớm (${validWarningSeconds} giây) phải nhỏ hơn mục tiêu phản hồi đầu (${firstResponseTargetSeconds} giây).`);
        return;
      }
      resolvedElapsedWarning = validWarningSeconds;
    }

    const weeklySchedule: Record<string, Array<{ startMinute: number; endMinute: number }>> = {};
    for (const day of workDays) weeklySchedule[String(day)] = [{ startMinute, endMinute }];

    const payload = {
      archivePolicy: 'lifecycle_only' as const,
      breachWarningElapsedSeconds: resolvedElapsedWarning,
      breachWarningRatioPercent: Math.max(1, Math.min(99, Math.round(warningPercent))),
      clockMode,
      dstAmbiguityPolicy: policyResp?.active?.dstAmbiguityPolicy ?? ('reject_unknown' as const),
      enabled,
      expectedRevision: policyResp?.active?.policyRevision ?? 0,
      firstResponseTargetSeconds,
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
      const updated = await northStart.request<AttentionSlaPolicySnapshotExt>('/v1/attention/policy', {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      const warnSuffix = typeof updated.breachWarningElapsedSeconds === 'number' && updated.breachWarningElapsedSeconds > 0
        ? ` · Cảnh báo sớm: ${formatExactSecondsLabel(updated.breachWarningElapsedSeconds)}`
        : ` · Cảnh báo sớm: ${updated.breachWarningRatioPercent}%`;
      setSaveMessage(`Đã lưu chính sách SLA phiên bản #${updated.policyRevision} (${updated.ianaTimezone})${warnSuffix}.`);
      setRevision((v) => v + 1);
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

  const breaching = obligations.filter((o) => (o.effectiveLifecycleState ?? o.lifecycleState) === 'BREACHING');
  const openActive = obligations.filter((o) =>
    ['OPEN_SCHEDULED', 'OPEN_UNSCHEDULED', 'BREACHING', 'UNKNOWN'].includes(o.effectiveLifecycleState ?? o.lifecycleState),
  );
  const activePolicy = policyResp?.active ?? null;
  const activeWarningSummary = activePolicy
    ? (typeof activePolicy.breachWarningElapsedSeconds === 'number' && activePolicy.breachWarningElapsedSeconds > 0
      ? `Cảnh báo sớm: ${formatExactSecondsLabel(activePolicy.breachWarningElapsedSeconds)} · Múi giờ ${activePolicy.ianaTimezone}`
      : `Cảnh báo sớm: ${activePolicy.breachWarningRatioPercent}% mục tiêu · Múi giờ ${activePolicy.ianaTimezone}`)
    : 'Múi giờ mặc định: Asia/Ho_Chi_Minh';

  const policyConfigured = policyResp?.ownerPolicyStatus === 'CONFIGURED';
  const unscheduledCount = obligations.filter((o) => (o.effectiveLifecycleState ?? o.lifecycleState) === 'OPEN_UNSCHEDULED').length;
  const slaMetrics: MetricStripItem[] = [
    {
      key: 'policy-status',
      label: 'Trạng thái chính sách SLA',
      value: loading ? '…' : policyConfigured
        ? <StatusChip label={`Đã cấu hình · Rev #${activePolicy?.policyRevision ?? 1}`} tone={activePolicy?.enabled ? 'success' : 'neutral'} />
        : <StatusChip label={formatUnavailableState('not_configured')} tone="warning" />,
      hint: activeWarningSummary,
    },
    { key: 'open-obligations', label: 'Nghĩa vụ đang mở', value: loading ? '…' : openActive.length, hint: unscheduledCount > 0 ? `${unscheduledCount} chờ cấu hình hạn SLA` : 'Trong hạn theo chính sách hiện hành' },
    {
      key: 'breaching-obligations',
      label: 'Quá hạn SLA',
      value: loading ? '…' : (!policyConfigured && breaching.length === 0 ? 'Chưa đo' : breaching.length),
      tone: breaching.length > 0 ? 'danger' : !policyConfigured ? 'warning' : 'neutral',
      hint: policyConfigured ? 'Cần ưu tiên phản hồi của nhân sự phụ trách' : 'Chưa bật chính sách SLA nên chưa tính quá hạn',
    },
  ];

  return (
    <div className="space-y-5" data-testid="attention-sla-tab">
      <MetricStrip items={slaMetrics} />
      <ErrorNotice message={error} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div className="inline-flex gap-2" role="tablist" aria-label="Phân mục Attention SLA">
          <button
            type="button"
            role="tab"
            aria-selected={slaSubTab === 'queue'}
            onClick={() => setSlaSubTab('queue')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${slaSubTab === 'queue' ? 'bg-primary text-primary-foreground' : 'bg-muted/50 text-muted-foreground hover:text-foreground'}`}
          >
            Hàng đợi phản hồi ({obligations.length})
          </button>
          {canConfigure && (
            <button
              type="button"
              role="tab"
              aria-selected={slaSubTab === 'settings'}
              onClick={() => setSlaSubTab('settings')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${slaSubTab === 'settings' ? 'bg-primary text-primary-foreground' : 'bg-muted/50 text-muted-foreground hover:text-foreground'}`}
            >
              Cấu hình chính sách SLA
            </button>
          )}
        </div>
        <Button size="sm" variant="outline" disabled={loading} title={loading ? 'Đang tải danh sách nghĩa vụ phản hồi…' : 'Làm mới danh sách nghĩa vụ phản hồi'} onClick={() => setRevision((v) => v + 1)}>
          <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
        </Button>
      </div>

      {slaSubTab === 'queue' && (
        <Card className="border-border/80 shadow-panel">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="size-4 text-primary" aria-hidden="true" /> Hàng đợi nghĩa vụ phản hồi
            </CardTitle>
          </CardHeader>
          <CardContent aria-busy={loading}>
            <div aria-live="polite" aria-atomic="true">
              {loading && <p className="py-4 text-sm text-muted-foreground">Đang tải danh sách nghĩa vụ phản hồi…</p>}
            </div>
            {!loading && obligations.length === 0 && (
              <EmptyState title="Chưa có nghĩa vụ phản hồi đang mở">
                Nguồn dữ liệu ngoài chưa kết nối hoặc chưa phát sinh hội thoại chờ phản hồi.
              </EmptyState>
            )}
            {!loading && obligations.length > 0 && (
              <ul className="divide-y divide-border/60" data-testid="ops-sla-queue-list">
                {obligations.map((item) => {
                  const stateDisplay = formatObligationState(item.effectiveLifecycleState ?? item.lifecycleState);
                  const leadId = item.leadScope?.effectiveLeadId;
                  const customerName = item.customerDisplayName?.trim() || 'Khách chưa định danh';
                  const channelText = item.nativeChannel?.trim() || (item.conversationRef.sourceSystem === 'pancake' ? 'Pancake' : item.conversationRef.sourceSystem);
                  const waitMins = item.waitingMinutes;
                  const waitText = typeof waitMins === 'number' && Number.isFinite(waitMins)
                    ? waitMins < 60 ? `Chờ ${waitMins} phút` : waitMins < 1440 ? `Chờ ${Math.floor(waitMins / 60)} giờ` : `Chờ ${Math.floor(waitMins / 1440)} ngày`
                    : null;
                  return (
                    <li key={item.obligationId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{customerName}</span>
                          {item.pageName && <span className="text-muted-foreground">· {item.pageName}</span>}
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">{channelText}</span>
                          {waitText && <span className="font-medium text-amber-800 tabular-nums">{waitText}</span>}
                        </div>
                        <p className="mt-0.5 text-muted-foreground">
                          Hạn phản hồi: {item.dueAt ? formatDateTimeVi(item.dueAt) : (policyConfigured ? 'Không áp dụng hạn' : 'Chưa cấu hình chính sách SLA')}
                          {item.assigneeName ? ` · Phụ trách: ${item.assigneeName}` : ''}
                        </p>
                        <details className="mt-0.5 text-[11px] text-muted-foreground">
                          <summary className="cursor-pointer hover:text-foreground">Mã kỹ thuật ({formatShortCode(item.conversationRef.nativeConversationId)})</summary>
                          <p className="mt-0.5 break-all font-mono text-[10px]">
                            Conversation: {item.conversationRef.nativeConversationId}{item.conversationRef.pageId ? ` · Page: ${item.conversationRef.pageId}` : ''}
                          </p>
                        </details>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusChip label={stateDisplay.label} tone={stateDisplay.tone} />
                        <Button size="sm" variant="outline" className="h-7 text-xs" render={<Link to={`/inbox?conversationId=${encodeURIComponent(item.conversationRef.nativeConversationId)}`} />}>
                          Mở hội thoại <ArrowUpRight className="ml-1 size-3" />
                        </Button>
                        {leadId && (
                          <Button size="sm" variant="ghost" className="h-7 text-xs" render={<Link to={`/leads/${encodeURIComponent(leadId)}/show`} />}>
                            Mở Lead <ArrowUpRight className="ml-1 size-3" />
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
      )}

      {slaSubTab === 'settings' && canConfigure && (
        <Card className="border-border/80 shadow-panel" data-testid="attention-policy-form-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Cấu hình Múi giờ IANA &amp; Giờ làm việc SLA</CardTitle>
              <p className="text-xs text-muted-foreground">Sử dụng chuẩn múi giờ IANA (VD: Asia/Ho_Chi_Minh). Mỗi lần lưu tạo phiên bản mới có kiểm toán.</p>
            </CardHeader>
            <CardContent>
              <form className="space-y-3.5 text-xs" onSubmit={(event) => void savePolicy(event)} aria-busy={saving}>
                <ErrorNotice message={saveError} />
                <div aria-live="polite" aria-atomic="true">
                  {saveMessage && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">{saveMessage}</p>}
                </div>

                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                  Bật tính hạn phản hồi SLA theo chính sách này
                </label>

                <div className="grid gap-1.5">
                  <Label htmlFor="sla-timezone">Múi giờ IANA</Label>
                  <select id="sla-timezone" value={ianaTimezone} onChange={(e) => setIanaTimezone(e.target.value)} className={SELECT_CLASS}>
                    {COMMON_TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-clock-mode">Chế độ đồng hồ</Label>
                    <select id="sla-clock-mode" value={clockMode} onChange={(e) => setClockMode(e.target.value as AttentionSlaPolicySnapshot['clockMode'])} className={SELECT_CLASS}>
                      <option value="workspace_working_time">Giờ làm việc Workspace</option>
                      <option value="elapsed">Thời gian thực 24/7</option>
                      <option value="assignee_working_time">Giờ làm việc nhân sự</option>
                    </select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-rev-strategy">Áp dụng khi đổi phiên bản</Label>
                    <select id="sla-rev-strategy" value={revisionStrategy} onChange={(e) => setRevisionStrategy(e.target.value as AttentionSlaPolicySnapshot['revisionStrategy'])} className={SELECT_CLASS}>
                      <option value="freeze_snapshot">Giữ nguyên hạn cũ</option>
                      <option value="recompute_in_place">Tính lại trực tiếp</option>
                      <option value="conflict_manual_review">Đánh dấu rà soát thủ công</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-first-min">Phản hồi đầu (phút)</Label>
                    <Input id="sla-first-min" type="number" min={1} max={43200} value={firstResponseMinutes} onChange={(e) => setFirstResponseMinutes(Number(e.target.value) || 1)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-next-min">Phản hồi tiếp (phút)</Label>
                    <Input id="sla-next-min" type="number" min={1} max={43200} disabled={nextResponseMode === 'none'} value={nextResponseMinutes} onChange={(e) => setNextResponseMinutes(Number(e.target.value) || 1)} />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-warn-seconds">Cảnh báo sớm chính xác (giây)</Label>
                    <Input
                      id="sla-warn-seconds"
                      data-testid="sla-breach-warning-elapsed-seconds"
                      type="number"
                      min={1}
                      max={Math.max(1, firstResponseMinutes * 60 - 1)}
                      placeholder="VD: 600"
                      value={warningElapsedSeconds}
                      onChange={(e) => setWarningElapsedSeconds(e.target.value)}
                    />
                    <p className="text-[11px] text-muted-foreground" data-testid="sla-warning-elapsed-preview">
                      {validWarningSeconds !== null
                        ? `Ngưỡng hiện tại: ${formatExactSecondsLabel(validWarningSeconds)}`
                        : `Để trống để dùng tỷ lệ phần trăm dự phòng (${warningPercent}%).`}
                    </p>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sla-warn-pct">Tỷ lệ cảnh báo dự phòng (%)</Label>
                    <Input id="sla-warn-pct" type="number" min={1} max={99} value={warningPercent} onChange={(e) => setWarningPercent(Number(e.target.value) || 80)} />
                    <p className="text-[11px] text-muted-foreground">Tương thích ngược khi không đặt số giây cố định.</p>
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="sla-next-mode">Chu kỳ phản hồi tiếp theo</Label>
                  <select id="sla-next-mode" value={nextResponseMode} onChange={(e) => setNextResponseMode(e.target.value as AttentionSlaPolicySnapshot['nextResponseMode'])} className={SELECT_CLASS}>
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
                        <Button key={day} type="button" size="sm" variant={active ? 'default' : 'outline'} aria-pressed={active} className="h-7 px-2.5 text-xs" onClick={() => toggleDay(day)}>
                          {label}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5"><Label htmlFor="sla-start-time">Giờ bắt đầu</Label><Input id="sla-start-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></div>
                  <div className="grid gap-1.5"><Label htmlFor="sla-end-time">Giờ kết thúc</Label><Input id="sla-end-time" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></div>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="sla-reason">Lý do cập nhật kiểm toán</Label>
                  <Input id="sla-reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>

                <Button type="submit" disabled={saving} title={saving ? 'Đang lưu chính sách SLA…' : 'Lưu phiên bản chính sách SLA mới'} data-testid="save-attention-policy-button">
                  <Save className="mr-1.5 size-4" />
                  {saving ? 'Đang lưu chính sách…' : 'Lưu chính sách SLA'}
                </Button>
              </form>
            </CardContent>
          </Card>
      )}
    </div>
  );
}
