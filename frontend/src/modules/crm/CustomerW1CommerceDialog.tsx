import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { FileText, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorNotice, useRemote } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import type { CrmCustomerRecord } from '@/api/crm-types';
import { DeterministicPricingWidget } from './DeterministicPricingWidget';
import {
  buildW1CommercePayload,
  canConvertW1Quote,
  canManageW1Commerce,
  formatW1Money,
  type W1CatalogProduct,
  type W1OrderRecord,
  type W1QuoteRecord,
} from '../revenue/w1-commerce-contract';

interface DraftLineRow {
  readonly key: string;
  readonly productId: string;
  readonly quantity: string;
  readonly discountMinor: string;
}

const QUOTE_STATUS_LABELS: Record<W1QuoteRecord['status'], string> = {
  draft: 'Nháp',
  issued: 'Đã phát hành',
  accepted: 'Đã chấp thuận',
  superseded: 'Đã thay thế',
  cancelled: 'Đã hủy',
  converted: 'Đã chuyển đơn hàng',
};

function createIdemKey(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export function CustomerW1CommerceDialog({
  customer,
  open,
  onOpenChange,
  onSuccess,
}: {
  readonly customer: CrmCustomerRecord | null;
  readonly open: boolean;
  readonly onOpenChange: (next: boolean) => void;
  readonly onSuccess?: () => void;
}) {
  const { session, generation } = useSession();
  const role = session.context?.role;
  const canMutate = canManageW1Commerce(role);
  const customerId = customer ? (customer.customerId ?? customer.id ?? '') : '';

  const [tab, setTab] = useState<'orders' | 'quotes'>('orders');
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [orderDiscount, setOrderDiscount] = useState('0');
  const [notes, setNotes] = useState('');
  const [idemKey, setIdemKey] = useState(() => createIdemKey('w1-order'));
  const [lines, setLines] = useState<readonly DraftLineRow[]>([
    { key: 'line-1', productId: '', quantity: '1', discountMinor: '0' },
  ]);

  useEffect(() => {
    setNotice('');
    setError('');
    setBusy(false);
    setOrderDiscount('0');
    setNotes('');
    setIdemKey(createIdemKey('w1-order'));
    setLines([{ key: 'line-1', productId: '', quantity: '1', discountMinor: '0' }]);
  }, [generation, customerId, open]);

  const catalogRes = useRemote<{ items?: W1CatalogProduct[] }>(open ? '/v1/crm/catalog' : null, rev);
  const ordersRes = useRemote<{ items?: W1OrderRecord[] }>(
    open && customerId ? `/v1/revenue/orders?customerId=${encodeURIComponent(customerId)}` : null,
    rev,
  );
  const quotesRes = useRemote<{ items?: W1QuoteRecord[] }>(
    open && customerId ? `/v1/revenue/quotes?customerId=${encodeURIComponent(customerId)}` : null,
    rev,
  );

  const activeProducts = useMemo(
    () => (catalogRes.data?.items ?? []).filter((p) => p.active),
    [catalogRes.data?.items],
  );
  const catalogById = useMemo(
    () => new Map((catalogRes.data?.items ?? []).map((p) => [p.id, p])),
    [catalogRes.data?.items],
  );
  const orders = ordersRes.data?.items ?? [];
  const quotes = quotesRes.data?.items ?? [];

  function updateLine(key: string, patch: Partial<DraftLineRow>) {
    setLines((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setIdemKey(createIdemKey('w1-order'));
  }

  async function submitCreate(mode: 'order' | 'quote', event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canMutate || !customerId) return;
    const parsedLines = lines
      .filter((l) => l.productId)
      .map((l) => ({
        productId: l.productId,
        quantity: Number(l.quantity),
        discountMinor: Number(l.discountMinor || '0'),
      }));
    const built = buildW1CommercePayload({
      customerId,
      lines: parsedLines,
      catalogById,
      orderDiscountMinor: Number(orderDiscount || '0'),
      notes,
    });
    if (!built.ok) {
      setError(built.error);
      return;
    }

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const endpoint = mode === 'order' ? '/v1/revenue/orders' : '/v1/revenue/quotes';
      await northStart.request(endpoint, {
        method: 'POST',
        headers: mode === 'order' ? { 'Idempotency-Key': idemKey } : undefined,
        body: JSON.stringify(built.body),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setNotice(
        mode === 'order'
          ? 'Đã tạo Đơn hàng trực tiếp với snapshot giá bất biến (không tạo Lead giả).'
          : 'Đã tạo Báo giá phiên bản nháp. Phát hành & xác nhận chấp thuận trước khi chuyển thành đơn hàng.',
      );
      setOrderDiscount('0');
      setNotes('');
      setIdemKey(createIdemKey('w1-order'));
      setLines([{ key: `line-${Date.now()}`, productId: '', quantity: '1', discountMinor: '0' }]);
      setRev((v) => v + 1);
      onSuccess?.();
    } catch (cause: any) {
      if (ticket === northStart.generation) {
        setError(cause?.message || 'Không thể lưu đơn hàng/báo giá.');
      }
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  async function runQuoteAction(quoteId: string, action: 'issue' | 'accept' | 'convert-to-order') {
    if (busy || !canMutate) return;
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await northStart.request(`/v1/revenue/quotes/${encodeURIComponent(quoteId)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setNotice(
        action === 'issue'
          ? 'Đã phát hành báo giá.'
          : action === 'accept'
            ? 'Đã xác nhận khách hàng chấp thuận báo giá.'
            : 'Đã chuyển báo giá thành Đơn hàng chính thức với nguyên giá snapshot.',
      );
      setRev((v) => v + 1);
      if (action === 'convert-to-order') setTab('orders');
      onSuccess?.();
    } catch (cause: any) {
      if (ticket === northStart.generation) setError(cause?.message || 'Thao tác báo giá thất bại.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-3xl overflow-y-auto p-6" data-testid="customer-w1-commerce-dialog">
        <DialogHeader>
          <DialogTitle>Đơn hàng trực tiếp & Báo giá — {customer?.displayName ?? ''}</DialogTitle>
          <DialogDescription>
            Tạo đơn hàng trực tiếp gắn với Khách hàng (không tạo Lead giả) với tổng tiền và snapshot giá bất biến tính tại máy chủ.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 border-b border-border pb-2">
          <Button type="button" size="sm" variant={tab === 'orders' ? 'default' : 'outline'} onClick={() => setTab('orders')} data-testid="w1-tab-orders">
            <ShoppingCart className="mr-1.5 size-3.5" aria-hidden="true" /> Đơn hàng ({orders.length})
          </Button>
          <Button type="button" size="sm" variant={tab === 'quotes' ? 'default' : 'outline'} onClick={() => setTab('quotes')} data-testid="w1-tab-quotes">
            <FileText className="mr-1.5 size-3.5" aria-hidden="true" /> Báo giá ({quotes.length})
          </Button>
        </div>

        {notice && <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
        {error && <ErrorNotice message={error} />}

        {canMutate && (
          <form onSubmit={(e) => submitCreate(tab === 'orders' ? 'order' : 'quote', e)} className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5">
            <p className="text-xs font-semibold text-foreground">
              {tab === 'orders' ? 'Tạo đơn hàng trực tiếp mới' : 'Tạo báo giá nháp mới'}
            </p>
            {activeProducts.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-border bg-card px-3 py-2.5 text-xs">
                <span className="text-muted-foreground">Chưa có sản phẩm/dịch vụ đang hoạt động trong Danh mục.</span>
                <Link to="/products" onClick={() => onOpenChange(false)} className="font-medium text-primary hover:underline">
                  Mở Danh mục sản phẩm →
                </Link>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  {lines.map((row, idx) => (
                    <div key={row.key} className="grid grid-cols-12 items-end gap-2">
                      <div className="col-span-6">
                        <Label className="text-xs">Sản phẩm #{idx + 1}</Label>
                        <select
                          className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                          value={row.productId}
                          onChange={(e) => updateLine(row.key, { productId: e.target.value })}
                          data-testid={`w1-line-product-${idx}`}
                        >
                          <option value="">-- Chọn sản phẩm --</option>
                          {activeProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code} · {p.name} ({formatW1Money(p.priceMinor, p.currency)})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <Label className="text-xs">SL</Label>
                        <Input type="number" min={1} value={row.quantity} onChange={(e) => updateLine(row.key, { quantity: e.target.value })} className="mt-1 h-9 text-xs" data-testid={`w1-line-qty-${idx}`} />
                      </div>
                      <div className="col-span-3">
                        <Label className="text-xs">Giảm dòng</Label>
                        <Input type="number" min={0} value={row.discountMinor} onChange={(e) => updateLine(row.key, { discountMinor: e.target.value })} className="mt-1 h-9 text-xs" />
                      </div>
                      <div className="col-span-1">
                        {lines.length > 1 && (
                          <Button type="button" size="icon" variant="ghost" className="h-9 w-9" onClick={() => setLines((prev) => prev.filter((x) => x.key !== row.key))} aria-label="Xóa dòng">
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <DeterministicPricingWidget
                  productId={lines[0]?.productId ?? ''}
                  quantity={Number(lines[0]?.quantity ?? 1)}
                />
                <div className="space-y-3 border-t border-border/70 pt-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label className="text-xs">Giảm toàn đơn (VND)</Label>
                      <Input type="number" min={0} value={orderDiscount} onChange={(e) => { setOrderDiscount(e.target.value); setIdemKey(createIdemKey('w1-order')); }} className="mt-1 h-9 w-full text-xs" />
                    </div>
                    <div>
                      <Label className="text-xs">Ghi chú thương mại</Label>
                      <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Điều kiện áp dụng, ưu đãi…" className="mt-1 h-9 w-full text-xs" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setLines((prev) => [...prev, { key: `line-${Date.now()}`, productId: '', quantity: '1', discountMinor: '0' }])}>
                      <Plus className="mr-1 size-3.5" /> Thêm dòng sản phẩm
                    </Button>
                    <Button type="submit" size="sm" disabled={busy} data-testid="w1-submit-btn">
                      {busy ? 'Đang lưu...' : tab === 'orders' ? 'Tạo đơn trực tiếp' : 'Tạo báo giá nháp'}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </form>
        )}

        {tab === 'orders' ? (
          ordersRes.loading ? (
            <p className="text-xs text-muted-foreground">Đang tải đơn hàng...</p>
          ) : orders.length === 0 ? (
            <EmptyState title="Chưa có đơn hàng nào">
              Tạo đơn hàng trực tiếp ở trên hoặc chuyển đổi từ báo giá đã chấp thuận.
            </EmptyState>
          ) : (
            <div className="space-y-2">
              {orders.map((ord) => (
                <div key={ord.id} className="rounded-lg border border-border p-3 text-xs" data-testid={`w1-order-item-${ord.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{formatW1Money(ord.grossAmountMinor, ord.currency)}</span>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline">{ord.orderModel === 'itemized_w1' ? 'Chi tiết W1' : 'Đơn tổng cũ'}</Badge>
                      <Badge variant="secondary">{ord.orderStatus}</Badge>
                      <Badge variant="outline">
                        Doanh thu xác minh: {ord.verifiedRevenueStatus === 'CORROBORATED' ? formatW1Money(ord.verifiedRevenueMinor ?? 0, ord.currency) : 'UNKNOWN'}
                      </Badge>
                    </div>
                  </div>
                  {(ord.lineItems ?? []).length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-border/60 pt-2 text-muted-foreground">
                      {ord.lineItems!.map((li) => (
                        <li key={li.id} className="flex justify-between gap-2">
                          <span>{li.productCodeSnapshot} · {li.productNameSnapshot} × {li.quantity}</span>
                          <span className="font-medium text-foreground">{formatW1Money(li.lineTotalMinor, li.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )
        ) : quotesRes.loading ? (
          <p className="text-xs text-muted-foreground">Đang tải báo giá...</p>
        ) : quotes.length === 0 ? (
          <EmptyState title="Chưa có báo giá nào">
            Tạo báo giá nháp cho khách hàng để phát hành và xác nhận trước khi chốt đơn.
          </EmptyState>
        ) : (
          <div className="space-y-2">
            {quotes.map((q) => (
              <div key={q.id} className="rounded-lg border border-border p-3 text-xs" data-testid={`w1-quote-item-${q.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-foreground">{q.quoteNumber} (v{q.versionNo})</span>
                    <span className="ml-2 font-medium">{formatW1Money(q.totalMinor, q.currency)}</span>
                  </div>
                  <Badge variant="secondary">{QUOTE_STATUS_LABELS[q.status] ?? q.status}</Badge>
                </div>
                {canMutate && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {q.status === 'draft' && (
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => runQuoteAction(q.id, 'issue')} data-testid={`w1-quote-issue-${q.id}`}>
                        Phát hành
                      </Button>
                    )}
                    {q.status === 'issued' && (
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => runQuoteAction(q.id, 'accept')} data-testid={`w1-quote-accept-${q.id}`}>
                        Xác nhận chấp thuận
                      </Button>
                    )}
                    {canConvertW1Quote(q.status, q.validUntil) && (
                      <Button type="button" size="sm" disabled={busy} onClick={() => runQuoteAction(q.id, 'convert-to-order')} data-testid={`w1-quote-convert-${q.id}`}>
                        Chuyển thành đơn hàng
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
