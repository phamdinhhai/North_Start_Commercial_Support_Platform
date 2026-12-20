import { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, useSession } from '@/providers/north-start';

interface PageStatDto {
  readonly canonicalKey: string;
  readonly pageId: string;
  readonly partitionDay: string | null;
  readonly metrics: Readonly<Record<string, string | number | boolean | null>>;
}

interface StaffPerfDto {
  readonly canonicalKey: string;
  readonly pageId: string;
  readonly staffId: string | null;
  readonly partitionDay: string | null;
  readonly metrics: Readonly<Record<string, string | number | boolean | null>>;
}

interface ChannelPerformanceDto {
  readonly pageStatistics: readonly PageStatDto[];
  readonly staffPerformance: readonly StaffPerfDto[];
  readonly completeness: string;
}

/**
 * W06-07 Manager Executive Cockpit Channel, Page & Staff Performance Card.
 * Backed by durable GET /v1/dashboard/channel-performance; preserves UNKNOWN nulls honestly (I-08).
 */
export function PageTagStaffPerformanceCard() {
  const { generation } = useSession();
  const [data, setData] = useState<ChannelPerformanceDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await northStart.request<ChannelPerformanceDto>('/v1/dashboard/channel-performance', {
        redirectOnForbidden: false,
      });
      setData(res);
    } catch {
      setError('Không thể tải hiệu suất trang & nhân sự phản hồi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [generation, load]);

  return (
    <Card className="border-border bg-card shadow-xs" data-testid="channel-performance-card">
      <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-4 text-[#2457D6]" aria-hidden="true" />
          <CardTitle className="text-sm font-semibold text-foreground">Hiệu suất Kênh, Trang &amp; Nhân sự</CardTitle>
          <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
            {data?.completeness === 'COMPLETE' ? 'Đã đối soát đầy đủ' : 'Chưa đối soát đầy đủ'}
          </Badge>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} /> Làm mới
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}
        {loading ? (
          <p className="text-muted-foreground">Đang tải thống kê kênh &amp; nhân sự…</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-1.5">
              <p className="font-semibold text-[#17233B]">Thống kê theo Trang ({data?.pageStatistics.length ?? 0})</p>
              {(data?.pageStatistics ?? []).length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-2.5 text-muted-foreground">
                  Chưa có dữ liệu thống kê trang được đồng bộ (UNKNOWN).
                </p>
              ) : (
                <ul className="divide-y divide-border/70 rounded-lg border border-border">
                  {(data?.pageStatistics ?? []).slice(0, 6).map((p) => {
                    const isSample = /uat|synth|demo|test/i.test(p.pageId);
                    return (
                      <li key={p.canonicalKey} className="flex items-center justify-between gap-2 px-3 py-2" data-testid="page-stat-row">
                        <div className="flex items-center gap-2">
                          <div>
                            <p className="font-medium text-foreground">Trang {p.pageId}</p>
                            <p className="text-[10px] text-muted-foreground">{p.partitionDay ?? 'Chưa rõ ngày'}</p>
                          </div>
                          {isSample && <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-900">Mẫu UAT</Badge>}
                        </div>
                        <span className="tabular-nums text-muted-foreground">
                          Hội thoại: <strong>{p.metrics.inboundConversations ?? 'Chưa ghi nhận'}</strong> · Phản hồi TB:{' '}
                          <strong>{p.metrics.avgResponseSeconds ?? 'Chưa ghi nhận'}</strong>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 font-semibold text-[#17233B]">
                <Users className="size-3.5 text-[#2457D6]" /> Hiệu suất Nhân sự ({data?.staffPerformance.length ?? 0})
              </p>
              {(data?.staffPerformance ?? []).length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-2.5 text-muted-foreground">
                  Chưa có dữ liệu hiệu suất nhân sự được đồng bộ.
                </p>
              ) : (
                <ul className="divide-y divide-border/70 rounded-lg border border-border">
                  {(data?.staffPerformance ?? []).slice(0, 6).map((s) => (
                    <li key={s.canonicalKey} className="flex items-center justify-between gap-2 px-3 py-2" data-testid="staff-perf-row">
                      <span className="font-medium text-[#17233B]">{s.staffId ?? 'Nhân sự chưa định danh'}</span>
                      <span className="tabular-nums text-muted-foreground">
                        Phản hồi: <strong>{s.metrics.repliesCount ?? 'UNKNOWN'}</strong> · SLA:{' '}
                        <strong>{s.metrics.avgResponseSeconds ?? 'UNKNOWN'}</strong>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
