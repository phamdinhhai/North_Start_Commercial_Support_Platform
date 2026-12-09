import { useState } from 'react';
import { FileText, History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, useRemote } from '@/app/shared';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';

interface AuditEntry {
  id: string;
  actor: string;
  eventType: string;
  previousValue?: string | null;
  newValue?: string | null;
  reason?: string | null;
  timestamp: string;
}

interface EvidenceEntry {
  envelopeId: string;
  sourceCapturedAt?: string;
  ingestedAt?: string;
  rawPayload?: { utterance?: string; speaker?: 'customer' | 'staff' | null };
  truncated?: boolean;
}

interface HistoryResponse {
  history?: AuditEntry[];
  items?: EvidenceEntry[];
}

const auditLabels: Readonly<Record<string, string>> = {
  lead_created: 'Tiếp nhận hồ sơ',
  lead_transition: 'Cập nhật trạng thái',
  context_revised: 'Bổ sung ngữ cảnh',
  handoff_created: 'Tạo bàn giao',
  work_created: 'Tạo công việc',
  work_accepted: 'Nhận bàn giao',
  work_completed: 'Hoàn thành công việc',
  work_rescheduled: 'Dời lịch công việc',
  work_reopened: 'Mở công việc kế tiếp',
  outcome_created: 'Ghi nhận kết quả',
  outcome_corrected: 'Đính chính kết quả',
  evidence_accessed: 'Xem bằng chứng nguồn',
  contact_attempt_recorded: 'Ghi nhận lần liên hệ',
  external_no_observation: 'Chưa có quan sát từ nguồn ngoài',
};

const valueLabels: Readonly<Record<string, string>> = {
  New: 'Mới', Accepted: 'Đã tiếp nhận', Contacting: 'Đang liên hệ',
  FollowUp: 'Theo dõi', 'Follow-up': 'Theo dõi', Won: 'Thắng', Lost: 'Mất cơ hội',
  Unknown: 'Chưa xác định',
};

function RecordedTime({ value }: { value?: string }) {
  const parsed = value ? Date.parse(value) : NaN;
  return value && Number.isFinite(parsed)
    ? <time dateTime={value}>{new Date(parsed).toLocaleString('vi-VN')}</time>
    : 'Chưa rõ thời điểm';
}

export function LeadReadableAuditTimeline({
  leadId, revision, canInspectRaw, assignees,
}: {
  leadId: string;
  revision: number;
  canInspectRaw: boolean;
  assignees: ReadonlyMap<string, AuthorizedAssigneeEntry>;
}) {
  const [kind, setKind] = useState<'timeline' | 'evidence'>('timeline');
  const { data, error, loading } = useRemote<HistoryResponse>(
    '/v1/pilot/leads/' + encodeURIComponent(leadId) + '/' + kind, revision,
  );

  return <Card>
    <CardHeader>
      <CardTitle className="text-base">Lịch sử kiểm toán</CardTitle>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant={kind === 'timeline' ? 'default' : 'outline'} aria-pressed={kind === 'timeline'} onClick={() => setKind('timeline')}><History /> Nhật ký</Button>
        <Button size="sm" variant={kind === 'evidence' ? 'default' : 'outline'} aria-pressed={kind === 'evidence'} onClick={() => setKind('evidence')}><FileText /> Bằng chứng gốc</Button>
      </div>
    </CardHeader>
    <CardContent data-testid="lead-audit-timeline">
      <ErrorNotice message={error} />
      {loading && <p role="status" className="text-sm">Đang tải…</p>}
      {!loading && !error && kind === 'timeline' && (
        data?.history?.length ? <ol className="space-y-3">
          {[...data.history].reverse().map(event => <li key={event.id} className="border-l-2 pl-3">
            <p className="text-sm font-medium">{Object.hasOwn(auditLabels, event.eventType) ? auditLabels[event.eventType] : 'Cập nhật hồ sơ'}</p>
            <p className="text-xs text-muted-foreground">
              {resolveAssigneeDisplayName(event.actor, assignees, { emptyLabel: 'Chưa rõ người thực hiện' })} · <RecordedTime value={event.timestamp} />
            </p>
            {event.eventType === 'lead_transition' && <p className="mt-1 text-sm">
              {valueLabels[event.previousValue ?? ''] ?? 'Chưa xác định'} → {valueLabels[event.newValue ?? ''] ?? 'Chưa xác định'}
            </p>}
            {event.reason && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{event.reason}</p>}
          </li>)}
        </ol> : <p className="text-sm text-muted-foreground">Chưa có sự kiện kiểm toán.</p>
      )}
      {!loading && !error && kind === 'evidence' && (
        data?.items?.length ? <ul className="space-y-3">
          {data.items.map(item => <li key={item.envelopeId} className="rounded-lg border p-3 text-sm">
            <p className="text-xs text-muted-foreground">Tiếp nhận · <RecordedTime value={item.ingestedAt} /></p>
            <p className="text-xs text-muted-foreground">Ghi nhận tại nguồn · <RecordedTime value={item.sourceCapturedAt} /></p>
            {item.rawPayload?.speaker && <p className="mt-2 font-medium">{item.rawPayload.speaker === 'customer' ? 'Khách hàng' : 'Nhân sự'}</p>}
            <p className="mt-1 whitespace-pre-wrap break-words">{item.rawPayload?.utterance || 'Chưa có nội dung hội thoại.'}</p>
            {item.truncated && <p className="mt-1 text-xs text-muted-foreground">Nội dung hiển thị đã được rút gọn.</p>}
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">Chưa có bằng chứng nguồn.</p>
      )}
      {canInspectRaw && data && !loading && !error && <details key={kind} className="mt-4 text-xs">
        <summary className="cursor-pointer font-medium">Xem dữ liệu kỹ thuật</summary>
        <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3">{JSON.stringify(data, null, 2)}</pre>
      </details>}
    </CardContent>
  </Card>;
}
