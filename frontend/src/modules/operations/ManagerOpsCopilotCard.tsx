import { useState } from 'react';
import { Sparkles, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { northStart } from '@/providers/north-start';
import type { ManagerOpsBriefResponse } from '@/api/ai-automation-types';

/**
 * AG-03 / AG-08 Manager Operations Copilot (H1 vertical slice).
 * Strictly I-03 draft-only / read-only grounded brief over AIP-04 tools.
 */
export function ManagerOpsCopilotCard() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [brief, setBrief] = useState<ManagerOpsBriefResponse | null>(null);

  async function runBrief() {
    if (loading) return;
    const ticket = northStart.generation;
    setLoading(true);
    setError('');
    try {
      const resp = await northStart.request<ManagerOpsBriefResponse>('/v1/copilot/manager-brief', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setBrief(resp);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.status === 403 ? 'Chỉ Admin/Manager được sử dụng Manager Operations Copilot.' : cause?.message || 'Không thể tổng hợp báo cáo điều hành.');
    } finally {
      if (ticket === northStart.generation) setLoading(false);
    }
  }

  return (
    <Card className="mb-5 border-teal-200/80" data-testid="manager-ops-copilot-card">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 py-3.5">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="size-4 text-teal-700" aria-hidden="true" />
            Manager Operations Copilot · Tổng hợp ngoại lệ & SLA
          </CardTitle>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">
              <ShieldAlert className="mr-1 size-3" aria-hidden="true" /> I-03 · Chỉ đề xuất, không tự thao tác
            </Badge>
            <Badge variant="outline" className="text-[10px]" data-testid="manager-ops-copilot-mode">
              Quy tắc xác định (Model tắt — không dùng LLM)
            </Badge>
          </div>
        </div>
        <Button type="button" size="sm" disabled={loading} onClick={() => void runBrief()} data-testid="manager-ops-copilot-run-btn">
          <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
          {loading ? 'Đang tổng hợp…' : 'Tổng hợp ngoại lệ điều hành (AI)'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 pt-0 text-xs">
        <ErrorNotice message={error} />
        {brief && (
          <div className="space-y-3" data-testid="manager-ops-copilot-result">
            <p className="rounded-md border bg-muted/20 p-2.5 text-sm leading-5 text-foreground">{brief.summary}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-md border p-2"><p className="text-[11px] text-muted-foreground">Hành động đang mở</p><p className="text-base font-semibold">{brief.metrics.openGovernedActionsCount}</p></div>
              <div className="rounded-md border p-2"><p className="text-[11px] text-muted-foreground">Quy tắc đang bật</p><p className="text-base font-semibold">{brief.metrics.enabledRulesCount}</p></div>
              <div className="rounded-md border p-2"><p className="text-[11px] text-muted-foreground">KB đã phê duyệt</p><p className="text-base font-semibold">{brief.metrics.kbApprovedActiveCount}</p></div>
              <div className="rounded-md border p-2"><p className="text-[11px] text-muted-foreground">KB bản nháp chờ duyệt</p><p className="text-base font-semibold">{brief.metrics.kbDraftPendingCount}</p></div>
            </div>
            {brief.recommendations.length > 0 && (
              <ul className="space-y-1.5">
                {brief.recommendations.map((rec) => (
                  <li key={rec.code} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2">
                    <div>
                      <p className="font-semibold text-foreground">{rec.title}</p>
                      <p className="text-muted-foreground">{rec.rationale}</p>
                    </div>
                    <Link to={rec.href} className="text-primary hover:underline">Mở xử lý →</Link>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-muted-foreground">
              Công cụ AIP-04 đã gọi: <span className="font-mono">{brief.toolsInvoked.join(', ')}</span> · Độ đầy đủ: {brief.completeness}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
