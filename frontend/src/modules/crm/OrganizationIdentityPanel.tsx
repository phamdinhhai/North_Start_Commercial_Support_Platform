import { useState, type FormEvent } from 'react';
import { Building2, Plus, ShieldAlert, Unlink2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';

interface OrganizationItem {
  readonly id: string;
  readonly displayName: string;
  readonly organizationKind: 'school' | 'corporate_sponsor' | 'household' | 'partner' | 'other';
  readonly notes: string | null;
}

interface IdentityCandidateItem {
  readonly id: string;
  readonly sourceEntityType: string;
  readonly sourceEntityId: string;
  readonly matchedEntityType: string;
  readonly matchedEntityId: string;
  readonly matchSignal: string;
  readonly rationale: string;
  readonly status: 'pending_review' | 'linked' | 'dismissed';
  readonly dismissReasonCode: string | null;
}

interface IdentityLinkItem {
  readonly id: string;
  readonly linkType: string;
  readonly sourceEntityRef: string;
  readonly targetEntityRef: string;
  readonly reason: string;
  readonly status: 'active' | 'unlinked';
  readonly hasDownstreamReference: boolean;
}

const ORG_KIND_LABELS: Record<OrganizationItem['organizationKind'], string> = {
  household: 'Hộ gia đình / Phụ huynh',
  school: 'Trường học',
  corporate_sponsor: 'Doanh nghiệp tài trợ',
  partner: 'Đối tác',
  other: 'Khác',
};

/**
 * ADR-012 (ID-1) Six-Entity Organization & Reversible Identity Governance panel.
 * Embedded inside CustomerDirectoryPage (`Customer != Organization != ContactPoint != Lead`).
 */
export function OrganizationIdentityPanel({ revision }: { readonly revision: number }) {
  const { session } = useSession();
  const role = session.context?.role ?? 'viewer';
  const canCreateOrg = role === 'admin' || role === 'manager' || role === 'sales';
  const canGovernIdentity = role === 'admin' || role === 'manager';

  const [localRev, setLocalRev] = useState(0);
  const combinedRev = revision + localRev;

  const orgs = useRemote<{ items: OrganizationItem[] }>(
    canGovernIdentity ? '/v1/crm/organizations' : null,
    combinedRev,
  );
  const candidates = useRemote<{ items: IdentityCandidateItem[] }>(
    canGovernIdentity ? '/v1/crm/identity/candidates' : null,
    combinedRev,
  );
  const links = useRemote<{ items: IdentityLinkItem[] }>(
    canGovernIdentity ? '/v1/crm/identity/links' : null,
    combinedRev,
  );

  const [showOrgForm, setShowOrgForm] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [orgKind, setOrgKind] = useState<OrganizationItem['organizationKind']>('household');
  const [orgNotes, setOrgNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function submitOrganization(event: FormEvent) {
    event.preventDefault();
    if (!orgName.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/organizations', {
        method: 'POST',
        body: JSON.stringify({
          displayName: orgName.trim(),
          organizationKind: orgKind,
          ...(orgNotes.trim() ? { notes: orgNotes.trim() } : {}),
        }),
      });
      setOrgName('');
      setOrgNotes('');
      setShowOrgForm(false);
      setNotice('Đã tạo Tổ chức / Hộ gia đình tách biệt (ADR-012).');
      setLocalRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể tạo tổ chức.');
    } finally {
      setBusy(false);
    }
  }

  async function dismissCandidate(candidateId: string, dismissReasonCode: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/crm/identity/candidates/${encodeURIComponent(candidateId)}/dismiss`, {
        method: 'POST',
        body: JSON.stringify({
          dismissReasonCode,
          dismissNote: 'Xác nhận tách biệt thủ công theo ADR-012',
        }),
      });
      setNotice(`Đã giữ tách biệt ứng viên trùng (${dismissReasonCode}).`);
      setLocalRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể cập nhật ứng viên.');
    } finally {
      setBusy(false);
    }
  }

  async function unlinkIdentity(linkId: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await northStart.request<{
        unlinkRecord?: { emittedAlertCode?: string | null };
      }>(`/v1/crm/identity/links/${encodeURIComponent(linkId)}/unlink`, {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Hoàn nguyên liên kết thủ công (append-only Unlink/Undo ADR-012)',
        }),
      });
      const alertCode = res.unlinkRecord?.emittedAlertCode;
      setNotice(
        alertCode
          ? `Đã hoàn nguyên liên kết (không xóa lịch sử). Cảnh báo: ${alertCode}.`
          : 'Đã hoàn nguyên liên kết (append-only Unlink/Undo, không xóa lịch sử).',
      );
      setLocalRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể hoàn nguyên liên kết.');
    } finally {
      setBusy(false);
    }
  }

  const orgItems = orgs.data?.items ?? [];
  const pendingCandidates = (candidates.data?.items ?? []).filter(c => c.status === 'pending_review');
  const linkItems = links.data?.items ?? [];

  return (
    <section className="mt-8 space-y-5" aria-label="Tổ chức và quản trị định danh ADR-012" data-testid="adr012-identity-panel">
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="size-4 text-primary" aria-hidden="true" /> Tổ chức & Hộ gia đình (ADR-012)
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Tách biệt 6 thực thể (Customer ≠ ContactPoint ≠ ExternalIdentity ≠ Organization ≠ Lead ≠ Deal). Không tự động gộp SĐT phụ huynh dùng chung.
            </p>
          </div>
          {canCreateOrg && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={showOrgForm}
              onClick={() => setShowOrgForm(v => !v)}
              data-testid="toggle-create-org-btn"
            >
              <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
              {showOrgForm ? 'Đóng biểu mẫu' : 'Thêm Tổ chức / Hộ gia đình'}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <ErrorNotice message={error} />
          <div aria-live="polite" aria-atomic="true">
            {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-teal-950">{notice}</p>}
          </div>

          {showOrgForm && canCreateOrg && (
            <form className="grid gap-3 rounded-lg border bg-muted/20 p-3.5 sm:grid-cols-3" onSubmit={e => void submitOrganization(e)}>
              <div className="grid gap-1">
                <Label htmlFor="org-display-name" className="text-xs">Tên tổ chức / gia đình *</Label>
                <Input id="org-display-name" required value={orgName} onChange={e => setOrgName(e.target.value)} placeholder="VD: Gia đình phụ huynh Lan" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="org-kind" className="text-xs">Phân loại</Label>
                <select
                  id="org-kind"
                  value={orgKind}
                  onChange={e => setOrgKind(e.target.value as OrganizationItem['organizationKind'])}
                  className="h-9 rounded-md border bg-background px-2 text-xs"
                >
                  {Object.entries(ORG_KIND_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="org-notes" className="text-xs">Ghi chú</Label>
                <Input id="org-notes" value={orgNotes} onChange={e => setOrgNotes(e.target.value)} placeholder="VD: Chung SĐT cho 2 học viên" />
              </div>
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" size="sm" disabled={busy}>Lưu tổ chức</Button>
              </div>
            </form>
          )}

          {orgItems.length > 0 ? (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {orgItems.map(org => (
                <div key={org.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{org.displayName}</span>
                    <Badge variant="secondary">{ORG_KIND_LABELS[org.organizationKind] ?? org.organizationKind}</Badge>
                  </div>
                  {org.notes && <p className="mt-1 text-muted-foreground">{org.notes}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">Chưa có tổ chức / hộ gia đình nào trong không gian làm việc.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="size-4 text-amber-600" aria-hidden="true" />
              Ứng viên trùng SĐT / Liên hệ chờ duyệt ({pendingCandidates.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {pendingCandidates.length > 0 ? pendingCandidates.map(c => (
              <div key={c.id} className="rounded-lg border p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{c.sourceEntityType}:{c.sourceEntityId.slice(0, 8)} ↔ {c.matchedEntityType}:{c.matchedEntityId.slice(0, 8)}</span>
                  <Badge variant="outline">{c.matchSignal} · autoMerged: false</Badge>
                </div>
                <p className="text-muted-foreground">{c.rationale}</p>
                {canGovernIdentity && (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void dismissCandidate(c.id, 'SHARED_GUARDIAN_PHONE')}>
                      Giữ tách biệt (SĐT phụ huynh dùng chung)
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void dismissCandidate(c.id, 'DIFFERENT_PERSON')}>
                      Khác người
                    </Button>
                  </div>
                )}
              </div>
            )) : (
              <p className="text-muted-foreground">Không có ứng viên trùng đang chờ duyệt.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Unlink2 className="size-4 text-primary" aria-hidden="true" />
              Liên kết định danh đảo ngược ({linkItems.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {linkItems.length > 0 ? linkItems.map(link => (
              <div key={link.id} className="rounded-lg border p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{link.sourceEntityRef} ↔ {link.targetEntityRef}</span>
                  <Badge variant={link.status === 'active' ? 'default' : 'outline'}>{link.status}</Badge>
                </div>
                <p className="text-muted-foreground">{link.linkType} · {link.reason}</p>
                {canGovernIdentity && link.status === 'active' && (
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void unlinkIdentity(link.id)}>
                    <Unlink2 className="mr-1 size-3" aria-hidden="true" /> Hoàn nguyên (Unlink / Undo)
                  </Button>
                )}
              </div>
            )) : (
              <p className="text-muted-foreground">Chưa có liên kết định danh thủ công nào.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
