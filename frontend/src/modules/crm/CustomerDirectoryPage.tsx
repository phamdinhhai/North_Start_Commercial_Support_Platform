import { useEffect, useState, type FormEvent } from 'react';
import { ContactRound, ExternalLink, Link2, Plus, RefreshCcw, RefreshCw, Search, Unlink2 } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, PageTitle, StatusBadge, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import type { CrmCustomerChannel, CrmCustomerLinkedLead, CrmCustomerRecord, CrmRepeatPurchaseResult } from '@/api/crm-types';
import { OrganizationIdentityPanel } from './OrganizationIdentityPanel';
import { RepeatEpisodeDialog } from './RepeatEpisodeDialog';

function resolveCustomerId(customer: CrmCustomerRecord): string {
  return customer.customerId ?? customer.id ?? '';
}

export function CustomerDirectoryPage() {
  const { session, generation } = useSession();
  const canIntake = NorthStartPermissionProvider.canIntake(session);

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

  useEffect(() => {
    setCreateOpen(false);
    setLinkDialog(null);
    setRepeatCustomer(null);
    setNotice('');
    setError('');
    setBusy(false);
  }, [generation]);

  const queryPath = '/v1/crm/customers' + (search.trim().length >= 2 ? '?search=' + encodeURIComponent(search.trim()) : '');
  const customers = useRemote<{ items?: CrmCustomerRecord[]; customers?: CrmCustomerRecord[] }>(queryPath, revision);
  const leads = useRemote<{ items: LeadRecord[] }>(
    linkDialog?.mode === 'link' ? '/v1/pilot/leads?classification=' + workspaceClassification(session) + '&limit=50' : null,
    revision,
  );
  const items = customers.data?.items ?? customers.data?.customers ?? [];

  async function createCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canIntake) return;
    if (!displayName.trim()) {
      setError('Vui lòng nhập tên Khách hàng 360.');
      return;
    }
    const channels: CrmCustomerChannel[] = [];
    if (phone.trim()) channels.push({ channel: 'phone', handle: phone.trim() });
    if (email.trim()) channels.push({ channel: 'email', handle: email.trim() });
    if (zaloHandle.trim()) channels.push({ channel: 'zalo', handle: zaloHandle.trim() });
    if (facebookHandle.trim()) channels.push({ channel: 'facebook', handle: facebookHandle.trim() });

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request('/v1/crm/customers', {
        method: 'POST',
        body: JSON.stringify({
          displayName: displayName.trim(),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(channels.length > 0 ? { channels } : {}),
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setCreateOpen(false);
      setDisplayName('');
      setPhone('');
      setEmail('');
      setZaloHandle('');
      setFacebookHandle('');
      setNotice('Đã tạo hồ sơ Khách hàng 360. Hồ sơ này tách biệt với Lead (I-01).');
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
    if (!linkDialog || busy || !canIntake) return;
    const customerId = resolveCustomerId(linkDialog.customer);
    const chosenLeadId = (linkDialog.leadId ?? targetLeadId).trim();
    if (!customerId || !chosenLeadId || !linkReason.trim()) {
      setError('Cần chọn Lead và ghi rõ lý do/bằng chứng trước khi xác nhận.');
      return;
    }
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      const endpoint = linkDialog.mode === 'link' ? 'link-lead' : 'unlink-lead';
      await northStart.request(`/v1/crm/customers/${encodeURIComponent(customerId)}/${endpoint}`, {
        method: 'POST',
        body: JSON.stringify({ leadId: chosenLeadId, reason: linkReason.trim() }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setNotice(linkDialog.mode === 'link'
        ? `Đã liên kết thủ công Lead ${chosenLeadId} với ${linkDialog.customer.displayName} (có kiểm toán, có thể gỡ liên kết).`
        : `Đã gỡ liên kết Lead ${chosenLeadId} khỏi ${linkDialog.customer.displayName} (lịch sử được bảo toàn theo I-05).`);
      setLinkDialog(null);
      setTargetLeadId('');
      setLinkReason('');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể cập nhật liên kết Customer ↔ Lead.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <div className="space-y-5" data-testid="customer-directory-page">
      <PageTitle
        eyebrow="Native CRM · Customer 360 (I-01 / I-06)"
        title="Khách hàng 360"
        description="Danh bạ khách hàng đa kênh tách biệt với từng hồ sơ Lead. Mọi liên kết Customer ↔ Lead đều do con người xác nhận kèm lý do và có thể gỡ bỏ không mất lịch sử."
        action={
          <div className="flex flex-wrap gap-2">
            {canIntake && (
              <Button type="button" onClick={() => { setError(''); setCreateOpen(true); }} data-testid="create-customer-btn">
                <Plus className="mr-1.5 size-4" /> Tạo Khách hàng 360
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setRevision(v => v + 1)}>
              <RefreshCw className="size-4" />
            </Button>
          </div>
        }
      />

      <ErrorNotice message={error || customers.error} />
      {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            aria-label="Tìm Khách hàng 360"
            placeholder="Tìm theo tên, SĐT, email…"
            className="pl-9"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          {customers.loading ? 'Đang tải…' : `${items.length} hồ sơ Khách hàng 360`}
        </p>
      </div>

      {!customers.loading && items.length === 0 ? (
        <EmptyState title="Chưa có hồ sơ Khách hàng 360">
          Tạo hồ sơ khách hàng đa kênh và liên kết thủ công với các Lead có bằng chứng (I-01, I-06).
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map(customer => {
            const customerId = resolveCustomerId(customer);
            const linkedLeads: readonly CrmCustomerLinkedLead[] = customer.linkedLeads ?? (customer.linkedLeadIds ?? []).map(id => ({ leadId: id }));
            return (
              <Card key={customerId} data-testid={`customer-card-${customerId}`}>
                <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 pb-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <ContactRound className="size-4 text-primary" /> {customer.displayName}
                    </CardTitle>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">{customerId}</p>
                  </div>
                  {canIntake && (
                    <div className="flex flex-wrap gap-1.5">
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
                        <RefreshCcw className="mr-1.5 size-3.5" /> Tạo cơ hội tái mua / gia hạn
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setError('');
                          setTargetLeadId('');
                          setLinkReason('');
                          setLinkDialog({ customer, mode: 'link' });
                        }}
                        data-testid={`link-lead-btn-${customerId}`}
                      >
                        <Link2 className="mr-1.5 size-3.5" /> Liên kết Lead
                      </Button>
                    </div>
                  )}
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-muted-foreground">Kênh liên hệ đa kênh</p>
                    <div className="flex flex-wrap gap-1.5">
                      {customer.phone && <Badge variant="outline">SĐT: {customer.phone}</Badge>}
                      {customer.email && <Badge variant="outline">Email: {customer.email}</Badge>}
                      {(customer.channels ?? []).map((ch, idx) => (
                        <Badge key={`${ch.channel}-${ch.handle}-${idx}`} variant="secondary">
                          {ch.channel}: {ch.handle}
                        </Badge>
                      ))}
                      {!customer.phone && !customer.email && !(customer.channels?.length) && (
                        <span className="text-xs text-muted-foreground">Chưa có định danh kênh · UNKNOWN</span>
                      )}
                    </div>
                  </div>

                  <div className="border-t pt-3">
                    <p className="text-xs font-semibold text-muted-foreground">
                      Lead đã liên kết thủ công ({linkedLeads.length})
                    </p>
                    {linkedLeads.length > 0 ? (
                      <ul className="mt-2 space-y-2">
                        {linkedLeads.map(lead => (
                          <li key={lead.leadId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link to={`/leads/${encodeURIComponent(lead.leadId)}/show`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                                {lead.displayName ?? lead.leadId} <ExternalLink className="size-3" />
                              </Link>
                              {lead.status && <StatusBadge value={lead.status} />}
                            </div>
                            {canIntake && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => {
                                  setError('');
                                  setLinkReason('');
                                  setLinkDialog({ customer, mode: 'unlink', leadId: lead.leadId });
                                }}
                                data-testid={`unlink-lead-btn-${customerId}-${lead.leadId}`}
                              >
                                <Unlink2 className="mr-1 size-3" /> Gỡ liên kết
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-xs text-muted-foreground">Chưa có Lead được liên kết. Không tự động gộp hồ sơ.</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <OrganizationIdentityPanel revision={revision} />

      {createOpen && (
        <Dialog open onOpenChange={open => { if (!open && !busy) setCreateOpen(false); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Tạo hồ sơ Khách hàng 360</DialogTitle>
              <DialogDescription>Thực thể Customer tách biệt với Lead (I-01).</DialogDescription>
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
              <DialogTitle>{linkDialog.mode === 'link' ? 'Liên kết Lead thủ công (có bằng chứng)' : 'Gỡ liên kết Lead (có thể hoàn tác)'}</DialogTitle>
              <DialogDescription>
                Khách hàng: {linkDialog.customer.displayName}. Thao tác được ghi nhật ký kiểm toán append-only (I-05, I-06).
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
                      {leads.data.items.map(l => <option key={l.leadId} value={l.leadId}>{l.displayName} ({l.leadId})</option>)}
                    </select>
                  ) : (
                    <Input id="link-lead-select" required value={targetLeadId} onChange={e => setTargetLeadId(e.target.value)} placeholder="Nhập Lead ID..." />
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Lead sẽ gỡ liên kết: <strong className="font-mono text-foreground">{linkDialog.leadId}</strong></p>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="link-reason">Lý do & bằng chứng xác nhận *</Label>
                <Input
                  id="link-reason"
                  required
                  value={linkReason}
                  onChange={e => setLinkReason(e.target.value)}
                  placeholder={linkDialog.mode === 'link' ? 'VD: Đã gọi xác nhận cùng SĐT và phụ huynh học viên' : 'VD: Liên kết nhầm hồ sơ khác học viên'}
                />
              </div>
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
            const createdLeadId = result.newLeadId ?? result.leadId ?? 'UNKNOWN';
            const createdDealId = result.newDeal?.id ?? result.newDeal?.dealId ?? result.dealId ?? null;
            const kindLabel = result.episodeKind === 'renewal' ? 'gia hạn' : 'tái mua';
            setNotice(
              `Đã khởi tạo cơ hội ${kindLabel} mới (Lead ${createdLeadId}${createdDealId ? ` · Deal ${createdDealId}` : ''}) cho ${repeatCustomer.displayName}. Lịch sử mua cũ được bảo toàn, không tự động gộp hồ sơ (I-01/I-06/I-07).`,
            );
            setRepeatCustomer(null);
            setRevision(v => v + 1);
          }}
        />
      )}
    </div>
  );
}
