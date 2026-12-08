import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, PlusCircle, Receipt, ShieldCheck } from 'lucide-react';
import { HttpError } from 'ra-core';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  formatDateTimeVi,
  formatMoneyMinor,
  type RevenueOrderRecord,
  type RevenuePaymentRecord,
} from '@/api/w4-types';

function isCorroborated(payment: RevenuePaymentRecord): boolean {
  const status = String(payment.corroborationStatus ?? payment.verificationStatus ?? 'claimed').toLowerCase();
  return status === 'corroborated' || status === 'verified';
}

export function LeadOrdersPanel({ leadId, revision }: { readonly leadId: string; readonly revision: number }) {
  const { session, generation } = useSession();
  const canCreate = NorthStartPermissionProvider.canIntake(session);
  const canCorroborate = NorthStartPermissionProvider.canManage(session);

  const [orders, setOrders] = useState<RevenueOrderRecord[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [localRevision, setLocalRevision] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create order form
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [grossAmount, setGrossAmount] = useState('');
  const [sourceSystem, setSourceSystem] = useState<'native_crm' | 'pancake_pos'>('native_crm');
  const [externalOrderRef, setExternalOrderRef] = useState('');

  // Append payment form
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [entryKind, setEntryKind] = useState<'deposit' | 'payment' | 'refund'>('deposit');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('bank_transfer');
  const [evidenceRef, setEvidenceRef] = useState('');

  const epochRef = useRef(0);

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

    if (!leadId) return () => { alive = false; controller.abort(); };

    northStart
      .request<{ items?: RevenueOrderRecord[]; orders?: RevenueOrderRecord[] }>(
        `/v1/revenue/orders?leadId=${encodeURIComponent(leadId)}`,
        { signal: controller.signal, redirectOnForbidden: false },
      )
      .then(resp => {
        if (!alive || token !== epochRef.current) return;
        setOrders(resp.items ?? resp.orders ?? []);
      })
      .catch(cause => {
        if (!alive || token !== epochRef.current) return;
        if (cause instanceof HttpError && (cause.status === 404 || cause.status === 403)) {
          setUnavailable(true);
        } else {
          setUnavailable(true);
        }
      });

    return () => {
      alive = false;
      epochRef.current += 1;
      controller.abort();
    };
  }, [leadId, revision, localRevision, generation]);

  if (unavailable || orders === null) return null;

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canCreate) return;
    const amountMinor = Math.round(Number(grossAmount));
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError('Số tiền đơn hàng phải lớn hơn 0 (VND).');
      return;
    }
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
      setNotice('Đã tạo đơn ghi danh khóa học. Doanh thu vẫn ở trạng thái UNKNOWN cho tới khi đối soát chứng từ thanh toán.');
      setLocalRevision(v => v + 1);
    } catch (cause: any) {
      if (token !== epochRef.current || ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? 'Bạn không có quyền tạo đơn ghi danh cho hồ sơ này.' : cause?.message || 'Không thể tạo đơn ghi danh.');
    } finally {
      if (token === epochRef.current && ticket === northStart.generation) setBusy(null);
    }
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>, orderId: string) {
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
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy(`pay-${orderId}`);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/revenue/orders/${encodeURIComponent(orderId)}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          entryKind,
          amountMinor,
          paymentMethod,
          evidenceRef: evidenceRef.trim(),
        }),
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

  async function corroboratePayment(paymentId: string) {
    if (busy || !canCorroborate) return;
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    setBusy(`corroborate-${paymentId}`);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/revenue/payments/${encodeURIComponent(paymentId)}/corroborate`, {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      if (token !== epochRef.current || ticket !== northStart.generation) return;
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
            <Receipt className="size-4 text-primary" aria-hidden="true" /> Đơn ghi danh & Đối soát thanh toán (ADR-008)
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
            {showOrderForm ? 'Đóng biểu mẫu' : 'Tạo đơn ghi danh'}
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
            <p className="font-semibold text-foreground">Tạo đơn ghi danh khóa học mới (VND)</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1">
                <Label htmlFor="order-gross-amount" className="text-xs">Tổng học phí (VND) *</Label>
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
                  onChange={e => setSourceSystem(e.target.value as 'native_crm' | 'pancake_pos')}
                  className="h-9 rounded-md border bg-background px-2.5 text-xs"
                >
                  <option value="native_crm">native_crm (Native CRM)</option>
                  <option value="pancake_pos">pancake_pos (Pancake POS)</option>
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
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowOrderForm(false)}>Hủy</Button>
              <Button type="submit" size="sm" disabled={busy === 'create-order'} data-testid="submit-create-order-button">
                {busy === 'create-order' ? 'Đang tạo…' : 'Lưu đơn ghi danh'}
              </Button>
            </div>
          </form>
        )}

        {orders.length === 0 ? (
          <p className="text-muted-foreground">Chưa có đơn ghi danh khóa học nào cho hồ sơ này.</p>
        ) : (
          <div className="space-y-3">
            {orders.map(order => {
              const payments = order.payments ?? [];
              const currency = order.currency || 'VND';
              return (
                <div key={order.orderId} className="rounded-lg border p-3.5 space-y-3" data-testid={`order-card-${order.orderId}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">
                        Đơn #{order.externalOrderRef || order.orderId.slice(0, 8)} · {formatMoneyMinor(order.grossAmountMinor, currency)}
                      </p>
                      <p className="mt-0.5 text-muted-foreground">
                        Nguồn: {order.sourceSystem} · Tạo lúc: {formatDateTimeVi(order.createdAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{currency}</Badge>
                      {canCreate && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-expanded={paymentOrderId === order.orderId}
                          onClick={() => setPaymentOrderId(paymentOrderId === order.orderId ? null : order.orderId)}
                          data-testid={`toggle-payment-form-${order.orderId}`}
                        >
                          + Ghi nhận thanh toán / hoàn tiền
                        </Button>
                      )}
                    </div>
                  </div>

                  {paymentOrderId === order.orderId && canCreate && (
                    <form
                      className="space-y-2.5 rounded-md border bg-muted/20 p-3"
                      onSubmit={event => void submitPayment(event, order.orderId)}
                      data-testid="append-payment-form"
                    >
                      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="grid gap-1">
                          <Label htmlFor={`pay-kind-${order.orderId}`} className="text-xs">Loại bút toán</Label>
                          <select
                            id={`pay-kind-${order.orderId}`}
                            value={entryKind}
                            onChange={e => setEntryKind(e.target.value as 'deposit' | 'payment' | 'refund')}
                            className="h-9 rounded-md border bg-background px-2 text-xs"
                          >
                            <option value="deposit">Đặt cọc (deposit)</option>
                            <option value="payment">Thanh toán (payment)</option>
                            <option value="refund">Hoàn tiền (refund)</option>
                          </select>
                        </div>
                        <div className="grid gap-1">
                          <Label htmlFor={`pay-amount-${order.orderId}`} className="text-xs">Số tiền ({currency}) *</Label>
                          <Input
                            id={`pay-amount-${order.orderId}`}
                            type="number"
                            min={1}
                            required
                            value={paymentAmount}
                            onChange={e => setPaymentAmount(e.target.value)}
                            placeholder="VD: 3000000"
                          />
                        </div>
                        <div className="grid gap-1">
                          <Label htmlFor={`pay-method-${order.orderId}`} className="text-xs">Phương thức</Label>
                          <select
                            id={`pay-method-${order.orderId}`}
                            value={paymentMethod}
                            onChange={e => setPaymentMethod(e.target.value)}
                            className="h-9 rounded-md border bg-background px-2 text-xs"
                          >
                            <option value="bank_transfer">Chuyển khoản ngân hàng</option>
                            <option value="cash">Tiền mặt</option>
                            <option value="card">Thẻ / POS</option>
                            <option value="ewallet">Ví điện tử</option>
                          </select>
                        </div>
                        <div className="grid gap-1">
                          <Label htmlFor={`pay-evidence-${order.orderId}`} className="text-xs">Mã chứng từ / UNC *</Label>
                          <Input
                            id={`pay-evidence-${order.orderId}`}
                            required
                            value={evidenceRef}
                            onChange={e => setEvidenceRef(e.target.value)}
                            placeholder="VD: FT261208-0099"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="ghost" onClick={() => setPaymentOrderId(null)}>Hủy</Button>
                        <Button type="submit" size="sm" disabled={busy === `pay-${order.orderId}`}>
                          {busy === `pay-${order.orderId}` ? 'Đang ghi…' : 'Ghi nhận bút toán'}
                        </Button>
                      </div>
                    </form>
                  )}

                  {payments.length > 0 ? (
                    <ul className="space-y-2 border-t pt-2.5">
                      {payments.map(payment => {
                        const verified = isCorroborated(payment);
                        return (
                          <li
                            key={payment.paymentId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background p-2.5"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold">
                                {payment.entryKind.toUpperCase()} · {formatMoneyMinor(payment.amountMinor, payment.currency || currency)}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                Phương thức: {payment.paymentMethod ?? 'UNKNOWN'} · Chứng từ: {payment.evidenceRef ?? 'UNKNOWN'}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {verified ? (
                                <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-900" data-testid="payment-status-corroborated">
                                  <CheckCircle2 className="mr-1 size-3" /> Corroborated (Đã xác minh)
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-950" data-testid="payment-status-claimed">
                                  Claimed (Chưa xác minh -&gt; Revenue: UNKNOWN)
                                </Badge>
                              )}
                              {!verified && canCorroborate && (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busy === `corroborate-${payment.paymentId}`}
                                  onClick={() => void corroboratePayment(payment.paymentId)}
                                  data-testid={`corroborate-payment-${payment.paymentId}`}
                                >
                                  <ShieldCheck className="mr-1.5 size-3.5" />
                                  {busy === `corroborate-${payment.paymentId}` ? 'Đang đối soát…' : 'Xác minh đối soát chứng từ'}
                                </Button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="border-t pt-2 text-muted-foreground">Chưa có bút toán cọc/thanh toán cho đơn này.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
