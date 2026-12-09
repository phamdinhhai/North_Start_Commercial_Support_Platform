import { useEffect, useState, type FormEvent } from 'react';
import { ContactRound, ExternalLink, Link2, Plus, RefreshCcw, RefreshCw, Search, Unlink2 } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import {
  CompactToolbar,
  DisclosureSection,
  PageHeader,
  PermissionRecoveryNotice,
  StatusChip,
} from '@/design-system/components';
import { formatLeadStatus, formatShortCode, formatUnavailableState } from '@/design-system/terminology';
import { northStart, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import type { CrmCustomerLinkedLead, CrmCustomerRecord, CrmRepeatPurchaseResult } from '@/api/crm-types';
import {
  buildCreateCustomerPayload,
  buildCustomerLeadLinkPayload,
  resolveCustomerDirectoryCapabilities,
} from './crm-payload-contracts';
import { OrganizationIdentityPanel } from './OrganizationIdentityPanel';
import { PosOrdersContextPanel } from './PosOrdersContextPanel';
import { RepeatEpisodeDialog } from './RepeatEpisodeDialog';

// Governance: I-01/I-06/I-07 & I-05 (Customer != Lead, manual audited links, no auto-merge)

function resolveCustomerId(customer: CrmCustomerRecord): string {
  return customer.customerId ?? customer.id ?? '';
}

export function CustomerDirectoryPage() {
  const { session, generation } = useSession();
  const {
    canViewDirectory,
    canCreateCustomer,
    canManageLinks,
    canCreateRepeatEpisode,
  } = resolveCustomerDirectoryCapabilities(session.context?.role);

  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{ customer: CrmCustomerRecord; mode: 'link' | 'unlink'; leadId?: string } | null>(null);
  const [repeatCustomer, setRepeatCustomer] = useState<CrmCustomerRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [zaloHandle, setZaloHandle] = useState('');
  const [facebookHandle, setFacebookHandle] = useState('');
  const [targetLeadId, setTargetLeadId] = useState('');
  const [linkReason, setLinkReason] = useState('');
  const [linkEvidenceRef, setLinkEvidenceRef] = useState('');

  useEffect(() => {
    setCreateOpen(false);
    setLinkDialog(null);
    setRepeatCustomer(null);
    setNotice('');
    setError('');
    setBusy(false);
  }, [generation]);

  const queryPath = canViewDirectory
    ? '/v1/crm/customers' + (search.trim().length >= 2 ? '?search=' + encodeURIComponent(search.trim()) : '')
    : null;
  const customers = useRemote<{ items?: CrmCustomerRecord[]; customers?: CrmCustomerRecord[] }>(queryPath, revision);
  const leads = useRemote<{ items: LeadRecord[] }>(
    canManageLinks && linkDialog?.mode === 'link'
      ? '/v1/pilot/leads?classification=' + workspaceClassification(session) + '&limit=50'
      : null,
    revision,
  );
  const items = canViewDirectory ? (customers.data?.items ?? customers.data?.customers ?? []) : [];

  async function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canCreateCustomer) return;
    const built = buildCreateCustomerPayload({
      displayName,
      phone,
      email,
      zaloHandle,
      facebookHandle,
    });
    if (!built.ok) {
      setError(built.error);
      return;
    }

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request('/v1/crm/customers', {
        method: 'POST',
        body: JSON.stringify(built.payload),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setCreateOpen(false);
      setDisplayName('');
      setPhone('');
      setEmail('');
      setZaloHandle('');
      setFacebookHandle('');
      setNotice('Đã tạo hồ sơ Khách hàng 360 tách biệt với từng hồ sơ Lead.');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể tạo hồ sơ Khách hàng 360.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  async function submitLinkAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!linkDialog || busy || !canManageLinks) return;
    const customerId = resolveCustomerId(linkDialog.customer);
    const chosenLeadId = (linkDialog.leadId ?? targetLeadId).trim();
    if (!customerId) {
      setError('Không xác định được mã khách hàng.');
      return;
    }
    const built = buildCustomerLeadLinkPayload({
      mode: linkDialog.mode,
      leadId: chosenLeadId,
      reason: linkReason,
      evidenceRef: linkEvidenceRef,
    });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request(`/v1/crm/customers/${encodeURIComponent(customerId)}/${built.endpoint}`, {
        method: 'POST',
        body: JSON.stringify(built.payload),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setNotice(
        linkDialog.mode === 'link'
          ? `Đã liên kết thủ công hồ sơ Lead với ${linkDialog.customer.displayName} (có lưu lịch sử và có thể gỡ liên kết).`
          : `Đã gỡ liên kết hồ sơ Lead khỏi ${linkDialog.customer.displayName} (lịch sử trước đó được bảo toàn).`,
      );
      setLinkDialog(null);
      setTargetLeadId('');
      setLinkReason('');
      setLinkEvidenceRef('');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể cập nhật liên kết khách hàng và Lead.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div className="space-y-5" data-testid="customer-directory-page">
      <PageHeader
        eyebrow="Hồ sơ khách hàng"
        title="Khách hàng 360"
        description="Danh bạ khách hàng đa kênh tách biệt với từng hồ sơ cơ hội. Mọi liên kết đều do nhân sự xác nhận kèm lý do và có thể hoàn tác."
        actions={
          <div className="flex flex-wrap gap-2">
            {canCreateCustomer && (
              <Button type="button" size="sm" onClick={() => { setError(''); setCreateOpen(true); }} data-testid="create-customer-btn">
                <Plus className="mr-1.5 size-4" aria-hidden="true" /> Tạo Khách hàng 360
              </Button>
            )}
            {canViewDirectory && (
              <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
                <RefreshCw className="size-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        }
      />

      <ErrorNotice message={error || customers.error} />
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
          {notice}
        </p>
      )}

      {!canViewDirectory ? (
        <PermissionRecoveryNotice
          title="Danh bạ Khách hàng 360 chỉ dành cho Quản lý / Quản trị viên"
          description={
            canCreateCustomer
              ? 'Bạn có thể xem và chăm sóc các khách hàng được phân công trong mục Khách tiềm năng, hoặc tạo mới hồ sơ khách hàng khi cần. Danh bạ toàn tổ chức và quản trị liên kết dành cho Quản lý hoặc Quản trị viên.'
              : 'Tài khoản hiện tại không có quyền xem danh bạ khách hàng toàn tổ chức. Vui lòng xem hồ sơ trong phạm vi được phân quyền.'
          }
          recoveryTo="/leads"
          recoveryLabel="Mở Khách tiềm năng"
        />
      ) : (
        <>
          <CompactToolbar ariaLabel="Tìm kiếm khách hàng">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label="Tìm Khách hàng 360"
                placeholder="Tìm theo tên, SĐT, email…"
                className="h-9 pl-9"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <p className="text-xs font-medium text-muted-foreground">
              {customers.loading ? 'Đang tải…' : `${items.length} hồ sơ Khách hàng 360`}
            </p>
          </CompactToolbar>

          {!customers.loading && items.length === 0 ? (
            <EmptyState title="Chưa có hồ sơ Khách hàng 360">
              Tạo hồ sơ khách hàng đa kênh và liên kết thủ công với các hồ sơ Lead liên quan.
            </EmptyState>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {items.map(customer => {
                const customerId = resolveCustomerId(customer);
                const linkedLeads: readonly CrmCustomerLinkedLead[] =
                  customer.linkedLeads ?? (customer.linkedLeadIds ?? []).map(id => ({ leadId: id }));
                const contactPoints = customer.contactPoints ?? [];
                return (
                  <Card key={customerId} data-testid={`customer-card-${customerId}`}>
                    <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 pb-3">
                      <div className="min-w-0">
                        <CardTitle className="flex items-center gap-2 text-base">
                          <ContactRound className="size-4 shrink-0 text-primary" aria-hidden="true" />
                          <span className="truncate">{customer.displayName}</span>
                        </CardTitle>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{formatShortCode(customerId)}</p>
                      </div>
                      {(canCreateRepeatEpisode || canManageLinks) && (
                        <div className="flex flex-wrap gap-1.5">
                          {canCreateRepeatEpisode && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setError('');
                                setRepeatCustomer(customer);
                              }}
                              data-testid={`repeat-episode-btn-${customerId}`}
                            >
                              <RefreshCcw className="mr-1.5 size-3.5" aria-hidden="true" /> Tạo cơ hội tái mua / gia hạn
                            </Button>
                          )}
                          {canManageLinks && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setError('');
                                setTargetLeadId('');
                                setLinkReason('');
                                setLinkEvidenceRef('');
                                setLinkDialog({ customer, mode: 'link' });
                              }}
                              data-testid={`link-lead-btn-${customerId}`}
                            >
                              <Link2 className="mr-1.5 size-3.5" aria-hidden="true" /> Liên kết Lead
                            </Button>
                          )}
                        </div>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-3.5 text-sm">
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">Kênh liên hệ</p>
                        <div className="flex flex-wrap gap-1.5">
                          {customer.phone && <Badge variant="outline">SĐT: {customer.phone}</Badge>}
                          {customer.email && <Badge variant="outline">Email: {customer.email}</Badge>}
                          {contactPoints.map((cp, idx) => (
                            <Badge key={cp.id ?? `${cp.kind}-${cp.maskedValue ?? cp.value}-${idx}`} variant="secondary">
                              {cp.kind}: {cp.maskedValue ?? cp.value}
                            </Badge>
                          ))}
                          {(customer.channels ?? []).map((ch, idx) => (
                            <Badge key={`${ch.channel}-${ch.handle}-${idx}`} variant="secondary">
                              {ch.channel}: {ch.handle}
                            </Badge>
                          ))}
                          {!customer.phone && !customer.email && !contactPoints.length && !(customer.channels?.length) && (
                            <span className="text-xs text-muted-foreground">{formatUnavailableState('no_records')}</span>
                          )}
                        </div>
                      </div>

                      <div className="border-t border-border/70 pt-3">
                        <p className="text-xs font-medium text-muted-foreground">
                          Lead đã liên kết thủ công ({linkedLeads.length})
                        </p>
                        {linkedLeads.length > 0 ? (
                          <ul className="mt-2 space-y-2">
                            {linkedLeads.map(lead => {
                              const leadStatus = lead.status ? formatLeadStatus(lead.status) : null;
                              return (
                                <li key={lead.leadId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 px-3 py-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Link
                                      to={`/leads/${encodeURIComponent(lead.leadId)}/show`}
                                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                                    >
                                      {lead.displayName ?? formatShortCode(lead.leadId)} <ExternalLink className="size-3" aria-hidden="true" />
                                    </Link>
                                    {leadStatus && <StatusChip label={leadStatus.label} tone={leadStatus.tone} />}
                                  </div>
                                  {canManageLinks && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-xs"
                                      onClick={() => {
                                        setError('');
                                        setLinkReason('');
                                        setLinkEvidenceRef('');
                                        setLinkDialog({ customer, mode: 'unlink', leadId: lead.leadId });
                                      }}
                                      data-testid={`unlink-lead-btn-${customerId}-${lead.leadId}`}
                                    >
                                      <Unlink2 className="mr-1 size-3" aria-hidden="true" /> Gỡ liên kết
                                    </Button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
                          <p className="mt-1 text-xs text-muted-foreground">Chưa có Lead được liên kết. Hệ thống không tự động gộp hồ sơ.</p>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          <DisclosureSection
            title="Quản trị định danh & Tổ chức"
            summary="Tổ chức, hộ gia đình, rà soát hồ sơ nghi ngờ trùng và liên kết thủ công"
          >
            <OrganizationIdentityPanel revision={revision} />
          </DisclosureSection>

          <PosOrdersContextPanel revision={revision} />
        </>
      )}

      {createOpen && (
        <Dialog open onOpenChange={open => { if (!open && !busy) setCreateOpen(false); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Tạo hồ sơ Khách hàng 360</DialogTitle>
              <DialogDescription>Hồ sơ khách hàng đa kênh độc lập với từng hồ sơ cơ hội.</DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={event => void createCustomer(event)}>
              <ErrorNotice message={error} />
              <div className="grid gap-1.5">
                <Label htmlFor="cust-name">Họ tên khách hàng / phụ huynh *</Label>
                <Input id="cust-name" required value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="VD: Nguyễn Thị Lan" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cust-phone">Số điện thoại</Label>
                <Input id="cust-phone" value={phone} onChange={e => setPhone(e.target.value)} placeholder="09xx xxx xxx" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cust-email">Email</Label>
                <Input id="cust-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="khachhang@example.com" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="cust-zalo">Zalo</Label>
                  <Input id="cust-zalo" value={zaloHandle} onChange={e => setZaloHandle(e.target.value)} placeholder="SĐT / ID Zalo" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="cust-fb">Facebook</Label>
                  <Input id="cust-fb" value={facebookHandle} onChange={e => setFacebookHandle(e.target.value)} placeholder="FB profile / PSID" />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t pt-3">
                <Button type="button" variant="outline" disabled={busy} onClick={() => setCreateOpen(false)}>Đóng</Button>
                <Button type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Tạo Khách hàng 360'}</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {linkDialog && (
        <Dialog open onOpenChange={open => { if (!open && !busy) setLinkDialog(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{linkDialog.mode === 'link' ? 'Liên kết Lead thủ công' : 'Gỡ liên kết Lead'}</DialogTitle>
              <DialogDescription>
                Khách hàng: {linkDialog.customer.displayName}. Thao tác được lưu lịch sử kiểm toán và có thể hoàn tác.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={event => void submitLinkAction(event)}>
              <ErrorNotice message={error} />
              {linkDialog.mode === 'link' ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="link-lead-select">Chọn Lead cần liên kết *</Label>
                  {leads.data?.items?.length ? (
                    <select id="link-lead-select" required value={targetLeadId} onChange={e => setTargetLeadId(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
                      <option value="">Chọn hồ sơ Lead…</option>
                      {leads.data.items.map(l => (
                        <option key={l.leadId} value={l.leadId}>
                          {l.displayName} ({formatShortCode(l.leadId)})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input id="link-lead-select" required value={targetLeadId} onChange={e => setTargetLeadId(e.target.value)} placeholder="Nhập mã Lead…" />
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Hồ sơ Lead sẽ gỡ liên kết: <strong className="font-mono text-foreground">{formatShortCode(linkDialog.leadId)}</strong>
                </p>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="link-reason">Lý do xác nhận *</Label>
                <Input
                  id="link-reason"
                  required
                  value={linkReason}
                  onChange={e => setLinkReason(e.target.value)}
                  placeholder={linkDialog.mode === 'link' ? 'VD: Đã gọi xác nhận cùng SĐT và phụ huynh học viên' : 'VD: Liên kết nhầm hồ sơ khác học viên'}
                />
              </div>
              {linkDialog.mode === 'link' && (
                <div className="grid gap-1.5">
                  <Label htmlFor="link-evidence-ref">Mã bằng chứng xác nhận *</Label>
                  <Input
                    id="link-evidence-ref"
                    required
                    value={linkEvidenceRef}
                    onChange={e => setLinkEvidenceRef(e.target.value)}
                    placeholder="VD: call-log-2026-12-08 hoặc zalo-msg-9921"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 border-t pt-3">
                <Button type="button" variant="outline" disabled={busy} onClick={() => setLinkDialog(null)}>Hủy</Button>
                <Button type="submit" disabled={busy}>
                  {busy ? 'Đang xử lý…' : linkDialog.mode === 'link' ? 'Xác nhận liên kết' : 'Xác nhận gỡ liên kết'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {repeatCustomer && (
        <RepeatEpisodeDialog
          customer={repeatCustomer}
          onClose={() => setRepeatCustomer(null)}
          onCreated={(result: CrmRepeatPurchaseResult) => {
            const createdLeadId = result.newLeadId ?? result.leadId ?? 'chưa rõ';
            const createdDealId = result.newDeal?.id ?? result.newDeal?.dealId ?? result.dealId ?? null;
            const kindLabel = result.episodeKind === 'renewal' ? 'gia hạn' : 'tái mua';
            setNotice(
              `Đã khởi tạo cơ hội ${kindLabel} mới (Lead ${createdLeadId}${createdDealId ? ` · Cơ hội ${formatShortCode(createdDealId)}` : ''}) cho ${repeatCustomer.displayName}. Lịch sử mua cũ được bảo toàn, không tự động gộp hồ sơ.`,
            );
            setRepeatCustomer(null);
            setRevision(v => v + 1);
          }}
        />
      )}
    </div>
  );
}
