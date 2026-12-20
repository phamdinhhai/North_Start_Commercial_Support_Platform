import { useEffect, useState } from 'react';
import { ArrowUpRight, Sparkles, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import type { CustomerIntelligenceResponse } from '@/api/ai-automation-types';
import { formatW1Money } from '../revenue/w1-commerce-contract';

/**
 * AG-04 / AG-05 Customer Intelligence Agent (H1 vertical slice).
 * Grounds strictly on Customer 360 + W1 Orders/Quotes; never fabricates prices or revenue.
 */
export function CustomerIntelligenceSection({ customerId }: { readonly customerId: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<CustomerIntelligenceResponse | null>(null);

  useEffect(() => {
    setResult(null);
    setError('');
    setLoading(false);
  }, [customerId]);

  async function analyzeCustomer() {
    if (loading || !customerId) return;
    const ticket = northStart.generation;
    setLoading(true);
    setError('');
    try {
      const resp = await northStart.request<CustomerIntelligenceResponse>('/v1/copilot/customer-intelligence', {
        method: 'POST',
        body: JSON.stringify({ customerId }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setResult(resp);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? 'Bạn không có quyền chạy Customer Intelligence cho khách hàng này.' : cause?.message || 'Không thể phân tích hồ sơ khách hàng.');
    } finally {
      if (ticket === northStart.generation) setLoading(false);
    }
  }

  return (
    <div className="rounded-lg border border-teal-200/80 bg-teal-50/20 p-3 text-xs space-y-2" data-testid="customer-intelligence-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 font-semibold text-foreground">
            <Sparkles className="size-3.5 text-teal-700" aria-hidden="true" /> Customer Intelligence (AI)
          </span>
          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">
            <ShieldAlert className="mr-1 size-3" aria-hidden="true" />
            {result?.generationMode === 'MODEL_ASSISTED'
              ? 'Mô hình hỗ trợ · Chỉ đề xuất'
              : 'Quy tắc tất định · Model ngoài tắt'}
          </Badge>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void analyzeCustomer()} data-testid="customer-intelligence-run-btn">
          {loading ? 'Đang phân tích…' : 'Phân tích Khách hàng 360 (AI)'}
        </Button>
      </div>
      <ErrorNotice message={error} />
      {result && (
        <div className="space-y-2 border-t pt-2" data-testid="customer-intelligence-result">
          <p className="text-foreground leading-5">{result.summary}</p>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="secondary">Đơn hàng: {result.ordersCount}</Badge>
            <Badge variant="secondary">Báo giá: {result.quotesCount}</Badge>
            {typeof result.openQuotesCount === 'number' && result.openQuotesCount > 0 && (
              <Badge variant="outline">Báo giá mở: {result.openQuotesCount}</Badge>
            )}
            {typeof result.acceptedQuotesCount === 'number' && result.acceptedQuotesCount > 0 && (
              <Badge variant="outline">Đã chấp thuận: {result.acceptedQuotesCount}</Badge>
            )}
            <Badge variant="secondary">Lead liên kết: {result.linkedLeadsCount}</Badge>
            {result.repeatCustomer && <Badge variant="outline">Khách hàng quay lại</Badge>}
          </div>
          {result.revenueByCurrency.length > 0 && (
            <ul className="space-y-1">
              {result.revenueByCurrency.map((row) => (
                <li key={row.currency} className="flex flex-wrap justify-between gap-2 rounded border bg-background px-2 py-1">
                  <span>Tổng đơn ({row.currency}): <strong>{formatW1Money(row.grossOrdersMinor, row.currency)}</strong></span>
                  <span className="text-muted-foreground">
                    Doanh thu xác minh: {row.corroboratedOrdersCount > 0 ? formatW1Money(row.verifiedRevenueMinor, row.currency) : 'Chưa đối soát (UNKNOWN)'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {Array.isArray(result.recommendations) && result.recommendations.length > 0 && (
            <div className="space-y-1.5 pt-1" data-testid="customer-intelligence-recommendations">
              <p className="font-semibold text-foreground">Đề xuất hành động ưu tiên ({result.recommendations.length})</p>
              <ul className="space-y-1">
                {result.recommendations.map((rec) => (
                  <li key={rec.code} className="flex flex-wrap items-start justify-between gap-2 rounded border bg-background px-2.5 py-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-foreground">{rec.title}</p>
                      <p className="text-[11px] text-muted-foreground">{rec.rationale}</p>
                    </div>
                    {rec.href && (
                      <Link to={rec.href} className="inline-flex shrink-0 items-center gap-0.5 font-medium text-teal-800 hover:underline">
                        Mở <ArrowUpRight className="size-3" aria-hidden="true" />
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">{result.revenueVerificationDisclosure}</p>
        </div>
      )}
    </div>
  );
}
