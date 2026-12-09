import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart } from '@/providers/north-start';

const observationsPath = '/v1/pilot/meta-observation-admissions/observations';
const nativeId = /^[1-9]\d{0,19}$/u;

type Observation = { leadId: string; nativeObservationId: string; firstReceiptId: string; firstSeenAt: string };
type DeliverySource = 'SIGNED_WEBHOOK' | 'FORM_DISCOVERY' | 'KNOWN_LEAD_RECOVERY' | 'UNKNOWN';
type Availability = 'PRESENT' | 'EMPTY' | 'UNKNOWN';
type Review = {
  formId: string;
  nativeLeadId: string;
  nativeObservationId: string;
  sourceCapturedAt: string;
  firstSeenAt: string;
  contactFieldAvailability: { email: Availability; phone_number: Availability };
  conflictingContactFields: ('email' | 'phone_number')[];
  timestampAgreement: 'MATCHED_IN_INSPECTED_DELIVERIES' | 'CONFLICT_IN_INSPECTED_DELIVERIES' | 'UNKNOWN';
  deliveryHistoryTruncated: boolean;
  deliveries: { receiptId: string; receivedAt: string; source: DeliverySource; syntheticContactReferenceAvailable: boolean }[];
  identityResolution: 'UNKNOWN';
  completeness: 'UNKNOWN';
};
const sources: Record<DeliverySource, string> = {
  SIGNED_WEBHOOK: 'Webhook đã ký', FORM_DISCOVERY: 'Khám phá theo form',
  KNOWN_LEAD_RECOVERY: 'Đọc lại lead provider', UNKNOWN: 'UNKNOWN',
};
const availability: Record<Availability, string> = { PRESENT: 'Có trường', EMPTY: 'Trống', UNKNOWN: 'UNKNOWN' };
const contactLabels = { email: 'Email', phone_number: 'Điện thoại' };
const agreement: Record<Review['timestampAgreement'], string> = {
  MATCHED_IN_INSPECTED_DELIVERIES: 'Khớp trong các lần nhận đã kiểm tra',
  CONFLICT_IN_INSPECTED_DELIVERIES: 'Có mâu thuẫn giữa các lần nhận', UNKNOWN: 'UNKNOWN',
};
const choiceCount = 100;

function readError(error: unknown) {
  const response = error as { status?: number; body?: { code?: string } } | null;
  if (response?.body?.code === 'META_ADMISSION_DISABLED') return 'Rà soát chưa được bật cho workspace này.';
  if (response?.status === 403) return 'Bạn không có quyền rà soát quan sát.';
  if (response?.status === 404 || response?.status === 422) return 'Không tìm thấy quan sát trong phạm vi hiện tại.';
  return 'Không thể tải bằng chứng. Hãy thử lại.';
}

export function MetaPreLeadReview({ receiptRevision }: { receiptRevision: number }) {
  const [scope, setScope] = useState<{ formId: string; items: readonly Observation[] }>();
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<Review>();
  const [loading, setLoading] = useState<'list' | 'detail'>();
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    active.current?.abort();
    setScope(undefined);
    setSelectedId('');
    setDetail(undefined);
    setError('');
    setLoading(undefined);
    return () => active.current?.abort();
  }, [receiptRevision]);

  async function execute<T>(mode: 'list' | 'detail', path: string, apply: (data: T) => void) {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setLoading(mode);
    setDetail(undefined);
    setError('');
    try {
      const data = await northStart.request<T>(path, { signal: request.signal, redirectOnForbidden: false });
      if (!request.signal.aborted) apply(data);
    } catch (cause) {
      if (!request.signal.aborted) setError(readError(cause));
    } finally {
      if (!request.signal.aborted) setLoading(undefined);
    }
  }

  function loadList() {
    setScope(undefined);
    setSelectedId('');
    void execute<{ formId: string; items: Observation[]; completeness: string }>('list', observationsPath, data => {
      if (!nativeId.test(data.formId) || data.completeness !== 'UNKNOWN' || !Array.isArray(data.items) || data.items.length > choiceCount ||
        data.items.some(row => !nativeId.test(row.leadId) || !row.nativeObservationId)) throw new Error('INVALID_REVIEW_QUEUE');
      setScope({ formId: data.formId, items: data.items });
    });
  }

  function inspect(row: Observation) {
    if (!scope) return;
    setSelectedId(row.nativeObservationId);
    void execute<Review>('detail', observationsPath + '/' + encodeURIComponent(row.leadId), data => {
      if (data.formId !== scope.formId || data.nativeLeadId !== row.leadId || data.nativeObservationId !== row.nativeObservationId ||
        data.completeness !== 'UNKNOWN' || data.identityResolution !== 'UNKNOWN' || !Array.isArray(data.deliveries) ||
        !Array.isArray(data.conflictingContactFields)) throw new Error('INVALID_REVIEW_SCOPE');
      setDetail(data);
    });
  }

  return <Card className="mb-6" role="region" aria-label="Rà soát Meta trước khi có Lead">
    <CardHeader><CardTitle>Rà soát Meta trước khi có Lead</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">Quan sát giả lập trong phạm vi form đã cấp quyền. Chỉ đọc bằng chứng; không hiển thị giá trị liên hệ.</p>
      <Button variant="outline" onClick={loadList} disabled={loading === 'list'}>Tải hàng đợi rà soát</Button>
      {loading && <p role="status">{loading === 'list' ? 'Đang tải hàng đợi…' : 'Đang kiểm tra bằng chứng…'}</p>}
      {error && <p role="alert">{error}</p>}
      {scope && <div className="space-y-2">
        <p className="text-sm">Form {scope.formId} · Độ đầy đủ: UNKNOWN</p>
        {scope.items.length === 0 && <p>Chưa có quan sát trong phạm vi rà soát.</p>}
        {scope.items.length > 0 && <ul className="space-y-2">{scope.items.map(row => <li key={row.nativeObservationId}>
          <Button variant="outline" aria-pressed={selectedId === row.nativeObservationId} onClick={() => inspect(row)}>
            Rà soát quan sát Meta {row.leadId}
          </Button>
        </li>)}</ul>}
      </div>}
      {detail && <section className="space-y-3 rounded-lg border p-3 text-sm" aria-label="Bằng chứng trước khi có Lead">
        <h3 className="font-semibold">Quan sát Meta {detail.nativeLeadId}</h3>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div><dt>Provider ghi nhận (UTC)</dt><dd>{detail.sourceCapturedAt}</dd></div>
          <div><dt>Workspace thấy lần đầu (UTC)</dt><dd>{detail.firstSeenAt}</dd></div>
          <div><dt>Đối chiếu thời gian</dt><dd>{agreement[detail.timestampAgreement] ?? 'UNKNOWN'}</dd></div>
          <div><dt>Danh tính / Độ đầy đủ</dt><dd>UNKNOWN / UNKNOWN</dd></div>
          <div><dt>Trường email</dt><dd>{availability[detail.contactFieldAvailability?.email] ?? 'UNKNOWN'}</dd></div>
          <div><dt>Trường điện thoại</dt><dd>{availability[detail.contactFieldAvailability?.phone_number] ?? 'UNKNOWN'}</dd></div>
        </dl>
        {detail.conflictingContactFields.length > 0 &&
          <p role="status">Trường có mâu thuẫn: {detail.conflictingContactFields.map(field => contactLabels[field] ?? 'UNKNOWN').join(', ')}.</p>}
        {detail.deliveryHistoryTruncated && <p>Chỉ hiển thị một phần lịch sử. Không thể kết luận đã kiểm tra đầy đủ.</p>}
        <h4 className="font-semibold">Biên nhận đã kiểm tra</h4>
        {detail.deliveries.length === 0 ? <p>Chưa có biên nhận trong phạm vi.</p> :
          <ul className="space-y-2">{detail.deliveries.map(delivery => <li key={delivery.receiptId} className="break-words border-t pt-2">
            <p>{sources[delivery.source] ?? 'UNKNOWN'} · {delivery.receivedAt}</p>
            <p className="font-mono text-xs">{delivery.receiptId}</p>
            <p>{delivery.source === 'SIGNED_WEBHOOK' && delivery.syntheticContactReferenceAvailable === true
              ? 'Đủ điều kiện tham chiếu liên hệ giả lập' : 'Chưa đủ điều kiện tham chiếu liên hệ'}</p>
          </li>)}</ul>}
      </section>}
    </CardContent>
  </Card>;
}
