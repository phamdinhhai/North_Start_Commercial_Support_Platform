import { useEffect, useState } from 'react';
import { ErrorNotice } from '@/app/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart } from '@/providers/north-start';

interface QualificationTarget {
  readonly connectionId: string;
  readonly providerSurface: string;
  readonly accountId: string;
  readonly target: Readonly<Record<string, string>>;
  readonly credential?: { readonly state: string };
}
interface QualificationRow {
  readonly leadId: string;
  readonly createdAt: string;
  readonly nativeObservationId: string;
  readonly firstSeenAt: string;
  readonly firstReceiptId: string;
}
interface QualificationDetail extends QualificationRow {
  readonly pageId: string;
  readonly formId: string;
  readonly deliveries: readonly {
    readonly receiptId: string;
    readonly connectionId: string;
    readonly captureId: string;
    readonly receivedAt: string;
    readonly source: string;
  }[];
  readonly deliveryHistoryTruncated: boolean;
  readonly timestampAgreement: 'MATCHED_IN_INSPECTED_DELIVERIES' | 'CONFLICT_IN_INSPECTED_DELIVERIES' | 'UNKNOWN';
  readonly completeness: 'UNKNOWN';
}
interface Grant { readonly token: string; readonly enrollmentId: string; readonly expiresAt: string }

function validTarget(target: QualificationTarget | undefined, workspaceId: string, targetsWorkspace?: string) {
  return Boolean(target && targetsWorkspace === workspaceId && target.providerSurface === 'meta-lead-forms' &&
    /^fixture-[1-9]\d{0,19}$/u.test(target.target.formId ?? '') && target.credential &&
    ['READY', 'EXPIRED'].includes(target.credential.state));
}

export function MetaLeadQualificationPanel({ workspaceId }: { workspaceId: string }) {
  const [targets, setTargets] = useState<{ workspaceId: string; items: readonly QualificationTarget[] }>();
  const [selected, setSelected] = useState('');
  const [rows, setRows] = useState<readonly QualificationRow[]>([]);
  const [detail, setDetail] = useState<QualificationDetail>();
  const [grant, setGrant] = useState<Grant>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const target = targets?.items.find(item => item.connectionId === selected);
  const usable = validTarget(target, workspaceId, targets?.workspaceId);

  useEffect(() => {
    let active = true;
    northStart.request<{ workspaceId: string; items: readonly QualificationTarget[] }>('/v1/integration/provider-read/targets')
      .then(value => { if (active) setTargets(value); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'QUALIFICATION_UNAVAILABLE'); });
    return () => { active = false; };
  }, [workspaceId]);

  async function loadList() {
    if (!target || !usable || loading) return;
    setLoading(true); setError(''); setDetail(undefined);
    try {
      const currentGrant = grant && Date.parse(grant.expiresAt) > Date.now() ? grant :
        await northStart.request<Grant>('/v1/integration/enrollments', {
          method: 'POST', body: JSON.stringify({ connectionId: target.connectionId }), redirectOnForbidden: false,
        });
      setGrant(currentGrant);
      const response = await fetch('/v1/hybrid/meta-lead-ads/fixture/observations', {
        credentials: 'omit', cache: 'no-store', headers: { Authorization: 'Bearer ' + currentGrant.token },
      });
      const body = await response.json() as { items?: readonly QualificationRow[]; code?: string };
      if (!response.ok || !Array.isArray(body.items)) throw new Error(body.code ?? 'QUALIFICATION_READ_FAILED');
      setRows(body.items);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'QUALIFICATION_READ_FAILED'); }
    finally { setLoading(false); }
  }

  async function loadDetail(row: QualificationRow) {
    if (!grant || loading) return;
    setLoading(true); setError('');
    try {
      const response = await fetch('/v1/hybrid/meta-lead-ads/fixture/observations/' + encodeURIComponent(row.leadId), {
        credentials: 'omit', cache: 'no-store', headers: { Authorization: 'Bearer ' + grant.token },
      });
      const body = await response.json() as QualificationDetail & { code?: string };
      if (!response.ok || body.completeness !== 'UNKNOWN') throw new Error(body.code ?? 'INVALID_RESPONSE');
      setDetail(body);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'QUALIFICATION_READ_FAILED'); }
    finally { setLoading(false); }
  }

  return <Card className="mb-6">
    <CardHeader><CardTitle className="text-base">Rà soát Meta Lead Ads</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-xs text-muted-foreground">Chỉ đọc quan sát synthetic đã có receipt. Không tự tạo Lead, không hợp nhất định danh và không phân công trách nhiệm.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">Form đã cấp quyền
          <select className="rounded-md border bg-background px-3 py-2" value={selected} disabled={loading} onChange={event => { setSelected(event.target.value); setRows([]); setDetail(undefined); setGrant(undefined); }}>
            <option value="">Chọn Meta Lead Form</option>
            {targets?.items.filter(item => item.providerSurface === 'meta-lead-forms').map(item =>
              <option key={item.connectionId} value={item.connectionId}>{item.accountId} · {item.target.formId} · {item.credential?.state ?? 'UNKNOWN'}</option>)}
          </select>
        </label>
        <Button type="button" variant="outline" disabled={!usable || loading} onClick={() => void loadList()}>{loading ? 'Đang tải…' : 'Tải quan sát'}</Button>
      </div>
      {error && <ErrorNotice message={error} />}
      {selected && !usable && <p role="status" className="text-xs text-muted-foreground">Form chưa sẵn sàng hoặc quyền đọc không khả dụng. Độ đầy đủ: UNKNOWN.</p>}
      {rows.length > 0 && <div className="grid gap-2">
        <p className="text-xs text-muted-foreground">{rows.length} quan sát trong giới hạn 100; lịch sử provider không được coi là đầy đủ.</p>
        {rows.map(row => <button type="button" key={row.nativeObservationId} className="rounded-lg border p-3 text-left text-sm hover:bg-muted/50" disabled={loading} onClick={() => void loadDetail(row)}>
          <span className="font-medium">Lead provider {row.leadId}</span><span className="block text-xs text-muted-foreground">Tạo {row.createdAt} · First receipt {row.firstReceiptId}</span>
        </button>)}
      </div>}
      {detail && <section className="rounded-lg border bg-muted/30 p-3 text-sm" aria-label="Chi tiết quan sát Meta Lead">
        <p className="font-semibold">Chi tiết {detail.leadId}</p>
        <dl className="mt-2 space-y-1 text-xs text-muted-foreground"><div><dt className="inline font-medium">Page/Form </dt><dd className="inline">{detail.pageId} / {detail.formId}</dd></div><div><dt className="inline font-medium">Delivery đã kiểm tra </dt><dd className="inline">{detail.deliveries.length}{detail.deliveryHistoryTruncated ? ' · lịch sử bị giới hạn' : ''}</dd></div><div><dt className="inline font-medium">Thời gian </dt><dd className="inline">{detail.timestampAgreement}</dd></div><div><dt className="inline font-medium">Độ đầy đủ </dt><dd className="inline">{detail.completeness}</dd></div></dl>
      </section>}
    </CardContent>
  </Card>;
}
