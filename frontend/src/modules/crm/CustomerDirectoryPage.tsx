import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link2, Plus, RefreshCcw, RefreshCw, Repeat, Search, ShoppingCart, Unlink2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { DisclosureSection, PageHeader, PermissionRecoveryNotice, StatusChip } from '@/design-system/components';
import { formatLeadStatus, formatShortCode, formatStageLabel, formatUnavailableState } from '@/design-system/terminology';
import { CustomerAvatar } from '../inbox/InboxCustomerAvatar';
import { northStart, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import type { CrmCustomerLinkedLead, CrmCustomerRecord, CrmDealRecord, CrmRepeatPurchaseResult } from '@/api/crm-types';
import { buildCreateCustomerPayload, buildCustomerLeadLinkPayload, resolveCustomerDirectoryCapabilities } from './crm-payload-contracts';
import { CustomerW1CommerceDialog } from './CustomerW1CommerceDialog';
import { OrganizationIdentityPanel } from './OrganizationIdentityPanel';
import { PosOrdersContextPanel } from './PosOrdersContextPanel';
import { RepeatEpisodeDialog } from './RepeatEpisodeDialog';
import { CopyableContactChip } from './CopyableContactChip';
import { Customer360RecordWorkspace } from './Customer360RecordWorkspace';
import { canManageW1Commerce } from '../revenue/w1-commerce-contract';

// Governance: I-01/I-06/I-07 & I-05 (Customer != Lead, manual audited links, no auto-merge)

const resolveCustomerId = (c: CrmCustomerRecord) => c.customerId ?? c.id ?? '';

export function CustomerDirectoryPage() {
  const { session, generation } = useSession();
  const role = session.context?.role;
  const isSales = role === 'sales';
  const { canViewDirectory, canCreateCustomer, canManageLinks, canCreateRepeatEpisode } = resolveCustomerDirectoryCapabilities(role);
  const canBrowse = canViewDirectory || isSales;

  const [searchParams, setSearchParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [activeCustomerId, setActiveCustomerId] = useState<string | null>(() => searchParams.get('customerId')?.trim() || null);
  useEffect(() => { const qId = searchParams.get('customerId')?.trim(); if (qId) setActiveCustomerId(qId); }, [searchParams]);
  const [createOpen, setCreateOpen] = useState(false);
  const [linkDialog, setLinkDialog] = useState<{ customer: CrmCustomerRecord; mode: 'link' | 'unlink'; leadId?: string } | null>(null);
  const [repeatCustomer, setRepeatCustomer] = useState<CrmCustomerRecord | null>(null);
  const [commerceCustomer, setCommerceCustomer] = useState<CrmCustomerRecord | null>(null);
  const canUseW1Commerce = canManageW1Commerce(role);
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
    setCreateOpen(false); setLinkDialog(null); setRepeatCustomer(null); setCommerceCustomer(null);
    setNotice(''); setError(''); setBusy(false);
  }, [generation]);

  const queryPath = canViewDirectory || isSales
    ? '/v1/crm/customers' + (search.trim().length >= 2 ? '?search=' + encodeURIComponent(search.trim()) : '')
    : null;
  const customers = useRemote<{ items?: CrmCustomerRecord[]; customers?: CrmCustomerRecord[] }>(queryPath, revision);
  const leads = useRemote<{ items: LeadRecord[] }>(
    (canManageLinks && linkDialog?.mode === 'link') || canBrowse
      ? '/v1/pilot/leads?classification=' + workspaceClassification(session) + '&limit=50'
      : null,
    revision,
  );
  const deals = useRemote<{ items?: CrmDealRecord[] }>(canBrowse ? '/v1/crm/deals' : null, revision);

  const items = canBrowse ? (customers.data?.items ?? customers.data?.customers ?? []) : [];
  const listMatched = activeCustomerId ? items.find(c => resolveCustomerId(c) === activeCustomerId) ?? null : null;
  const directCustomer = useRemote<{ customer?: CrmCustomerRecord; contactPoints?: CrmCustomerRecord['contactPoints']; linkedLeadIds?: readonly string[] } & Partial<CrmCustomerRecord>>(
    canBrowse && activeCustomerId && !listMatched ? `/v1/crm/customers/${encodeURIComponent(activeCustomerId)}` : null,
    revision,
  );
  const directRaw = directCustomer.data;
  const resolvedDirect: CrmCustomerRecord | null = directRaw?.customer
    ? { ...directRaw.customer, contactPoints: directRaw.contactPoints ?? directRaw.customer.contactPoints, linkedLeadIds: directRaw.linkedLeadIds ?? directRaw.customer.linkedLeadIds }
    : directRaw && resolveCustomerId(directRaw as CrmCustomerRecord) ? (directRaw as CrmCustomerRecord) : null;
  const leadById = useMemo(() => new Map((leads.data?.items ?? []).map(l => [l.leadId, l])), [leads.data?.items]);
  const allDeals = deals.data?.items ?? [];
  const activeCustomer = listMatched ?? resolvedDirect;

  async function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canCreateCustomer) return;
    const built = buildCreateCustomerPayload({ displayName, phone, email, zaloHandle, facebookHandle });
    if (!built.ok) { setError(built.error); return; }

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request('/v1/crm/customers', { method: 'POST', body: JSON.stringify(built.payload), redirectOnForbidden: false });
      if (ticket !== northStart.generation) return;
      setCreateOpen(false);
      setDisplayName(''); setPhone(''); setEmail(''); setZaloHandle(''); setFacebookHandle('');
      setNotice('Đã tạo hồ sơ Khách hàng 360 tách biệt với từng hồ sơ Lead.');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket === northStart.generation) setError(cause?.message || 'Không thể tạo hồ sơ Khách hàng 360.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  async function submitLinkAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!linkDialog || busy || !canManageLinks) return;
    const customerId = resolveCustomerId(linkDialog.customer);
    const chosenLeadId = (linkDialog.leadId ?? targetLeadId).trim();
    if (!customerId) { setError('Không xác định được mã khách hàng.'); return; }
    const built = buildCustomerLeadLinkPayload({ mode: linkDialog.mode, leadId: chosenLeadId, reason: linkReason, evidenceRef: linkEvidenceRef });
    if (!built.ok) { setError(built.error); return; }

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
      if (ticket === northStart.generation) setError(cause?.message || 'Không thể cập nhật liên kết khách hàng và Lead.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="customer-directory-page">
      {!activeCustomer && (
        <PageHeader
          title={isSales ? 'Khách hàng của tôi' : 'Khách hàng 360'}
          meta={isSales ? <StatusChip label="Phạm vi của tôi" tone="info" /> : undefined}
          actions={
            <div className="flex flex-wrap gap-2">
              {canBrowse && (
                <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)} aria-label="Làm mới danh bạ khách hàng">
                  <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Làm mới
                </Button>
              )}
              {canCreateCustomer && (
                <Button type="button" size="sm" onClick={() => { setError(''); setCreateOpen(true); }} data-testid="create-customer-btn">
                  <Plus className="mr-1.5 size-4" aria-hidden="true" /> Tạo Khách hàng 360
                </Button>
              )}
            </div>
          }
        />
      )}

      <ErrorNotice message={error || customers.error || directCustomer.error} />
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
          {notice}
        </p>
      )}

      {!canBrowse ? (
        <PermissionRecoveryNotice
          title="Danh bạ Khách hàng 360 chỉ dành cho nhân sự được phân quyền"
          description="Tài khoản hiện tại không có quyền xem danh bạ khách hàng. Vui lòng xem hồ sơ trong phạm vi được phân quyền."
          recoveryTo="/leads"
          recoveryLabel="Mở Khách tiềm năng"
        />
      ) : activeCustomer ? (
        <Customer360RecordWorkspace
          customer={activeCustomer} leadById={leadById} allDeals={allDeals} revision={revision}
          canUseW1Commerce={canUseW1Commerce} canCreateRepeatEpisode={canCreateRepeatEpisode} canManageLinks={canManageLinks}
          onBack={() => { setActiveCustomerId(null); if (searchParams.has('customerId')) setSearchParams({}, { replace: true }); }}
          onOpenCommerce={() => { setError(''); setCommerceCustomer(activeCustomer); }}
          onOpenRepeat={() => { setError(''); setRepeatCustomer(activeCustomer); }}
          onOpenLinkLead={() => { setError(''); setTargetLeadId(''); setLinkReason(''); setLinkEvidenceRef(''); setLinkDialog({ customer: activeCustomer, mode: 'link' }); }}
        />
      ) : (
        <>
          <section className="overflow-hidden rounded-[10px] border border-border bg-card shadow-[0_1px_2px_rgb(15_36_67/0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E8EDF3] px-4 py-3">
              <div className="relative w-full sm:w-96">
                <Search className="absolute left-3 top-2.5 size-4 text-[#52657A]" aria-hidden="true" />
                <Input
                  aria-label={isSales ? 'Tìm Khách hàng của tôi' : 'Tìm Khách hàng 360'}
                  placeholder="Tìm theo tên, kênh, SĐT, email…"
                  className="h-9 pl-9"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <p className="text-xs font-medium text-[#52657A]">
                {customers.loading ? 'Đang tải…' : `${items.length} hồ sơ · Không tự gộp danh tính`}
              </p>
            </div>

            {!customers.loading && items.length === 0 ? (
              <div className="p-6">
                <EmptyState title={isSales ? 'Chưa có hồ sơ trong Khách hàng của tôi' : 'Chưa có hồ sơ Khách hàng 360'}>
                  <p className="mb-3">
                    {isSales
                      ? 'Các khách hàng do bạn tạo mới hoặc gắn với hồ sơ Lead bạn phụ trách sẽ hiển thị tại đây.'
                      : 'Tạo hồ sơ khách hàng đa kênh và liên kết thủ công với các hồ sơ Lead liên quan.'}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {canCreateCustomer && (
                      <Button type="button" size="sm" onClick={() => { setError(''); setCreateOpen(true); }}>
                        <Plus className="mr-1.5 size-4" aria-hidden="true" /> Tạo Khách hàng 360
                      </Button>
                    )}
                    <Button size="sm" variant="outline" render={<Link to="/leads" />}>Mở Khách tiềm năng</Button>
                  </div>
                </EmptyState>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Khách hàng</TableHead>
                    <TableHead>Kênh & liên hệ</TableHead>
                    <TableHead>Lead & Cơ hội</TableHead>
                    <TableHead className="text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map(customer => {
                    const customerId = resolveCustomerId(customer);
                    const rawLinked: readonly CrmCustomerLinkedLead[] =
                      customer.linkedLeads ?? (customer.linkedLeadIds ?? []).map(id => ({ leadId: id }));
                    const linkedLeads: readonly CrmCustomerLinkedLead[] = rawLinked.map(entry => {
                      const matched = leadById.get(entry.leadId);
                      return { ...entry, displayName: entry.displayName ?? matched?.displayName, status: entry.status ?? matched?.status };
                    });
                    const linkedIdSet = new Set(linkedLeads.map(l => l.leadId));
                    const customerDeals = allDeals.filter(d => d.customerId === customerId || linkedIdSet.has(d.leadId));
                    const isRepeat =
                      customerDeals.some(d => d.episodeKind === 'repeat_purchase' || d.episodeKind === 'renewal') ||
                      customerDeals.length > 1 || linkedLeads.length > 1;
                    const contactPoints = customer.contactPoints ?? [];

                    return (
                      <TableRow key={customerId} data-testid={`customer-card-${customerId}`}>
                        <TableCell className="whitespace-normal">
                          <div className="flex items-center gap-2.5">
                            <CustomerAvatar name={customer.displayName} avatarUrl={customer.avatarUrl} seed={customerId} size="sm" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setActiveCustomerId(customerId)}
                                  className="max-w-[220px] truncate text-left font-semibold text-[#18273A] hover:text-[#285BD1] hover:underline"
                                >
                                  {customer.displayName}
                                </button>
                                {isRepeat && (
                                  <Badge variant="secondary" className="gap-1 text-[10px] font-semibold">
                                    <Repeat className="size-2.5" aria-hidden="true" /> Tái mua
                                  </Badge>
                                )}
                              </div>
                              <p className="font-mono text-[11px] text-[#52657A]">{formatShortCode(customerId)}</p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <div className="space-y-1">
                            {(customer.pageName || (customer.conversationCount ?? 0) > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                {customer.pageName && <span className="font-medium text-[#18273A]">{customer.pageName}</span>}
                                {(customer.conversationCount ?? 0) > 0 && (
                                  <span className="rounded bg-[#E7EFFF] px-1.5 py-0.5 text-[10px] font-semibold text-[#244FA8] tabular-nums">
                                    {customer.conversationCount} hội thoại
                                  </span>
                                )}
                                {customer.assigneeName && <span className="text-[11px] text-[#52657A]">· {customer.assigneeName}</span>}
                              </div>
                            )}
                            <div className="flex flex-wrap gap-1">
                              {customer.phone && <Badge variant="outline" className="text-[11px]">{customer.phone}</Badge>}
                              {customer.email && <Badge variant="outline" className="text-[11px]">{customer.email}</Badge>}
                              {contactPoints.slice(0, 4).map((cp, idx) => (
                                <CopyableContactChip key={cp.id ?? `${cp.kind}-${cp.maskedValue ?? cp.value}-${idx}`} kind={cp.kind} value={cp.maskedValue ?? cp.value ?? ''} />
                              ))}
                              {(customer.channels ?? []).slice(0, 2).map((ch, idx) => (
                                <StatusChip key={`${ch.channel}-${ch.handle}-${idx}`} label={`${ch.channel}: ${ch.handle}`} tone="info" />
                              ))}
                              {(customer.tags ?? []).slice(0, 3).map((tag) => (
                                <span key={tag} className="rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-medium text-[#334155]">{tag}</span>
                              ))}
                              {!customer.pageName && !(customer.conversationCount ?? 0) && !customer.phone && !customer.email && !contactPoints.length && !(customer.channels?.length) && (
                                <span className="text-xs text-[#52657A]">{formatUnavailableState('no_records')}</span>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {linkedLeads.length > 0 || customerDeals.length > 0 ? (
                            <div className="space-y-1">
                              {linkedLeads.length > 0 && <p className="text-[11px] font-medium text-[#52657A]">Lead đã liên kết ({linkedLeads.length})</p>}
                              <div className="flex flex-wrap items-center gap-1.5">
                                {linkedLeads.map(lead => {
                                  const leadStatus = lead.status ? formatLeadStatus(lead.status) : null;
                                  return (
                                    <span key={lead.leadId} className="inline-flex items-center gap-1 rounded-md border border-border bg-[#F4F7FB] px-2 py-0.5 text-xs">
                                      <Link to={`/leads/${encodeURIComponent(lead.leadId)}/show`} className="font-medium text-[#285BD1] hover:underline">{lead.displayName ?? formatShortCode(lead.leadId)}</Link>
                                      {leadStatus && <StatusChip label={leadStatus.label} tone={leadStatus.tone} />}
                                      {canManageLinks && (
                                        <button type="button" title="Gỡ liên kết Lead" onClick={() => { setError(''); setLinkReason(''); setLinkEvidenceRef(''); setLinkDialog({ customer, mode: 'unlink', leadId: lead.leadId }); }} data-testid={`unlink-lead-btn-${customerId}-${lead.leadId}`} className="ml-0.5 text-[#52657A] hover:text-[#A52B28]"><Unlink2 className="size-3" aria-hidden="true" /></button>
                                      )}
                                    </span>
                                  );
                                })}
                                {customerDeals.slice(0, 2).map(deal => (
                                  <Link key={deal.id ?? deal.dealId ?? `${deal.leadId}-${deal.stageKey}`} to={`/leads/${encodeURIComponent(deal.leadId)}/show`} className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-xs hover:border-[#285BD1]">
                                    <span className="max-w-[120px] truncate font-medium text-[#18273A]">{deal.title}</span>
                                    <span className="text-[#52657A]">· {formatStageLabel(deal.stageKey)}</span>
                                  </Link>
                                ))}
                              </div>
                            </div>
                          ) : <span className="text-xs text-[#52657A]">Chưa liên kết</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <Button type="button" size="sm" className="h-7 px-2.5 text-xs" onClick={() => setActiveCustomerId(customerId)} data-testid={`open-customer-360-btn-${customerId}`}>
                              Hồ sơ 360
                            </Button>
                            {canUseW1Commerce && (
                              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" title="Đơn hàng & Báo giá" onClick={() => { setError(''); setCommerceCustomer(customer); }} data-testid={`customer-w1-commerce-btn-${customerId}`}>
                                <ShoppingCart className="size-3.5" aria-hidden="true" />
                              </Button>
                            )}
                            {canCreateRepeatEpisode && (
                              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" title="Tái mua / Gia hạn" onClick={() => { setError(''); setRepeatCustomer(customer); }} data-testid={`repeat-episode-btn-${customerId}`}>
                                <RefreshCcw className="size-3.5" aria-hidden="true" />
                              </Button>
                            )}
                            {canManageLinks && (
                              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" title="Liên kết Lead" onClick={() => { setError(''); setTargetLeadId(''); setLinkReason(''); setLinkEvidenceRef(''); setLinkDialog({ customer, mode: 'link' }); }} data-testid={`link-lead-btn-${customerId}`}>
                                <Link2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </section>

          {canManageLinks && (
            <>
              <DisclosureSection title="Quản trị định danh & Tổ chức" summary="Tổ chức, hộ gia đình, rà soát hồ sơ nghi ngờ trùng và liên kết thủ công">
                <OrganizationIdentityPanel revision={revision} />
              </DisclosureSection>
              <PosOrdersContextPanel revision={revision} />
            </>
          )}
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

      {linkDialog && canManageLinks && (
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
                        <option key={l.leadId} value={l.leadId}>{l.displayName} ({formatShortCode(l.leadId)})</option>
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
                <Input id="link-reason" required value={linkReason} onChange={e => setLinkReason(e.target.value)} placeholder={linkDialog.mode === 'link' ? 'VD: Đã gọi xác nhận cùng SĐT và phụ huynh học viên' : 'VD: Liên kết nhầm hồ sơ khác học viên'} />
              </div>
              {linkDialog.mode === 'link' && (
                <div className="grid gap-1.5">
                  <Label htmlFor="link-evidence-ref">Mã bằng chứng xác nhận *</Label>
                  <Input id="link-evidence-ref" required value={linkEvidenceRef} onChange={e => setLinkEvidenceRef(e.target.value)} placeholder="VD: call-log-2026-12-08 hoặc zalo-msg-9921" />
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
      <CustomerW1CommerceDialog
        customer={commerceCustomer}
        open={Boolean(commerceCustomer)}
        onOpenChange={(next) => { if (!next) setCommerceCustomer(null); }}
        onSuccess={() => setRevision(v => v + 1)}
      />
    </div>
  );
}
