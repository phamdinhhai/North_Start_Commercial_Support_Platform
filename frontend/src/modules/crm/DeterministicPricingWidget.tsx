import { useState } from 'react';
import { Calculator, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import type { PricingEvaluationResponse } from '@/api/governance-commercial-types';

interface Props {
  readonly productId: string;
  readonly quantity: number;
  readonly currency?: string;
}

export function DeterministicPricingWidget({ productId, quantity, currency = 'VND' }: Props) {
  const [segment, setSegment] = useState<'new_buyer' | 'former_buyer' | 'vip' | 'b2b'>('new_buyer');
  const [discountPct, setDiscountPct] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PricingEvaluationResponse | null>(null);

  async function evaluate() {
    if (!productId) {
      setError('Vui lòng chọn sản phẩm ở dòng đầu tiên trước khi kiểm tra chính sách giá.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await northStart.request<PricingEvaluationResponse>('/v1/commercial/pricing/evaluate', {
        method: 'POST',
        redirectOnForbidden: false,
        body: JSON.stringify({
          productId,
          quantity: Math.max(1, quantity || 1),
          customerSegment: segment,
          requestedManualDiscountPct: Math.max(0, Number(discountPct) || 0),
        }),
      });
      setResult(res);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Không thể kiểm tra chính sách giá.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-border/80 bg-muted/20 p-3 text-xs" data-testid="deterministic-pricing-widget">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-[#17233B]">
          <Calculator className="size-3.5 text-[#2457D6]" aria-hidden="true" />
          Kiểm tra chính sách giá &amp; hạn mức chiết khấu (BG-17)
        </span>
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={busy || !productId} onClick={() => void evaluate()} data-testid="pricing-evaluate-btn">
          {busy ? 'Đang tính…' : 'Kiểm tra giá chuẩn'}
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label htmlFor="price-seg" className="text-[11px]">Phân khúc khách hàng</Label>
          <select id="price-seg" value={segment} onChange={e => setSegment(e.target.value as typeof segment)} className="h-8 rounded-md border bg-background px-2 text-xs">
            <option value="new_buyer">Khách mới</option>
            <option value="former_buyer">Khách cũ / Tái mua</option>
            <option value="vip">Khách VIP</option>
            <option value="b2b">Doanh nghiệp B2B</option>
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="price-disc" className="text-[11px]">Chiết khấu đề xuất (%)</Label>
          <Input id="price-disc" type="number" min={0} max={100} value={discountPct} onChange={e => setDiscountPct(e.target.value)} className="h-8 text-xs" data-testid="pricing-discount-input" />
        </div>
      </div>

      <ErrorNotice message={error} />

      {result && (
        <div className="space-y-1.5 rounded-md border bg-background p-2.5" data-testid="pricing-evaluation-result">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Giá sau chính sách ({result.totalDiscountPct}% giảm):{' '}
              <strong className="tabular-nums text-[#17233B]">
                {new Intl.NumberFormat('vi-VN').format(result.finalTotalMinor)} {result.currency || currency}
              </strong>
            </span>
            {result.appliedPromotions.length > 0 && (
              <Badge variant="secondary">Ưu đãi: {result.appliedPromotions.join(', ')}</Badge>
            )}
          </div>
          {result.requiresManagerApproval && (
            <p className="flex items-center gap-1.5 text-amber-800" data-testid="pricing-requires-approval">
              <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
              Vượt hạn mức chiết khấu Sales — cần Quản lý phê duyệt tại Trung tâm Điều hành → Phê duyệt nghiệp vụ.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
