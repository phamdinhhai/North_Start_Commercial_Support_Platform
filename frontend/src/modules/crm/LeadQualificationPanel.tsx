import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';

interface QualificationRecord {
  readonly decision: 'qualified' | 'rejected' | 'deferred';
  readonly contactKind: string;
  readonly contactValidity: string;
  readonly nativeObservationId: string;
  readonly providerLeadId: string;
  readonly recordedAt: string;
}
interface QualificationResponse { readonly item?: QualificationRecord; readonly completeness: 'UNKNOWN' }

export function LeadQualificationPanel({ leadId, version, sourceEvidenceRef }: { leadId: string; version: number; sourceEvidenceRef?: string }) {
  const [current, setCurrent] = useState<QualificationResponse>();
  const [decision, setDecision] = useState<'qualified' | 'rejected' | 'deferred'>('qualified');
  const [contactKind, setContactKind] = useState<'phone' | 'email' | 'unknown'>('unknown');
  const [contactValidity, setContactValidity] = useState<'valid' | 'invalid' | 'unknown'>('unknown');
  const [contactValue, setContactValue] = useState('');
  const [observationId, setObservationId] = useState('');
  const [providerLeadId, setProviderLeadId] = useState('');
  const [requirements, setRequirements] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    northStart.request<QualificationResponse>('/v1/pilot/leads/' + encodeURIComponent(leadId) + '/qualification')
      .then(value => { if (active) setCurrent(value); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'QUALIFICATION_UNAVAILABLE'); });
    return () => { active = false; };
  }, [leadId, version]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sourceEvidenceRef) { setError('Chưa có source evidence gắn với Lead; không thể ghi nhận qualification.'); return; }
    if (contactKind !== 'unknown' && !contactValue.trim()) { setError('Cần giá trị contact hoặc chọn UNKNOWN.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await northStart.request<{ record: QualificationRecord }>('/v1/pilot/leads/' + encodeURIComponent(leadId) + '/qualification', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({
          nativeObservationId: observationId.trim(), providerLeadId: providerLeadId.trim(), sourceEvidenceRef,
          contactKind, ...(contactKind !== 'unknown' ? { contactValue: contactValue.trim() } : {}), contactValidity,
          ...(requirements.trim() ? { requirements: requirements.trim() } : {}), decision,
          expectedLeadVersion: version, idempotencyKey: 'qualification-' + leadId + '-' + version + '-' + decision,
        }),
      });
      setCurrent({ item: result.record, completeness: 'UNKNOWN' });
      setNotice('Đã ghi nhận qualification và liên kết tường minh với Lead hiện tại. Chưa tự phân bổ hoặc bàn giao.');
    } catch (cause: any) {
      setError(cause?.status === 409 ? 'Hồ sơ đã thay đổi. Tải lại Lead trước khi ghi nhận.' : cause?.message ?? 'Không thể ghi nhận qualification.');
    } finally { setBusy(false); }
  }

  return <section className="mt-5 rounded-xl border p-4" aria-label="Marketing qualification">
    <h2 className="text-base font-semibold">Qualification Marketing</h2>
    <p className="mt-1 text-xs leading-5 text-muted-foreground">Quyết định của người dùng dựa trên observation và source evidence đã có. Không tự tạo Lead, không merge Customer, không tự phân bổ.</p>
    {error && <ErrorNotice message={error} />}
    {notice && <p role="status" className="mt-3 rounded bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
    {current?.item && <p className="mt-3 text-sm">Quyết định gần nhất: <strong>{current.item.decision}</strong> · contact {current.item.contactKind}/{current.item.contactValidity} · {current.item.recordedAt}</p>}
    {!current?.item && <form className="mt-4 grid gap-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Native observation ID<input className="rounded border px-2 py-1" required value={observationId} onChange={event => setObservationId(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">Provider Lead ID<input className="rounded border px-2 py-1" required value={providerLeadId} onChange={event => setProviderLeadId(event.target.value)} /></label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">Contact kind<select className="rounded border px-2 py-1" value={contactKind} onChange={event => setContactKind(event.target.value as typeof contactKind)}><option value="unknown">UNKNOWN</option><option value="phone">Phone</option><option value="email">Email</option></select></label>
        <label className="grid gap-1 text-sm">Contact value<input className="rounded border px-2 py-1" value={contactValue} onChange={event => setContactValue(event.target.value)} disabled={contactKind === 'unknown'} /></label>
        <label className="grid gap-1 text-sm">Contact validity<select className="rounded border px-2 py-1" value={contactValidity} onChange={event => setContactValidity(event.target.value as typeof contactValidity)}><option value="unknown">UNKNOWN</option><option value="valid">Valid format</option><option value="invalid">Invalid format</option></select></label>
      </div>
      <label className="grid gap-1 text-sm">Customer requirement / reason<textarea className="rounded border px-2 py-1" rows={2} maxLength={2000} value={requirements} onChange={event => setRequirements(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2"><select className="rounded border px-2 py-1 text-sm" value={decision} onChange={event => setDecision(event.target.value as typeof decision)}><option value="qualified">Qualified</option><option value="deferred">Defer</option><option value="rejected">Reject</option></select><Button type="submit" disabled={busy || !sourceEvidenceRef}>{busy ? 'Đang ghi…' : 'Ghi nhận qualification'}</Button></div>
    </form>}
  </section>;
}
