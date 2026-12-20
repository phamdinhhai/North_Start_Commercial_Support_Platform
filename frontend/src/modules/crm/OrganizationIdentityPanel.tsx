import { useState, type FormEvent } from 'react';
import { Building2, Plus, ShieldAlert, Unlink2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { StatusChip } from '@/design-system/components';
import { formatShortCode } from '@/design-system/terminology';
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
 * Organization & Reversible Identity Governance panel for Manager/Admin.
 * Embedded inside CustomerDirectoryPage DisclosureSection.
 */
export function OrganizationIdentityPanel({ revision }: { readonly revision: number }) {
  const { session } = useSession();
  const role = session.context?.role ?? 'viewer';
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

  if (!canGovernIdentity) return null;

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
      setNotice('Đã tạo hồ sơ Tổ chức / Hộ gia đình mới.');
      setLocalRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể tạo tổ chức.');
    } finally {
      setBusy(false);
    }
  }

  async function promoteCandidateToLink(c: IdentityCandidateItem) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/identity/links', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({
          linkType: 'customer_household_guardian_link',
          sourceEntityRef: `${c.sourceEntityType}:${c.sourceEntityId}`,
          targetEntityRef: `${c.matchedEntityType}:${c.matchedEntityId}`,
          reason: `Xác nhận liên kết thủ công từ ứng viên ${c.matchSignal}`,
          evidenceRefs: [`candidate:${c.id}`],
        }),
      });
      setNotice('Đã tạo liên kết định danh thủ công có thể hoàn nguyên và ghi nhật ký kiểm toán.');
      setLocalRev(v => v + 1);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể xác nhận liên kết định danh.');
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
          dismissNote: 'Xác nhận giữ tách biệt hồ sơ thủ công',
        }),
      });
      setNotice('Đã ghi nhận giữ tách biệt hai hồ sơ nghi ngờ trùng.');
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
          reason: 'Hoàn nguyên liên kết định danh thủ công',
        }),
      });
      const alertCode = res.unlinkRecord?.emittedAlertCode;
      setNotice(
        alertCode
          ? `Đã hoàn nguyên liên kết và bảo toàn lịch sử. Cảnh báo liên quan: ${alertCode}.`
          : 'Đã hoàn nguyên liên kết và bảo toàn lịch sử kiểm toán.',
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
    <section className="space-y-4" aria-label="Quản trị tổ chức và định danh" data-testid="adr012-identity-panel">
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="size-4 text-primary" aria-hidden="true" /> Tổ chức &amp; Hộ gia đình
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Quản lý nhóm tổ chức, hộ gia đình và các trường hợp phụ huynh dùng chung số điện thoại mà không gộp nhầm hồ sơ.
            </p>
          </div>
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
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <ErrorNotice message={error} />
          <div aria-live="polite" aria-atomic="true">
            {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">{notice}</p>}
          </div>

          {showOrgForm && (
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
              <div className="flex justify-end sm:col-span-3">
                <Button type="submit" size="sm" disabled={busy}>Lưu tổ chức</Button>
              </div>
            </form>
          )}

          {orgItems.length > 0 ? (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {orgItems.map(org => (
                <div key={org.id} className="rounded-lg border border-border/80 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{org.displayName}</span>
                    <Badge variant="secondary">{ORG_KIND_LABELS[org.organizationKind] ?? org.organizationKind}</Badge>
                  </div>
                  {org.notes && <p className="mt-1 text-muted-foreground">{org.notes}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">Chưa có tổ chức hoặc hộ gia đình nào được tạo.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="size-4 text-amber-600" aria-hidden="true" />
              Hồ sơ nghi ngờ trùng chờ rà soát ({pendingCandidates.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {pendingCandidates.length > 0 ? pendingCandidates.map(c => (
              <div key={c.id} className="space-y-2 rounded-lg border border-border/80 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {formatShortCode(c.sourceEntityId)} ↔ {formatShortCode(c.matchedEntityId)}
                  </span>
                  <StatusChip label="Chưa gộp tự động" tone="warning" />
                </div>
                <p className="text-muted-foreground">{c.rationale}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={busy} onClick={() => void promoteCandidateToLink(c)} data-testid={`identity-promote-${c.id}`}>
                    Xác nhận liên kết thủ công
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void dismissCandidate(c.id, 'SHARED_GUARDIAN_PHONE')}>
                    Giữ tách biệt (Chung SĐT phụ huynh)
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void dismissCandidate(c.id, 'DIFFERENT_PERSON')}>
                    Khác người
                  </Button>
                </div>
              </div>
            )) : (
              <p className="text-muted-foreground">Không có hồ sơ nghi ngờ trùng đang chờ rà soát.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Unlink2 className="size-4 text-primary" aria-hidden="true" />
              Liên kết định danh thủ công ({linkItems.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {linkItems.length > 0 ? linkItems.map(link => (
              <div key={link.id} className="space-y-1.5 rounded-lg border border-border/80 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{link.sourceEntityRef} ↔ {link.targetEntityRef}</span>
                  <StatusChip
                    label={link.status === 'active' ? 'Đang liên kết' : 'Đã gỡ liên kết'}
                    tone={link.status === 'active' ? 'info' : 'neutral'}
                  />
                </div>
                <p className="text-muted-foreground">{link.reason}</p>
                {link.status === 'active' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    title="Hoàn nguyên liên kết (Unlink / Undo)"
                    onClick={() => void unlinkIdentity(link.id)}
                  >
                    <Unlink2 className="mr-1 size-3" aria-hidden="true" /> Hoàn nguyên liên kết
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
