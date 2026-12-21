import { useCallback, useEffect, useMemo, useState } from 'react';
import { Film, ImageOff, Info, RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router';
import { PlatformLogo } from '@/components/PlatformLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { northStart, useSession } from '@/providers/north-start';
import {
  formatCurrencyAmount,
  formatIntegerMetric,
  reportingProviders,
  type ReportingProvider,
} from './ads-reporting-helpers';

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
  readonly referralsCount?: number;
  readonly qualifiedLeadsCount?: number;
  readonly wonLeadsCount?: number;
}

interface CreativeIntelligenceResponse {
  readonly items: readonly CreativeItemDto[];
  readonly causalAttributionClaimed: false;
  readonly disclosure: string;
}

type CreativeSortBy = 'spend' | 'impressions' | 'clicks' | 'ctr';

function CreativeMediaPreview({ item }: { readonly item: CreativeItemDto }) {
  const [imgFailed, setImgFailed] = useState(false);
  const canRenderImg = Boolean(item.streamUrl) && !imgFailed;

  if (canRenderImg && item.streamUrl) {
    return (
      <div className="relative aspect-[16/9] w-full overflow-hidden rounded-lg border border-slate-200/80 bg-slate-100">
        <img
          src={item.streamUrl}
          alt={item.title || item.creativeId}
          className="h-full w-full object-cover"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-200 bg-gradient-to-br from-slate-50 to-slate-100/80 px-3 text-center">
      <div className="flex items-center gap-1.5 text-slate-400">
        <ImageOff className="size-4" aria-hidden="true" />
        <span className="text-[11px] font-medium">
          {item.assetAvailability === 'REFERENCE_ONLY' ? 'Chế độ chỉ tham chiếu' : 'Chưa tải ảnh thu nhỏ'}
        </span>
      </div>
      <p className="line-clamp-2 max-w-[240px] text-[10px] text-slate-400">
        {item.assetUnavailableReason || 'Dữ liệu chỉ số đồng bộ trực tiếp từ nền tảng quảng cáo (metadata-only).'}
      </p>
    </div>
  );
}

/**
 * W06-05 Creative Intelligence Library (MarCom-OS SaaS Card Grid).
 * Displays synced ad creatives & ad-level reporting items, video retention metrics,
 * same-origin media previews when available, and strict non-causal attribution disclosure.
 */
export function CreativeIntelligenceTab({
  provider,
  accountFilter = '',
}: {
  readonly provider?: ReportingProvider | '';
  readonly accountFilter?: string;
}) {
  const { generation } = useSession();
  const [data, setData] = useState<CreativeIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [keyword, setKeyword] = useState('');
  const [sortBy, setSortBy] = useState<CreativeSortBy>('spend');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (provider) qs.set('provider', provider);
      if (accountFilter) qs.set('accountOrResource', accountFilter);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await northStart.request<CreativeIntelligenceResponse>(`/v1/ads/creatives-intelligence${suffix}`, {
        redirectOnForbidden: false,
      });
      setData(res);
    } catch {
      setError('Không thể tải thư viện Creative Intelligence.');
    } finally {
      setLoading(false);
    }
  }, [provider, accountFilter]);

  useEffect(() => {
    void load();
  }, [generation, load]);

  const filteredItems = useMemo(() => {
    const raw = data?.items ?? [];
    const needle = keyword.trim().toLocaleLowerCase('vi');
    const matched = needle
      ? raw.filter((item) =>
          [item.title ?? '', item.creativeId, item.accountOrResource, ...(item.linkedAdIds ?? [])]
            .join(' ')
            .toLocaleLowerCase('vi')
            .includes(needle))
      : [...raw];

    const ctrOf = (it: CreativeItemDto) =>
      it.impressions && it.impressions > 0 && it.clicks !== null ? (it.clicks / it.impressions) * 100 : -1;

    return matched.sort((a, b) => {
      if (sortBy === 'impressions') return (b.impressions ?? -1) - (a.impressions ?? -1);
      if (sortBy === 'clicks') return (b.clicks ?? -1) - (a.clicks ?? -1);
      if (sortBy === 'ctr') return ctrOf(b) - ctrOf(a);
      return (b.spend ?? -1) - (a.spend ?? -1);
    });
  }, [data, keyword, sortBy]);

  return (
    <section
      className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-2xs"
      data-testid="creative-intelligence-tab"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Film className="size-4 text-[#2457D6]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#17233B]">Nội dung quảng cáo &amp; Chỉ số Video</h2>
          <Badge variant="secondary" className="text-[11px] tabular-nums">{filteredItems.length} mẫu</Badge>
          <Badge variant="outline" className="text-[11px]">Không suy diễn nhân quả</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Tìm tiêu đề, mã quảng cáo…"
              aria-label="Tìm kiếm nội dung quảng cáo"
              className="h-8 w-52 rounded-md border border-input bg-background pr-2.5 pl-8 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            />
          </div>
          <select
            aria-label="Sắp xếp nội dung quảng cáo"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as CreativeSortBy)}
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
          >
            <option value="spend">Chi tiêu cao nhất</option>
            <option value="impressions">Hiển thị cao nhất</option>
            <option value="clicks">Lượt nhấp cao nhất</option>
            <option value="ctr">CTR cao nhất</option>
          </select>
          <Button type="button" size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </Button>
        </div>
      </div>

      <p className="flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-1.5 text-[11px] text-slate-600" data-testid="creative-non-causal-disclosure">
        <Info className="size-3.5 shrink-0 text-[#2457D6]" aria-hidden="true" />
        <span>
          {data?.disclosure
            ? data.disclosure.replace(/\s*\(ADR-008\s*\/\s*I-08\)/gi, '')
            : 'Chỉ số sáng tạo & video chỉ phản ánh quan sát theo nguồn đồng bộ, không tự khẳng định tác động nhân quả lên doanh thu hoặc chất lượng Lead.'}
        </span>
      </p>

      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

      {loading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-56 animate-pulse rounded-xl border border-border bg-slate-50/70" />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
          <Film className="size-7 text-slate-300" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-700">
            {(data?.items ?? []).length === 0
              ? 'Chưa có mẫu nội dung quảng cáo nào được đồng bộ.'
              : 'Không tìm thấy mẫu nội dung khớp từ khóa hiện tại.'}
          </p>
          <p className="max-w-md text-xs text-muted-foreground">
            Kết nối tài khoản Meta Ads hoặc TikTok Ads ở cấp Quảng cáo (Ad) để hệ thống tự động tổng hợp hiệu suất Creative và chỉ số xem video.
          </p>
          {(data?.items ?? []).length === 0 && (
            <Link
              to="/integrations"
              className="mt-1 inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-accent"
            >
              Mở Trung tâm tích hợp
            </Link>
          )}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => {
            const ctrPct = item.impressions && item.impressions > 0 && item.clicks !== null
              ? `${((item.clicks / item.impressions) * 100).toFixed(2)}%`
              : '—';
            const spendLabel = item.spend !== null
              ? (item.currency ? formatCurrencyAmount(item.spend, item.currency) : formatIntegerMetric(item.spend))
              : 'Chưa có dữ liệu';
            const provLabel = reportingProviders[item.provider as ReportingProvider] ?? item.provider;

            return (
              <article
                key={`${item.provider}:${item.creativeId}`}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-slate-200/90 bg-white p-3 text-xs shadow-2xs transition-shadow hover:shadow-sm"
                data-testid="creative-intelligence-card"
              >
                <div className="space-y-2">
                  <CreativeMediaPreview item={item} />
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="line-clamp-2 font-semibold leading-snug text-[#17233B]" title={item.title || item.creativeId}>
                        {item.title || item.creativeId}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <PlatformLogo platform={item.provider} size="sm" />
                        <span>{provLabel}</span>
                        <span>·</span>
                        <span className="truncate font-mono text-[10px]">{item.accountOrResource}</span>
                      </div>
                    </div>
                    <Badge
                      variant={item.assetAvailability === 'AVAILABLE' ? 'secondary' : 'outline'}
                      className="shrink-0 text-[10px]"
                    >
                      {item.assetAvailability === 'AVAILABLE' ? 'Media sẵn sàng' : `${item.linkedAdIds?.length ?? 0} QC`}
                    </Badge>
                  </div>
                </div>

                <dl className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
                  <div>
                    <dt className="text-muted-foreground">Chi tiêu</dt>
                    <dd className="font-semibold tabular-nums text-[#17233B]">{spendLabel}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Hiển thị</dt>
                    <dd className="font-semibold tabular-nums text-slate-800">{item.impressions !== null ? formatIntegerMetric(item.impressions) : '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Nhấp · CTR</dt>
                    <dd className="font-semibold tabular-nums text-slate-800">
                      {item.clicks !== null ? formatIntegerMetric(item.clicks) : '—'} · {ctrPct}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Video 25%</dt>
                    <dd className="font-medium tabular-nums text-slate-700">{item.videoP25 !== null ? formatIntegerMetric(item.videoP25) : '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">ThruPlay</dt>
                    <dd className="font-medium tabular-nums text-slate-700">{item.thruplay !== null ? formatIntegerMetric(item.thruplay) : '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Lead cùng phạm vi</dt>
                    <dd className="font-medium tabular-nums text-slate-700">
                      {item.qualifiedLeadsCount ?? 0} đạt · {item.wonLeadsCount ?? 0} chốt
                    </dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
