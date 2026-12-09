import { useEffect, useRef, useState } from 'react';
import { Package, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { northStart, useSession } from '@/providers/north-start';
import { formatDateTimeVi, formatMoneyMinor } from '@/api/w4-types';

export type PosOrderPaymentStatus =
  | 'UNVERIFIED_ORDER_OBSERVATION'
  | 'UNVERIFIED_PAYMENT_OBSERVATION'
  | 'UNVERIFIED_REFUND_OBSERVATION';

export interface PosOrderLineItem {
  readonly sku?: string | null;
  readonly productName: string;
  readonly quantity: number;
  readonly unitPriceMinor: number | null;
}

export interface PosOrderObservationItem {
  readonly id: string;
  readonly shopId: string;
  readonly externalOrderId: string;
  readonly orderStatus: string;
  readonly totalAmountMinor: number | null;
  readonly currency: string | null;
  readonly paymentStatus: PosOrderPaymentStatus;
  readonly refundAmountMinor: number | null;
  readonly customerName: string;
  readonly externalCustomerId: string | null;
  readonly lineItems: readonly PosOrderLineItem[];
  readonly verifiedRevenueMutated: false;
  readonly providerUpdatedAt: string | null;
  readonly observedAt: string;
}

interface PosOrdersResponse {
  readonly workspaceId: string;
  readonly items: readonly PosOrderObservationItem[];
  readonly revenueTruthNotice?: string;
  readonly verifiedRevenueMutated?: false;
}

const PAYMENT_STATUS_META: Readonly<
  Record<PosOrderPaymentStatus, { readonly label: string; readonly className: string }>
> = {
  UNVERIFIED_ORDER_OBSERVATION: {
    label: 'UNVERIFIED_ORDER_OBSERVATION · Đơn POS chưa xác thực',
    className: 'border-slate-300 bg-slate-50 text-slate-700',
  },
  UNVERIFIED_PAYMENT_OBSERVATION: {
    label: 'UNVERIFIED_PAYMENT_OBSERVATION · Ghi nhận thanh toán chưa đối soát',
    className: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  UNVERIFIED_REFUND_OBSERVATION: {
    label: 'UNVERIFIED_REFUND_OBSERVATION · Ghi nhận hoàn tiền chưa đối soát',
    className: 'border-rose-300 bg-rose-50 text-rose-900',
  },
};

function formatPosAmount(amountMinor: number | null, currency: string | null): string {
  if (amountMinor === null || !currency) return 'UNKNOWN';
  return formatMoneyMinor(amountMinor, currency);
}

function summarizeLineItems(items: readonly PosOrderLineItem[]): string {
  if (!items.length) return '0 sản phẩm';
  const head = items.slice(0, 2).map(item => `${item.productName} ×${item.quantity}`).join(', ');
  return items.length > 2 ? `${items.length} dòng (${head}, +${items.length - 2})` : `${items.length} dòng (${head})`;
}

/**
 * Pancake POS Order-Context Readback Panel (§9 / ADR-008).
 *
 * Surfaces typed POS orders/payments/refunds from `GET /v1/crm/pos-orders` strictly
 * as unverified operational context — NEVER Verified Revenue, NEVER Leads or SLA.
 */
export function PosOrdersContextPanel({ revision = 0 }: { readonly revision?: number }) {
  const { session, generation } = useSession();
  const role = session.context?.role ?? 'viewer';
  const canViewPosOrders = Boolean(session.authenticated) && (role === 'admin' || role === 'manager' || role === 'sales');

  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<readonly PosOrderObservationItem[]>([]);
  const epochRef = useRef(0);

  useEffect(() => {
    if (!canViewPosOrders) {
      setItems([]);
      setError('');
      setUnavailable(false);
      setLoading(false);
      return;
    }
    const token = ++epochRef.current;
    const ticket = northStart.generation;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setUnavailable(false);

    northStart
      .request<PosOrdersResponse>('/v1/crm/pos-orders', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then(result => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        setItems(Array.isArray(result?.items) ? result.items : []);
      })
      .catch((cause: any) => {
        if (token !== epochRef.current || ticket !== northStart.generation) return;
        if (cause?.name === 'AbortError') return;
        if (cause?.status === 404) {
          setUnavailable(true);
          setItems([]);
          return;
        }
        setError(
          cause?.status === 403
            ? 'Bạn không có quyền xem ngữ cảnh đơn hàng Pancake POS.'
            : cause?.message || 'Không thể tải danh sách quan sát đơn hàng Pancake POS.',
        );
      })
      .finally(() => {
        if (token === epochRef.current && ticket === northStart.generation) setLoading(false);
      });

    return () => {
      epochRef.current += 1;
      controller.abort();
    };
  }, [canViewPosOrders, revision, generation]);

  if (!canViewPosOrders || unavailable) return null;

  return (
    <section className="space-y-3" aria-label="Quan sát đơn hàng Pancake POS" data-testid="pos-orders-context-panel">
      <Card>
        <CardHeader className="space-y-2.5 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Package className="size-4 text-primary" aria-hidden="true" />
              Quan sát đơn hàng Pancake POS (Ngữ cảnh vận hành)
            </CardTitle>
            <Badge variant="outline" className="tabular-nums">
              {loading ? 'Đang tải…' : `${items.length} quan sát đơn POS`}
            </Badge>
          </div>
          <div
            className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950"
            data-testid="pos-orders-adr008-banner"
          >
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <p className="leading-5">
              <strong>ADR-008:</strong> Quan sát đơn hàng Pancake POS — Ngữ cảnh đơn hàng/thanh toán/hoàn tiền từ POS,
              KHÔNG tự động cộng vào Doanh thu đã xác thực (Verified Revenue) và KHÔNG tự tạo Lead hay SLA hội thoại.
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <ErrorNotice message={error} />
          {loading ? (
            <p className="text-muted-foreground">Đang tải quan sát đơn hàng Pancake POS…</p>
          ) : items.length === 0 ? (
            <p className="text-muted-foreground">Chưa có quan sát đơn hàng Pancake POS nào trong không gian làm việc.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" aria-label="Bảng quan sát đơn hàng Pancake POS">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">Mã đơn / Cửa hàng</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Khách hàng</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Trạng thái đơn</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Phân loại quan sát (ADR-008)</th>
                    <th scope="col" className="py-2 pr-3 font-medium text-right">Giá trị / Hoàn tiền</th>
                    <th scope="col" className="py-2 pr-3 font-medium">Sản phẩm</th>
                    <th scope="col" className="py-2 font-medium text-right">Cập nhật POS</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map(order => {
                    const statusMeta = PAYMENT_STATUS_META[order.paymentStatus] ?? PAYMENT_STATUS_META.UNVERIFIED_ORDER_OBSERVATION;
                    const hasRefund = order.refundAmountMinor !== null && order.refundAmountMinor > 0;
                    return (
                      <tr key={order.id} data-testid={`pos-order-row-${order.externalOrderId}`}>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono font-semibold">{order.externalOrderId}</div>
                          <div className="text-[11px] text-muted-foreground">Shop: {order.shopId}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-medium">{order.customerName}</td>
                        <td className="py-2.5 pr-3">
                          <Badge variant="secondary">{order.orderStatus}</Badge>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant="outline" className={statusMeta.className}>
                            {statusMeta.label}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          <div className="font-semibold">{formatPosAmount(order.totalAmountMinor, order.currency)}</div>
                          {hasRefund && (
                            <div className="text-[11px] font-medium text-rose-700">
                              Hoàn: {formatPosAmount(order.refundAmountMinor, order.currency)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">{summarizeLineItems(order.lineItems)}</td>
                        <td className="py-2.5 text-right whitespace-nowrap text-muted-foreground">
                          {order.providerUpdatedAt ? formatDateTimeVi(order.providerUpdatedAt) : 'UNKNOWN'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
