import { useCallback, useEffect, useState } from 'react';
import { Film, Info, RefreshCw, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';
import type { ReportingProvider } from './ads-reporting-helpers';

interface CreativeItemDto {
  readonly creativeId: string;
  readonly provider: string;
  readonly accountOrResource: string;
  readonly title: string | null;
  readonly linkedAdIds?: readonly string[];
  readonly assetAvailability: 'AVAILABLE' | 'REFERENCE_ONLY' | 'UNAVAILABLE';
  readonly assetUnavailableReason: string | null;
  readonly streamUrl?: string | null;
  readonly videoP25: number | null;
  readonly videoP100: number | null;
  readonly thruplay: number | null;
  readonly spend: number | null;
  readonly clicks: number | null;
  readonly impressions: number | null;
  readonly currency: string | null;
  readonly qualifiedLeadsCount?: number;
  readonly wonLeadsCount?: number;
}

interface CreativeIntelligenceResponse {
  readonly items: readonly CreativeItemDto[];
  readonly causalAttributionClaimed: false;
  readonly disclosure: string;
}

/**
 * W06-05 Creative Intelligence Library.
 * Displays synced ad creatives, video retention metrics, explicit UNAVAILABLE reasons,
 * and strictly preserves non-causal attribution disclosure (never fabricates causal lift).
 */
export function CreativeIntelligenceTab({ provider }: { readonly provider?: ReportingProvider | '' }) {
  const { generation } = useSession();
  const [data, setData] = useState<CreativeIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
      const res = await northStart.request<CreativeIntelligenceResponse>(`/v1/ads/creatives-intelligence${qs}`, {
        redirectOnForbidden: false,
      });
      setData(res);
    } catch {
      setError('Không thể tải thư viện Creative Intelligence.');
    } finally {
      setLoading(false);
    }
  }, [provider]);

  useEffect(() => {
    void load();
  }, [generation, load]);

  return (
    <section
      className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3"
      data-testid="creative-intelligence-tab"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Film className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#17233B]">Thư viện Creative &amp; Chỉ số Video</h2>
          <Badge variant="outline" className="text-[11px]">Không suy diễn nhân quả</Badge>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} /> Làm mới
        </Button>
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-950" data-testid="creative-non-causal-disclosure">
        <Info className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
        <p>
          {(data?.disclosure
            ? data.disclosure.replace(/\s*\(ADR-008\s*\/\s*I-08\)/gi, '')
            : 'Chỉ số sáng tạo & video chỉ phản ánh quan sát theo nguồn đồng bộ, không tự khẳng định tác động nhân quả lên doanh thu hoặc chất lượng Lead.')}
        </p>
      </div>

      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

      {loading ? (
        <p className="py-4 text-xs text-muted-foreground">Đang tải danh sách Creative…</p>
      ) : (data?.items ?? []).length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          Chưa có mẫu Creative nào được đồng bộ trong phạm vi nền tảng hiện tại.
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(data?.items ?? []).map((item) => (
            <article
              key={`${item.provider}:${item.creativeId}`}
              className="rounded-lg border border-border bg-background/60 p-3 space-y-2 text-xs"
              data-testid="creative-intelligence-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#17233B]">{item.title || item.creativeId}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {item.provider === 'meta-ads' ? 'Meta Ads' : item.provider === 'tiktok-ads' ? 'TikTok Ads' : item.provider === 'google-ads' ? 'Google Ads' : item.provider}
                  </p>
                </div>
                <Badge
                  variant={item.assetAvailability === 'AVAILABLE' ? 'secondary' : 'outline'}
                  className={item.assetAvailability === 'UNAVAILABLE' ? 'border-amber-300 text-amber-800' : ''}
                >
                  {item.assetAvailability === 'AVAILABLE' ? 'Media sẵn sàng' : 'Chưa có media'}
                </Badge>
              </div>
              {item.assetAvailability === 'AVAILABLE' && item.streamUrl && (
                <img
                  src={item.streamUrl}
                  alt={item.title || item.creativeId}
                  className="h-28 w-full rounded border border-border object-cover"
                />
              )}
              {item.assetAvailability === 'UNAVAILABLE' && (
                <p className="flex items-center gap-1 text-[11px] text-amber-800">
                  <ShieldAlert className="size-3 shrink-0" />
                  {item.assetUnavailableReason || 'Tệp media chưa được tải về kho lưu trữ nội bộ.'}
                </p>
              )}
              <dl className="grid grid-cols-2 gap-1.5 border-t border-border/70 pt-2 text-[11px]">
                <div>
                  <dt className="text-muted-foreground">Chi tiêu</dt>
                  <dd className="font-semibold tabular-nums">{item.spend !== null ? `${item.spend} ${item.currency ?? ''}`.trim() : 'Chưa có dữ liệu'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Quảng cáo liên kết</dt>
                  <dd className="font-semibold tabular-nums">{item.linkedAdIds?.length ?? 0}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Xem video 25%</dt>
                  <dd className="font-semibold tabular-nums">{item.videoP25 ?? 'Chưa có dữ liệu'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Xem hết video (ThruPlay)</dt>
                  <dd className="font-semibold tabular-nums">{item.thruplay ?? 'Chưa có dữ liệu'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Hiển thị / Nhấp</dt>
                  <dd className="font-semibold tabular-nums">{item.impressions ?? 'Chưa có dữ liệu'} / {item.clicks ?? 'Chưa có dữ liệu'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Lead cùng không gian</dt>
                  <dd className="font-semibold tabular-nums">Đạt chuẩn: {item.qualifiedLeadsCount ?? 0} · Thắng: {item.wonLeadsCount ?? 0}</dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
