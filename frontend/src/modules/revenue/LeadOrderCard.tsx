import type { FormEvent } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  formatDateTimeVi,
  formatMoneyMinor,
  type RevenueOrderRecord,
  type RevenuePaymentEntryKind,
  type RevenuePaymentMethod,
  type RevenuePaymentRecord,
} from '@/api/w4-types';

export interface OrderCardProps {
  readonly order: RevenueOrderRecord;
  readonly canCreate: boolean;
  readonly canCorroborate: boolean;
  readonly busy: string | null;
  readonly paymentFormOpen: boolean;
  readonly entryKind: RevenuePaymentEntryKind;
  readonly paymentAmount: string;
  readonly paymentMethod: RevenuePaymentMethod;
  readonly evidenceRef: string;
  readonly corroboratingPaymentId: string | null;
  readonly corroborateEvidenceRef: string;
  readonly corroborateNote: string;
  readonly onTogglePaymentForm: () => void;
  readonly onEntryKindChange: (value: RevenuePaymentEntryKind) => void;
  readonly onPaymentAmountChange: (value: string) => void;
  readonly onPaymentMethodChange: (value: RevenuePaymentMethod) => void;
  readonly onEvidenceRefChange: (value: string) => void;
  readonly onSubmitPayment: (event: FormEvent<HTMLFormElement>) => void;
  readonly onOpenCorroborate: (payment: RevenuePaymentRecord) => void;
  readonly onCorroborateEvidenceRefChange: (value: string) => void;
  readonly onCorroborateNoteChange: (value: string) => void;
  readonly onCloseCorroborate: () => void;
  readonly onSubmitCorroborate: (event: FormEvent<HTMLFormElement>, paymentId: string) => void;
}

export function LeadOrderCard({
  order,
  canCreate,
  canCorroborate,
  busy,
  paymentFormOpen,
  entryKind,
  paymentAmount,
  paymentMethod,
  evidenceRef,
  corroboratingPaymentId,
  corroborateEvidenceRef,
  corroborateNote,
  onTogglePaymentForm,
  onEntryKindChange,
  onPaymentAmountChange,
  onPaymentMethodChange,
  onEvidenceRefChange,
  onSubmitPayment,
  onOpenCorroborate,
  onCorroborateEvidenceRefChange,
  onCorroborateNoteChange,
  onCloseCorroborate,
  onSubmitCorroborate,
}: OrderCardProps) {
  const payments = order.payments ?? [];
  const currency = order.currency || 'VND';

  return (
    <div className="rounded-lg border p-3.5 space-y-3" data-testid={`order-card-${order.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">
            Đơn #{order.externalOrderRef || order.id.slice(0, 8)} · {formatMoneyMinor(order.grossAmountMinor, currency)}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            Nguồn: {order.sourceSystem} · Tạo lúc: {formatDateTimeVi(order.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{currency}</Badge>
          {order.verifiedRevenueStatus === 'CORROBORATED' ? (
            <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-900">
              Doanh thu xác minh: {formatMoneyMinor(order.verifiedRevenueMinor, currency)}
            </Badge>
          ) : (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-950">
              Revenue: UNKNOWN
            </Badge>
          )}
          {canCreate && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={paymentFormOpen}
              onClick={onTogglePaymentForm}
              data-testid={`toggle-payment-form-${order.id}`}
            >
              + Ghi nhận thanh toán / hoàn tiền
            </Button>
          )}
        </div>
      </div>

      {paymentFormOpen && canCreate && (
        <form
          className="space-y-2.5 rounded-md border bg-muted/20 p-3"
          onSubmit={onSubmitPayment}
          data-testid="append-payment-form"
        >
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="grid gap-1">
              <Label htmlFor={`pay-kind-${order.id}`} className="text-xs">Loại bút toán</Label>
              <select
                id={`pay-kind-${order.id}`}
                value={entryKind}
                onChange={e => onEntryKindChange(e.target.value as RevenuePaymentEntryKind)}
                className="h-9 rounded-md border bg-background px-2 text-xs"
              >
                <option value="payment">Thanh toán / Đặt cọc (payment)</option>
                <option value="refund">Hoàn tiền (refund)</option>
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`pay-amount-${order.id}`} className="text-xs">Số tiền ({currency}) *</Label>
              <Input
                id={`pay-amount-${order.id}`}
                type="number"
                min={1}
                required
                value={paymentAmount}
                onChange={e => onPaymentAmountChange(e.target.value)}
                placeholder="VD: 3000000"
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`pay-method-${order.id}`} className="text-xs">Phương thức</Label>
              <select
                id={`pay-method-${order.id}`}
                value={paymentMethod}
                onChange={e => onPaymentMethodChange(e.target.value as RevenuePaymentMethod)}
                className="h-9 rounded-md border bg-background px-2 text-xs"
              >
                <option value="bank_transfer">Chuyển khoản ngân hàng (bank_transfer)</option>
                <option value="cash">Tiền mặt (cash)</option>
                <option value="card">Thẻ / POS (card)</option>
                <option value="cod">Thu hộ (cod)</option>
                <option value="other">Khác (other)</option>
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`pay-evidence-${order.id}`} className="text-xs">Mã chứng từ / UNC *</Label>
              <Input
                id={`pay-evidence-${order.id}`}
                required
                value={evidenceRef}
                onChange={e => onEvidenceRefChange(e.target.value)}
                placeholder="VD: FT261208-0099"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={onTogglePaymentForm}>Hủy</Button>
            <Button type="submit" size="sm" disabled={busy === `pay-${order.id}`}>
              {busy === `pay-${order.id}` ? 'Đang ghi…' : 'Ghi nhận bút toán'}
            </Button>
          </div>
        </form>
      )}

      {payments.length > 0 ? (
        <ul className="space-y-2 border-t pt-2.5">
          {payments.map(payment => {
            const verified = payment.verificationStatus === 'corroborated';
            const disputed = payment.verificationStatus === 'disputed';
            const isCorroborateOpen = corroboratingPaymentId === payment.id;
            return (
              <li key={payment.id} className="space-y-2 rounded-md border bg-background p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {payment.entryKind.toUpperCase()} · {formatMoneyMinor(payment.amountMinor, payment.currency || currency)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Phương thức: {payment.paymentMethod ?? 'Chưa xác định'} · Chứng từ: {payment.evidenceRef ?? 'Chưa xác định'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {verified ? (
                      <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-900" data-testid="payment-status-corroborated">
                        <CheckCircle2 className="mr-1 size-3" /> Corroborated (Đã xác minh)
                      </Badge>
                    ) : disputed ? (
                      <Badge variant="outline" className="border-rose-300 bg-rose-50 text-rose-900" data-testid="payment-status-disputed">
                        Disputed (Đang tranh chấp)
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-950" data-testid="payment-status-claimed">
                        Claimed (Chưa xác minh -&gt; Revenue: UNKNOWN)
                      </Badge>
                    )}
                    {!verified && !disputed && canCorroborate && (
                      <Button
                        type="button"
                        size="sm"
                        variant={isCorroborateOpen ? 'secondary' : 'default'}
                        aria-expanded={isCorroborateOpen}
                        disabled={busy === `corroborate-${payment.id}`}
                        onClick={() => onOpenCorroborate(payment)}
                        data-testid={`corroborate-payment-${payment.id}`}
                      >
                        <ShieldCheck className="mr-1.5 size-3.5" />
                        {busy === `corroborate-${payment.id}` ? 'Đang đối soát…' : 'Xác minh đối soát chứng từ'}
                      </Button>
                    )}
                  </div>
                </div>

                {!verified && canCorroborate && isCorroborateOpen && (
                  <form
                    className="space-y-2 rounded-md border border-teal-200 bg-teal-50/40 p-2.5"
                    onSubmit={event => onSubmitCorroborate(event, payment.id)}
                    data-testid={`corroborate-payment-form-${payment.id}`}
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="grid gap-1">
                        <Label htmlFor={`corroborate-ref-${payment.id}`} className="text-xs">
                          Mã chứng từ đối soát (evidenceRef) *
                        </Label>
                        <Input
                          id={`corroborate-ref-${payment.id}`}
                          required
                          value={corroborateEvidenceRef}
                          onChange={e => onCorroborateEvidenceRefChange(e.target.value)}
                          placeholder="VD: BANK-STMT-20261208-0099"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label htmlFor={`corroborate-note-${payment.id}`} className="text-xs">
                          Ghi chú đối soát (tùy chọn)
                        </Label>
                        <Input
                          id={`corroborate-note-${payment.id}`}
                          value={corroborateNote}
                          onChange={e => onCorroborateNoteChange(e.target.value)}
                          placeholder="VD: Đã khớp sao kê ngân hàng"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={onCloseCorroborate}>
                        Hủy
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={busy === `corroborate-${payment.id}`}
                        data-testid={`submit-corroborate-payment-${payment.id}`}
                      >
                        {busy === `corroborate-${payment.id}` ? 'Đang xác minh…' : 'Xác nhận đối soát'}
                      </Button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="border-t pt-2 text-muted-foreground">Chưa có bút toán cọc/thanh toán cho đơn này.</p>
      )}
    </div>
  );
}
