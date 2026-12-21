import { useState } from 'react';
import { Bot, CheckCircle2, Play, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isCommercialStable, northStart, useSession } from '@/providers/north-start';

interface MarketingBucketDto {
  readonly provider: string;
  readonly currency: string;
  readonly campaignsCount: number;
  readonly totalSpend: number | null;
  readonly totalClicks: number | null;
  readonly totalImpressions: number | null;
  readonly weightedCtrPct: number | null;
  readonly incompleteRowsCount: number;
}

interface Ag05RunResponse {
  readonly run?: { readonly id: string; readonly status: string };
  readonly summary?: string;
  readonly generationMode?: string;
  readonly bucketsByProviderCurrency?: readonly MarketingBucketDto[];
  readonly proposals?: readonly { readonly id: string; readonly title: string; readonly status: string }[];
  readonly steps?: readonly { readonly stepIndex: number; readonly stepType: string; readonly summary?: string }[];
}

/**
 * W08-03 Marketing Intelligence Agent (`AG-05_MARKETING_INTELLIGENCE`) Operator Card.
 * Executes real durable AG-05 run, displays currency-separated buckets (never merges multi-currency),
 * preserves UNKNOWN completeness/nulls, step traces, and I-03 draft-only proposals.
 */
export function MarketingIntelligenceAgentCard({ provider }: { readonly provider?: string }) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Ag05RunResponse | null>(null);

  if (isCommercialStable(session)) return null;

  async function runMarketingAgent() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const resp = await northStart.request<Ag05RunResponse>('/v1/ai-center/runs/marketing-intelligence', {
        method: 'POST',
        body: JSON.stringify(provider ? { limit: 500, provider } : { limit: 500 }),
        redirectOnForbidden: false,
      });
      setResult(resp);
    } catch (cause: unknown) {
      const msg = cause && typeof cause === 'object' && 'message' in cause ? String((cause as { message: unknown }).message) : '';
      setError(msg || 'Không thể chạy Agent Phân tích Marketing (AG-05).');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 shadow-xs space-y-3"
      data-testid="marketing-intelligence-agent-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-[#0D9488]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#17233B]">AI Marketing Intelligence (AG-05)</h2>
          <Badge variant="outline" className="text-[11px]">Chỉ đề xuất · Tách tiền tệ gốc</Badge>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => void runMarketingAgent()}
          disabled={busy}
          data-testid="run-ag05-marketing-btn"
          className="h-8 gap-1.5 text-xs"
        >
          <Play className="size-3.5" /> {busy ? 'Đang phân tích…' : 'Chạy phân tích AG-05'}
        </Button>
      </div>

      {error && (
        <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">
          <ShieldAlert className="size-3.5 shrink-0" /> {error}
        </p>
      )}

      {!result ? (
        <p className="text-xs text-muted-foreground">
          Nhấn <strong>Chạy phân tích AG-05</strong> để rà soát hiệu suất quảng cáo bền vững theo từng đơn vị tiền tệ gốc, giữ nguyên trạng thái dữ liệu chưa đối soát và sinh đề xuất hành động chờ duyệt.
        </p>
      ) : (
        <div className="space-y-2.5 text-xs" data-testid="ag05-run-result">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2 className="size-3 text-emerald-600" /> {result.run?.status === 'completed' ? 'Hoàn tất' : (result.run?.status ?? 'Hoàn tất')}
            </Badge>
            <Badge variant="outline">
              {result.generationMode === 'DETERMINISTIC_RULES'
                ? 'Quy tắc tất định (Không phải LLM)'
                : (result.generationMode || 'Quy tắc tất định')}
            </Badge>
            {result.run?.id && <span className="font-mono text-[10px] text-muted-foreground">Phiên {result.run.id.slice(0, 8)}</span>}
          </div>
          {result.summary && <p className="rounded-lg border border-border bg-card p-2.5 text-foreground">{result.summary}</p>}
          {Array.isArray(result.bucketsByProviderCurrency) && result.bucketsByProviderCurrency.length > 0 && (() => {
            const scopedBuckets = provider
              ? result.bucketsByProviderCurrency.filter((b) => b.provider.toLowerCase().includes(provider.toLowerCase()))
              : result.bucketsByProviderCurrency;
            const visibleBuckets = scopedBuckets.length > 0 ? scopedBuckets : result.bucketsByProviderCurrency;
            return (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="ag05-currency-buckets">
              {visibleBuckets.map((b, idx) => (
                <div key={`${b.provider}-${b.currency}-${idx}`} className="rounded-lg border border-border bg-card p-2.5">
                  <p className="font-semibold text-[#17233B]">{b.provider} · {b.currency} ({b.campaignsCount} chiến dịch)</p>
                  <p className="mt-1 text-muted-foreground tabular-nums">
                    Chi tiêu: {b.totalSpend !== null ? `${b.totalSpend.toLocaleString('vi-VN')} ${b.currency}` : 'Chưa xác định'} · Click: {b.totalClicks !== null ? b.totalClicks.toLocaleString('vi-VN') : 'Chưa xác định'} · Hiển thị: {b.totalImpressions !== null ? b.totalImpressions.toLocaleString('vi-VN') : 'Chưa xác định'} · CTR: {b.weightedCtrPct !== null ? `${b.weightedCtrPct}%` : 'Chưa xác định'}
                  </p>
                  {b.incompleteRowsCount > 0 && (
                    <p className="mt-0.5 text-[11px] text-amber-800">{b.incompleteRowsCount} bản ghi thiếu dữ liệu cần đối soát</p>
                  )}
                </div>
              ))}
            </div>
            );
          })()}
          {Array.isArray(result.proposals) && result.proposals.length > 0 && (() => {
            const grouped = new Map<string, { id: string; title: string; count: number; isDataQuality: boolean }>();
            for (const p of result.proposals) {
              const isDataQuality = /reconcil|incomplete|thiếu|đối soát|unknown/i.test(p.title);
              const existing = grouped.get(p.title);
              if (existing) existing.count += 1;
              else grouped.set(p.title, { id: p.id, title: p.title, count: 1, isDataQuality });
            }
            const uniqueProposals = [...grouped.values()];
            return (
              <div className="rounded-lg border border-border bg-card p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#17233B]">
                    Đề xuất chờ duyệt ({result.proposals.length})
                  </span>
                  <Link to="/ai-center?tab=proposals" className="font-medium text-[#0D9488] hover:underline">Mở Hộp thư duyệt →</Link>
                </div>
                <ul className="space-y-1 text-muted-foreground">
                  {uniqueProposals.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="text-[10px]">
                        {p.isDataQuality ? 'Chất lượng dữ liệu' : 'Hiệu suất'}
                      </Badge>
                      <span className="text-foreground">{p.title}</span>
                      {p.count > 1 && <span className="text-[10px] font-medium text-muted-foreground">(×{p.count})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
        </div>
      )}
    </section>
  );
}
