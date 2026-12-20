import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { labelChannel, labelPurpose, labelStatus } from '@/modules/operations/business-labels';
import { northStart } from '@/providers/north-start';
import type { CustomerConsentItem } from '@/api/governance-commercial-types';

interface Props {
  readonly customerId: string;
  readonly canEdit: boolean;
}

export function CustomerConsentPanel({ customerId, canEdit }: Props) {
  const [rev, setRev] = useState(0);
  const [channel, setChannel] = useState('all');
  const [purpose, setPurpose] = useState('marketing');
  const [status, setStatus] = useState<'granted' | 'opted_out' | 'unknown'>('opted_out');
  const [reason, setReason] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const history = useRemote<{ items: CustomerConsentItem[] }>(
    canEdit ? `/v1/governance/consent?customerId=${encodeURIComponent(customerId)}` : null,
    rev,
  );
  const evalMarketing = useRemote<{ allowed: boolean; status: string; blockedReason: string | null }>(
    canEdit ? `/v1/governance/consent/evaluate?customerId=${encodeURIComponent(customerId)}&channel=all&purpose=marketing` : null,
    rev,
  );
  const evalAi = useRemote<{ allowed: boolean; status: string; blockedReason: string | null }>(
    canEdit ? `/v1/governance/consent/evaluate?customerId=${encodeURIComponent(customerId)}&channel=ai&purpose=ai_training` : null,
    rev,
  );

  async function submitConsent(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/governance/consent', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({
          customerId,
          channel,
          purpose,
          status,
          reason: reason.trim(),
          ...(evidenceRef.trim() ? { evidenceRef: evidenceRef.trim() } : {}),
        }),
      });
      setReason('');
      setEvidenceRef('');
      setNotice('Đã ghi nhận bản ghi đồng ý / từ chối liên hệ mới.');
      setRev(v => v + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể lưu quyền riêng tư.');
    } finally {
      setBusy(false);
    }
  }

  const items = history.data?.items ?? [];

  if (!canEdit) {
    return (
      <div className="pt-2 text-xs" data-testid="c360-consent-panel">
        <EmptyState title="Giới hạn quyền xem sổ quyền riêng tư">
          Tài khoản hiện tại chỉ có quyền xem hồ sơ tổng quan — cần quyền Sales hoặc Quản lý để kiểm tra và ghi nhận sổ đồng ý / từ chối liên hệ.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-4 pt-2 text-xs" data-testid="c360-consent-panel">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border p-3">
          <p className="text-[11px] text-muted-foreground">Hiệu lực gửi tin Marketing (tất cả kênh)</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <strong className="text-sm text-[#17233B]">{evalMarketing.data?.allowed === false ? 'Đang chặn (Từ chối)' : 'Cho phép (theo điều kiện)'}</strong>
            <StatusChip label={labelStatus(evalMarketing.data?.status ?? 'unknown')} tone={evalMarketing.data?.allowed === false ? 'danger' : 'info'} dot={false} />
          </div>
          {evalMarketing.data?.blockedReason && <p className="mt-1 text-[11px] text-amber-800">{evalMarketing.data.blockedReason}</p>}
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-[11px] text-muted-foreground">Hiệu lực sử dụng dữ liệu huấn luyện AI</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <strong className="text-sm text-[#17233B]">{evalAi.data?.allowed ? 'Đã cấp quyền rõ ràng' : 'Mặc định từ chối / Chặn'}</strong>
            <StatusChip label={labelStatus(evalAi.data?.status ?? 'unknown')} tone={evalAi.data?.allowed ? 'success' : 'warning'} dot={false} />
          </div>
          {evalAi.data?.blockedReason && <p className="mt-1 text-[11px] text-muted-foreground">{evalAi.data.blockedReason}</p>}
        </div>
      </div>

      <ErrorNotice message={error || history.error} />
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">{notice}</p>}

      {canEdit && (
        <form onSubmit={e => void submitConsent(e)} className="grid gap-2.5 rounded-lg border bg-muted/20 p-3 sm:grid-cols-3">
          <div className="grid gap-1">
            <Label htmlFor="cn-ch" className="text-xs">Kênh</Label>
            <select id="cn-ch" value={channel} onChange={e => setChannel(e.target.value)} className="h-9 rounded-md border bg-background px-2">
              <option value="all">Tất cả kênh</option>
              <option value="phone">Điện thoại</option>
              <option value="email">Email</option>
              <option value="facebook">Facebook</option>
              <option value="tiktok">TikTok</option>
              <option value="zalo">Zalo</option>
              <option value="ai">AI</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cn-purpose" className="text-xs">Mục đích</Label>
            <select id="cn-purpose" value={purpose} onChange={e => setPurpose(e.target.value)} className="h-9 rounded-md border bg-background px-2">
              <option value="marketing">Marketing / Tin quảng bá</option>
              <option value="sales_outreach">Liên hệ tư vấn bán hàng</option>
              <option value="service_support">Hỗ trợ dịch vụ</option>
              <option value="ai_processing">Xử lý AI nội bộ</option>
              <option value="ai_training">Huấn luyện AI</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cn-status" className="text-xs">Trạng thái mới</Label>
            <select id="cn-status" value={status} onChange={e => setStatus(e.target.value as typeof status)} className="h-9 rounded-md border bg-background px-2" data-testid="consent-status-select">
              <option value="opted_out">Từ chối (Opt-out)</option>
              <option value="granted">Đồng ý (Granted)</option>
              <option value="unknown">Chưa rõ (Unknown)</option>
            </select>
          </div>
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="cn-reason" className="text-xs">Lý do / Yêu cầu khách hàng *</Label>
            <Input id="cn-reason" required value={reason} onChange={e => setReason(e.target.value)} placeholder="VD: Khách nhắn không muốn nhận tin quảng cáo" data-testid="consent-reason-input" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cn-ev" className="text-xs">Mã bằng chứng (tùy chọn)</Label>
            <Input id="cn-ev" value={evidenceRef} onChange={e => setEvidenceRef(e.target.value)} placeholder="VD: msg-id-123" />
          </div>
          <div className="flex justify-end sm:col-span-3">
            <Button type="submit" size="sm" disabled={busy} data-testid="consent-submit-btn">
              <ShieldCheck className="mr-1.5 size-3.5" aria-hidden="true" /> Ghi nhận sổ quyền riêng tư
            </Button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <EmptyState title="Chưa có bản ghi đồng ý / từ chối nào">
          Lịch sử thay đổi quyền liên hệ của khách hàng sẽ được lưu giữ đầy đủ tại đây.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {items.map(item => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5" data-testid={`consent-row-${item.id}`}>
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{labelChannel(item.channel)}</Badge>
                  <Badge variant="secondary">{labelPurpose(item.purpose)}</Badge>
                  <span className="font-medium text-[#17233B]">{item.reason}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{item.recordedAt.slice(0, 19).replace('T', ' ')}</p>
              </div>
              <StatusChip label={labelStatus(item.status)} tone={item.status === 'opted_out' ? 'danger' : item.status === 'granted' ? 'success' : 'neutral'} dot={false} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
