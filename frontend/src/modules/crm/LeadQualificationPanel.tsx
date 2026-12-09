import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';

interface QualificationRecord {
  readonly decision: 'qualified' | 'rejected' | 'deferred';
  readonly sourceEvidenceRef: string;
  readonly contactKind: string;
  readonly contactValidity: string;
  readonly nativeObservationId: string;
  readonly providerLeadId: string;
  readonly recordedAt: string;
}
interface QualificationResponse { readonly item?: QualificationRecord; readonly completeness: 'UNKNOWN' }
interface ProposalResult { readonly kind: 'proposed' | 'replayed_inactive' | 'refused'; readonly proposal?: { proposalId: string; proposedRecipientUserId: string }; readonly code?: string }
interface Observation { readonly formId: string; readonly leadId: string; readonly nativeObservationId: string; readonly firstReceiptId: string; readonly eligibleReceiptId?: string; readonly createdAt: string }
interface AdmissionResult { readonly record: { readonly commercialEnvelopeId: string; readonly nativeObservationId: string; readonly providerLeadId: string; readonly receiptId: string }; readonly contactKind: 'email' }
interface ProtectedContact { readonly kind: 'email'; readonly value: string; readonly provenance: { readonly workspaceId: string; readonly nativeObservationId: string; readonly receiptId: string } }

/** Existing-Lead qualification projection. Technical provider IDs are never entered by hand here. */
export function LeadQualificationPanel({ leadId, version, sourceEvidenceRef, onQualified }: { leadId: string; version: number; sourceEvidenceRef?: string; onQualified: () => void }) {
  const [current, setCurrent] = useState<QualificationResponse>();
  const [observations, setObservations] = useState<Observation[]>([]);
  const [selectedObservation, setSelectedObservation] = useState('');
  const [admission, setAdmission] = useState<AdmissionResult>();
  const [requirements, setRequirements] = useState('');
  const [decision, setDecision] = useState<'qualified' | 'rejected' | 'deferred'>('qualified');
  const [busy, setBusy] = useState(false);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [proposal, setProposal] = useState<ProposalResult>();
  const qualificationIntent = current?.item ? `${current.item.nativeObservationId}-${current.item.decision}-${current.item.recordedAt}` : undefined;

  useEffect(() => {
    let active = true;
    Promise.all([
      northStart.request<QualificationResponse>('/v1/pilot/leads/' + encodeURIComponent(leadId) + '/qualification'),
      northStart.request<{ items: Observation[] }>('/v1/pilot/meta-observation-admissions/observations'),
    ]).then(([qualification, queue]) => {
      if (!Array.isArray(queue?.items)) throw new Error('QUALIFICATION_OBSERVATIONS_UNAVAILABLE');
      if (active) { setCurrent(qualification); setObservations(queue.items); }
    })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'QUALIFICATION_UNAVAILABLE'); });
    return () => { active = false; };
  }, [leadId, version]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sourceEvidenceRef || !selectedObservation) { setError('Chọn observation đã được scope từ Meta review trước khi qualification.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const observation = observations.find(item => item.nativeObservationId === selectedObservation);
      if (!observation) throw new Error('OBSERVATION_NOT_FOUND');
      const admitted = await northStart.request<AdmissionResult>('/v1/pilot/meta-observation-admissions', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ formId: observation.formId, nativeLeadId: observation.leadId, receiptId: observation.eligibleReceiptId ?? observation.firstReceiptId, leadId, expectedLeadVersion: version, idempotencyKey: `meta-admission-${leadId}-${observation.nativeObservationId}` }),
      });
      setAdmission(admitted);
      const contact = await northStart.request<ProtectedContact>('/v1/pilot/meta-observation-admissions/contact', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ formId: observation.formId, nativeLeadId: observation.leadId, leadId, receiptId: admitted.record.receiptId }),
      });
      const result = await northStart.request<{ record: QualificationRecord }>('/v1/pilot/leads/' + encodeURIComponent(leadId) + '/qualification', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ nativeObservationId: admitted.record.nativeObservationId, providerLeadId: admitted.record.providerLeadId, sourceEvidenceRef: admitted.record.commercialEnvelopeId, contactKind: contact.kind, contactValue: contact.value, contactValidity: 'valid', ...(requirements.trim() ? { requirements: requirements.trim() } : {}), decision, expectedLeadVersion: version, idempotencyKey: `qualification-${leadId}-${admitted.record.nativeObservationId}-${decision}` }),
      });
      setCurrent({ item: result.record, completeness: 'UNKNOWN' }); onQualified(); setNotice('Đã admission và ghi nhận qualification. Chưa tự phân bổ hoặc bàn giao.');
    } catch (cause: any) { setError(cause?.message ?? 'Không thể admission/qualification observation.'); }
    finally { setBusy(false); }
  }

  async function proposeDistribution() {
    if (current?.item?.decision !== 'qualified' || proposalBusy) return;
    setProposalBusy(true); setError(''); setProposal(undefined);
    try {
      const result = await northStart.request<ProposalResult>('/v1/distribution/proposals', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ leadId, workflow: 'j02', idempotencyKey: `qualification-distribution-${leadId}-${qualificationIntent}` }),
      });
      setProposal(result);
    } catch (cause: any) { setError(cause?.message ?? 'Không thể tạo đề xuất phân phối.'); }
    finally { setProposalBusy(false); }
  }

  return <section className="mt-5 rounded-xl border p-4" aria-label="Marketing qualification">
    <h2 className="text-base font-semibold">Qualification Marketing</h2>
    <p className="mt-1 text-xs leading-5 text-muted-foreground">Observation và contact phải đến từ signed provider receipt và Core admission. Ownership, consent và Customer identity vẫn UNKNOWN.</p>
    {error && <ErrorNotice message={error} />}
    {notice && <p role="status" className="mt-3 rounded bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
    {current?.item
      ? <div className="mt-3 space-y-3 text-sm"><p>Quyết định gần nhất: <strong>{current.item.decision}</strong> · contact {current.item.contactKind}/{current.item.contactValidity} · {current.item.recordedAt}</p>
        {current.item.decision === 'qualified' && <div className="rounded bg-slate-50 p-3"><p className="text-xs text-muted-foreground">Đề xuất phân phối không thay đổi trách nhiệm. Handoff và RecipientAcceptance vẫn bắt buộc.</p><Button className="mt-2" size="sm" variant="outline" disabled={proposalBusy} onClick={() => void proposeDistribution()}>{proposalBusy ? 'Đang tạo…' : 'Tạo đề xuất phân phối'}</Button>{proposal && <p role="status" className="mt-2 text-xs">{proposal.kind === 'proposed' ? `Đề xuất ${proposal.proposal?.proposalId} cho ${proposal.proposal?.proposedRecipientUserId}.` : `Trạng thái: ${proposal.kind}${proposal.code ? ` · ${proposal.code}` : ''}.`}</p>}</div>}
      </div>
      : <form className="mt-4 grid gap-3" onSubmit={submit}><label className="grid gap-1 text-sm">Observation đã được scope<select className="rounded border px-2 py-1" required value={selectedObservation} onChange={event => setSelectedObservation(event.target.value)}><option value="">Chọn observation…</option>{observations.map(item => <option key={item.nativeObservationId} value={item.nativeObservationId}>{item.leadId} · {item.createdAt} · receipt {item.eligibleReceiptId ?? item.firstReceiptId}</option>)}</select></label><p className="rounded bg-amber-50 p-3 text-xs leading-5 text-amber-900">Core sẽ gọi admission và resolver server-side. Không nhập thủ công provider ID/contact.</p><label className="grid gap-1 text-sm">Customer requirement / reason<textarea className="rounded border px-2 py-1" rows={2} maxLength={2000} value={requirements} onChange={event => setRequirements(event.target.value)} /></label><div className="flex flex-wrap gap-2"><select className="rounded border px-2 py-1 text-sm" value={decision} onChange={event => setDecision(event.target.value as typeof decision)}><option value="qualified">Qualified</option><option value="deferred">Defer</option><option value="rejected">Reject</option></select><Button type="submit" disabled={busy || !sourceEvidenceRef}>{busy ? 'Đang admission…' : 'Admission và ghi nhận qualification'}</Button></div></form>}
  </section>;
}
