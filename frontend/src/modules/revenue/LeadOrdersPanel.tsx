import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { PlusCircle, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import type { CrmLeadContextResponse, CrmProfileResponse } from '@/api/crm-types';
import {
  type RevenueOrderRecord,
  type RevenueOrderSourceSystem,
  type RevenuePaymentEntryKind,
  type RevenuePaymentMethod,
  type RevenuePaymentRecord,
} from '@/api/w4-types';
import { isEducationProfile, isUuidLike } from '@/modules/crm/assignee-display';
import { LeadOrderCard } from './LeadOrderCard';
import { buildCorroboratePaymentPayload, buildRecordPaymentPayload } from './revenue-contract';

function resolveContextCustomerId(ctx?: CrmLeadContextResponse | null): string | null {
  if (!ctx) return null;
  if (ctx.customer) return ctx.customer.customerId ?? ctx.customer.id ?? null;
  const linked = ctx.linkedCustomer;
  if (!linked) return null;
  if ('customer' in linked && linked.customer) {
    return linked.customer.customerId ?? linked.customer.id ?? null;
  }
  const direct = linked as { readonly customerId?: string; readonly id?: string };
  return direct.customerId ?? direct.id ?? null;
}

export function LeadOrdersPanel({
  leadId,
  revision,
  dealId,
  customerId,
}: {
  readonly leadId: string;
  readonly revision: number;
  readonly dealId?: string | null;
  readonly customerId?: string | null;
}) {
  const { session, generation } = useSession();
  const canCreate = NorthStartPermissionProvider.canIntake(session);
  const canCorroborate = NorthStartPermissionProvider.canManage(session);

  const profile = useRemote<CrmProfileResponse>('/v1/crm/profile', revision);
  const leadContext = useRemote<CrmLeadContextResponse>(
    leadId ? `/v1/crm/leads/${encodeURIComponent(leadId)}/context` : null,
    revision,
  );
  const isEducation = isEducationProfile(profile.data);
  const resolvedCustomerId = useMemo(() => {
    const candidate = customerId ?? resolveContextCustomerId(leadContext.data);
    return candidate && isUuidLike(candidate) ? candidate : null;
  }, [customerId, leadContext.data]);
  const leadDeals = useMemo(() => (leadContext.data?.deals ?? []).filter(
    deal => !resolvedCustomerId || !deal.customerId || deal.customerId === resolvedCustomerId,
  ), [leadContext.data, resolvedCustomerId]);
  const defaultDealId = useMemo(() => {
    const requestedDeal = leadDeals.find(deal => (deal.dealId ?? deal.id) === dealId);
    const activeDeal = requestedDeal ?? leadDeals.find(deal => deal.subStatusCategory !== 'cancel');
    const candidate = activeDeal?.dealId ?? activeDeal?.id ?? '';
    return isUuidLike(candidate) ? candidate : '';
  }, [dealId, leadDeals]);

  const [orders, setOrders] = useState<RevenueOrderRecord[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [localRevision, setLocalRevision] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create order form
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [grossAmount, setGrossAmount] = useState('');
  const [sourceSystem, setSourceSystem] = useState<RevenueOrderSourceSystem>('native_crm');
  const [externalOrderRef, setExternalOrderRef] = useState('');
  const [selectedDealId, setSelectedDealId] = useState('');

  // Append payment form
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [entryKind, setEntryKind] = useState<RevenuePaymentEntryKind>('payment');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<RevenuePaymentMethod>('bank_transfer');
  const [evidenceRef, setEvidenceRef] = useState('');

  // Corroborate payment form (manager/admin)
  const [corroboratingPaymentId, setCorroboratingPaymentId] = useState<string | null>(null);
  const [corroborateEvidenceRef, setCorroborateEvidenceRef] = useState('');
  const [corroborateNote, setCorroborateNote] = useState('');

  const epochRef = useRef(0);

  useEffect(() => {
    setSelectedDealId(defaultDealId);
  }, [defaultDealId]);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const token = ++epochRef.current;
    setOrders(null);
    setUnavailable(false);
    setError('');
    setNotice('');
    setShowOrderForm(false);
    setPaymentOrderId(null);
    setCorroboratingPaymentId(null);
    setCorroborateEvidenceRef('');
    setCorroborateNote('');

    if (!leadId) return () => { alive = false; controller.abort(); };

    northStart
      .request<{ items?: RevenueOrderRecord[] }>(
        `/v1/revenue/orders?leadId=${encodeURIComponent(leadId)}`,
        { signal: controller.signal, redirectOnForbidden: false },
      )
      .then(resp => {
        if (!alive || token !== epochRef.current) return;
        setOrders(resp.items ?? []);
      })
      .catch(() => {
        if (!alive || token !== epochRef.current) return;
        setUnavailable(true);
      });

    return () => {
      alive = false;
      epochRef.current += 1;
      controller.abort();
    };
  }, [leadId, revision, localRevision, generation]);

  if (unavailable || orders === null) return null;

  const orderNoun = isEducation ? 'Đơn ghi danh khóa học' : 'Đơn hàng thương mại';
  const orderNounLower = isEducation ? 'đơn ghi danh khóa học' : 'đơn hàng thương mại';
  const amountFieldLabel = isEducation ? 'Tổng học phí (VND) *' : 'Tổng giá trị đơn hàng (VND) *';
  const createButtonLabel = isEducation ? 'Tạo đơn ghi danh' : 'Tạo đơn hàng';
  const saveButtonLabel = isEducation ? 'Lưu đơn ghi danh' : 'Lưu đơn hàng';

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canCreate) return;
    const amountMinor = Math.round(Number(grossAmount));
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError('Số tiền đơn hàng phải lớn hơn 0 (VND).');
      return;
    }
    const effectiveDealId = isUuidLike(selectedDealId) ? selectedDealId : null;
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy('create-order');
    setError('');
    setNotice('');
    try {
      await northStart.request('/v1/revenue/orders', {
        method: 'POST',
        body: JSON.stringify({
          leadId,
          ...(effectiveDealId ? { dealId: effectiveDealId } : {}),
          ...(resolvedCustomerId ? { customerId: resolvedCustomerId } : {}),
          grossAmountMinor: amountMinor,
          currency: 'VND',
          sourceSystem,
          ...(externalOrderRef.trim() ? { externalOrderRef: externalOrderRef.trim() } : {}),
        }),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setGrossAmount('');
      setExternalOrderRef('');
      setShowOrderForm(false);
      setNotice(`Đã tạo ${orderNounLower}. Doanh thu vẫn ở trạng thái UNKNOWN cho tới khi đối soát chứng từ thanh toán.`);
      setLocalRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(
        cause?.status === 403
          ? `Bạn không có quyền tạo ${orderNounLower} cho hồ sơ này.`
          : cause?.message || `Không thể tạo ${orderNounLower}.`,
      );
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>, order: RevenueOrderRecord) {
    event.preventDefault();
    if (busy || !canCreate) return;
    const amountMinor = Math.round(Number(paymentAmount));
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError('Số tiền thanh toán / hoàn tiền phải lớn hơn 0.');
      return;
    }
    if (!evidenceRef.trim()) {
      setError('Vui lòng nhập mã chứng từ / tham chiếu giao dịch.');
      return;
    }
    const orderId = order.id;
    const payload = buildRecordPaymentPayload({
      order,
      entryKind,
      amountMinor,
      paymentMethod,
      evidenceRef,
    });
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy(`pay-${orderId}`);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/revenue/orders/${encodeURIComponent(orderId)}/payments`, {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setPaymentAmount('');
      setEvidenceRef('');
      setPaymentOrderId(null);
      setNotice('Đã ghi nhận bút toán thanh toán/hoàn tiền (Claimed — chờ Manager/Admin đối soát chứng từ).');
      setLocalRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? 'Bạn không có quyền ghi nhận thanh toán.' : cause?.message || 'Không thể ghi nhận thanh toán.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  function openCorroborateForm(payment: RevenuePaymentRecord) {
    if (corroboratingPaymentId === payment.id) {
      setCorroboratingPaymentId(null);
      setCorroborateEvidenceRef('');
      setCorroborateNote('');
      return;
    }
    setError('');
    setCorroboratingPaymentId(payment.id);
    setCorroborateEvidenceRef(payment.evidenceRef || '');
    setCorroborateNote('');
  }

  async function submitCorroborate(event: FormEvent<HTMLFormElement>, paymentId: string) {
    event.preventDefault();
    if (busy || !canCorroborate) return;
    const trimmedEvidence = corroborateEvidenceRef.trim();
    if (!trimmedEvidence) {
      setError('Vui lòng nhập mã chứng từ đối soát (evidenceRef) trước khi xác minh.');
      return;
    }
    const payload = buildCorroboratePaymentPayload({
      evidenceRef: trimmedEvidence,
      note: corroborateNote,
    });
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy(`corroborate-${paymentId}`);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/revenue/payments/${encodeURIComponent(paymentId)}/corroborate`, {
        method: 'POST',
        body: JSON.stringify(payload),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setCorroboratingPaymentId(null);
      setCorroborateEvidenceRef('');
      setCorroborateNote('');
      setNotice('Đã xác minh đối soát chứng từ thanh toán -> ghi nhận vào Doanh thu xác minh & Versioned Attribution (ADR-008).');
      setLocalRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? 'Chỉ Manager hoặc Admin mới được xác minh đối soát chứng từ.' : cause?.message || 'Không thể xác minh đối soát chứng từ.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  return (
    <Card className="mt-5" data-testid="lead-orders-panel">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Receipt className="size-4 text-primary" aria-hidden="true" /> {orderNoun} &amp; Đối soát thanh toán (ADR-008)
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Phân biệt rõ thanh toán do Sales ghi nhận (Claimed) và doanh thu đã đối soát chứng từ (Corroborated).
          </p>
        </div>
        {canCreate && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={showOrderForm}
            onClick={() => setShowOrderForm(prev => !prev)}
            data-testid="toggle-create-order-button"
          >
            <PlusCircle className="mr-1.5 size-3.5" aria-hidden="true" />
            {showOrderForm ? 'Đóng biểu mẫu' : createButtonLabel}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4 text-xs" aria-busy={busy !== null}>
        <ErrorNotice message={error} />
        <div aria-live="polite" aria-atomic="true">
          {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-teal-950">{notice}</p>}
        </div>

        {showOrderForm && canCreate && (
          <form
            className="space-y-3 rounded-lg border bg-muted/20 p-3.5"
            onSubmit={event => void submitOrder(event)}
            data-testid="create-order-form"
          >
            <p className="font-semibold text-foreground">Tạo {orderNounLower} mới (VND)</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1">
                <Label htmlFor="order-gross-amount" className="text-xs">{amountFieldLabel}</Label>
                <Input
                  id="order-gross-amount"
                  type="number"
                  min={1}
                  required
                  value={grossAmount}
                  onChange={e => setGrossAmount(e.target.value)}
                  placeholder="VD: 12000000"
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="order-source-system" className="text-xs">Hệ thống nguồn</Label>
                <select
                  id="order-source-system"
                  value={sourceSystem}
                  onChange={e => setSourceSystem(e.target.value as RevenueOrderSourceSystem)}
                  className="h-9 rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="native_crm">native_crm (Native CRM)</option>
                  <option value="pancake_pos">pancake_pos (Pancake POS)</option>
                  <option value="external_crm">external_crm (External CRM)</option>
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="order-external-ref" className="text-xs">Mã đơn ngoài (tùy chọn)</Label>
                <Input
                  id="order-external-ref"
                  value={externalOrderRef}
                  onChange={e => setExternalOrderRef(e.target.value)}
                  placeholder="VD: POS-2026-001"
                />
              </div>
            </div>
            {leadDeals.length > 0 && (
              <div className="grid gap-1">
                <Label htmlFor="order-linked-deal" className="text-xs">Gắn cơ hội kinh doanh (tùy chọn)</Label>
                <select
                  id="order-linked-deal"
                  value={selectedDealId}
                  onChange={e => setSelectedDealId(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="">Không gắn cơ hội</option>
                  {leadDeals.map(deal => {
                    const id = deal.dealId ?? deal.id ?? '';
                    if (!isUuidLike(id)) return null;
                    return (
                      <option key={id} value={id}>
                        {deal.title} ({deal.stageKey})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowOrderForm(false)}>Hủy</Button>
              <Button type="submit" size="sm" disabled={busy === 'create-order'} data-testid="submit-create-order-button">
                {busy === 'create-order' ? 'Đang tạo…' : saveButtonLabel}
              </Button>
            </div>
          </form>
        )}

        {orders.length === 0 ? (
          <p className="text-muted-foreground">Chưa có {orderNounLower} nào cho hồ sơ này.</p>
        ) : (
          <div className="space-y-3">
            {orders.map(order => (
              <LeadOrderCard
                key={order.id}
                order={order}
                canCreate={canCreate}
                canCorroborate={canCorroborate}
                busy={busy}
                paymentFormOpen={paymentOrderId === order.id}
                entryKind={entryKind}
                paymentAmount={paymentAmount}
                paymentMethod={paymentMethod}
                evidenceRef={evidenceRef}
                corroboratingPaymentId={corroboratingPaymentId}
                corroborateEvidenceRef={corroborateEvidenceRef}
                corroborateNote={corroborateNote}
                onTogglePaymentForm={() => setPaymentOrderId(paymentOrderId === order.id ? null : order.id)}
                onEntryKindChange={setEntryKind}
                onPaymentAmountChange={setPaymentAmount}
                onPaymentMethodChange={setPaymentMethod}
                onEvidenceRefChange={setEvidenceRef}
                onSubmitPayment={event => void submitPayment(event, order)}
                onOpenCorroborate={openCorroborateForm}
                onCorroborateEvidenceRefChange={setCorroborateEvidenceRef}
                onCorroborateNoteChange={setCorroborateNote}
                onCloseCorroborate={() => setCorroboratingPaymentId(null)}
                onSubmitCorroborate={(event, paymentId) => void submitCorroborate(event, paymentId)}
              />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
