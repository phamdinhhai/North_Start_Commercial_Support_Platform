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
interface ProposalResult { readonly kind: 'proposed' | 'replayed_inactive' | 'refused'; readonly proposal?: { proposalId: string; proposedRecipientUserId: string }; readonly code?: string }

/** Existing-Lead qualification projection. Technical provider IDs are never entered by hand here. */
export function LeadQualificationPanel({ leadId, version, sourceEvidenceRef }: { leadId: string; version: number; sourceEvidenceRef?: string }) {
  const [current, setCurrent] = useState<QualificationResponse>();
  const [requirements, setRequirements] = useState('');
  const [decision, setDecision] = useState<'qualified' | 'rejected' | 'deferred'>('qualified');
  const [busy, setBusy] = useState(false);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [proposal, setProposal] = useState<ProposalResult>();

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
    setBusy(true); setError(''); setNotice('');
    try {
      // This existing-Lead path deliberately requires server-admitted observation references.
      setError('Cần observation admission reference từ signed Meta review; không nhập thủ công provider identity.');
    } finally { setBusy(false); }
  }

  async function proposeDistribution() {
    if (current?.item?.decision !== 'qualified' || proposalBusy) return;
    setProposalBusy(true); setError(''); setProposal(undefined);
    try {
      const result = await northStart.request<ProposalResult>('/v1/distribution/proposals', {
        method: 'POST', redirectOnForbidden: false,
        body: JSON.stringify({ leadId, idempotencyKey: `qualification-distribution-${leadId}-${version}` }),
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
      : <form className="mt-4 grid gap-3" onSubmit={submit}><p className="rounded bg-amber-50 p-3 text-xs leading-5 text-amber-900">Chưa có qualification được admission-bound. Không thể nhập thủ công provider ID hoặc contact để vượt qua evidence boundary.</p><label className="grid gap-1 text-sm">Customer requirement / reason<textarea className="rounded border px-2 py-1" rows={2} maxLength={2000} value={requirements} onChange={event => setRequirements(event.target.value)} /></label><div className="flex flex-wrap gap-2"><select className="rounded border px-2 py-1 text-sm" value={decision} onChange={event => setDecision(event.target.value as typeof decision)}><option value="qualified">Qualified</option><option value="deferred">Defer</option><option value="rejected">Reject</option></select><Button type="submit" disabled={busy || !sourceEvidenceRef}>{busy ? 'Đang kiểm tra…' : 'Cần admission reference'}</Button></div></form>}
  </section>;
}
