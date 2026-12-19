import { useState } from 'react';
import { Bot, CheckCircle2, Play, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isCommercialStable, northStart, useSession } from '@/providers/north-start';

interface MarketingBucketDto {
  readonly currency: string;
  readonly spend: number;
  readonly clicks: number | null;
  readonly impressions: number | null;
  readonly completeness: string;
}

interface Ag05RunResponse {
  readonly run?: { readonly id: string; readonly status: string };
  readonly summary?: string;
  readonly generationMode?: string;
  readonly buckets?: readonly MarketingBucketDto[];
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
        body: JSON.stringify(provider ? { limit: 50 } : {}),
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
          <Badge variant="outline" className="text-[11px]">I-03 Draft-only · Tách tiền tệ</Badge>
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
          Nhấn <strong>Chạy phân tích AG-05</strong> để rà soát hiệu suất quảng cáo bền vững theo từng đơn vị tiền tệ gốc, giữ nguyên trạng thái UNKNOWN và sinh đề xuất hành động chờ duyệt.
        </p>
      ) : (
        <div className="space-y-2.5 text-xs" data-testid="ag05-run-result">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2 className="size-3 text-emerald-600" /> {result.run?.status ?? 'completed'}
            </Badge>
            {result.generationMode && <Badge variant="outline">{result.generationMode}</Badge>}
            {result.run?.id && <span className="font-mono text-[10px] text-muted-foreground">Run {result.run.id.slice(0, 8)}</span>}
          </div>
          {result.summary && <p className="rounded-lg border border-border bg-card p-2.5 text-foreground">{result.summary}</p>}
          {Array.isArray(result.buckets) && result.buckets.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {result.buckets.map((b, idx) => (
                <div key={`${b.currency}-${idx}`} className="rounded-lg border border-border bg-card p-2.5">
                  <p className="font-semibold text-[#17233B]">{b.currency} · {b.completeness}</p>
                  <p className="mt-1 text-muted-foreground">
                    Chi tiêu: {b.spend} · Click: {b.clicks ?? 'UNKNOWN'} · Hiển thị: {b.impressions ?? 'UNKNOWN'}
                  </p>
                </div>
              ))}
            </div>
          )}
          {Array.isArray(result.proposals) && result.proposals.length > 0 && (
            <div className="rounded-lg border border-border bg-card p-2.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#17233B]">Đề xuất chờ duyệt ({result.proposals.length})</span>
                <Link to="/ai-center" className="font-medium text-[#0D9488] hover:underline">Mở Hộp thư duyệt →</Link>
              </div>
              <ul className="list-disc pl-4 text-muted-foreground">
                {result.proposals.map((p) => <li key={p.id}>{p.title}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
