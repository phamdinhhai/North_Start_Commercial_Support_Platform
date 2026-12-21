import { useState } from 'react';
import { ArrowUpRight, ShieldAlert, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice } from '@/app/shared';
import { NorthStartPermissionProvider, northStart, useSession } from '@/providers/north-start';
import type { CopilotGenerationMode } from '@/api/w4-types';
import type { SalesDailyBriefResponse } from '@/api/ai-center-types';

const MODE_LABELS: Readonly<Record<CopilotGenerationMode, string>> = {
  DETERMINISTIC_RULES: 'Chế độ quy tắc an toàn (Chưa bật mô hình AI)',
  MODEL_ASSISTED_TEST_DOUBLE: 'Mô hình kiểm định cục bộ',
  MODEL_ASSISTED: 'Trợ lý AI tạo đề xuất',
};

/**
 * Embedded AG-06 / AIX-05 Sales/CSKH Daily Intelligence Brief card for TasksPage.
 * Strictly I-03 proposal-only; emits durable run & persistent proposals reviewed in `#/ai-center`.
 */
export function SalesDailyIntelligenceCard() {
  const { session } = useSession();
  const canRun = NorthStartPermissionProvider.canIntake(session);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [brief, setBrief] = useState<SalesDailyBriefResponse | null>(null);

  if (!canRun) {
    return null;
  }

  async function runDailyBrief() {
    if (loading) return;
    const ticket = northStart.generation;
    setLoading(true);
    setError('');
    try {
      const resp = await northStart.request<SalesDailyBriefResponse>('/v1/ai-center/runs/sales-daily-brief', {
        method: 'POST',
        body: JSON.stringify({}),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setBrief(resp);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(
        cause?.status === 403
          ? 'Chỉ vai trò Sales/Manager/Admin được chạy Tóm tắt chăm sóc hằng ngày (AG-06).'
          : cause?.message || 'Không thể tổng hợp Tóm tắt chăm sóc hằng ngày.',
      );
    } finally {
      if (ticket === northStart.generation) setLoading(false);
    }
  }

  const mode: CopilotGenerationMode = brief?.generationMode ?? 'DETERMINISTIC_RULES';
  const candidatesCount = brief?.followUpCandidatesCount ?? brief?.proposals.length ?? 0;
  const runId = brief?.run?.id ?? '';
  const toolsInvoked = brief?.run?.toolsInvoked ?? [];

  return (
    <Card className="border-teal-200/80" data-testid="sales-daily-intelligence-card">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 py-3.5">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="size-4 text-teal-700" aria-hidden="true" />
            Tóm tắt chăm sóc khách hàng hằng ngày
          </CardTitle>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[10px] text-amber-950">
              <ShieldAlert className="mr-1 size-3" aria-hidden="true" /> Chỉ tạo đề xuất — không tự gửi
            </Badge>
            <Badge variant="outline" className="text-[10px]" data-testid="sales-daily-brief-mode">
              {MODE_LABELS[mode]}
            </Badge>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={loading}
          onClick={() => void runDailyBrief()}
          data-testid="sales-daily-brief-run-btn"
        >
          <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
          {loading ? 'Đang tổng hợp…' : 'Tổng hợp chăm sóc hằng ngày'}
        </Button>
      </CardHeader>

      <CardContent className="space-y-3 pt-0 text-xs">
        <ErrorNotice message={error} />
        {brief && (
          <div className="space-y-2.5" data-testid="sales-daily-brief-result">
            <p className="rounded-md border bg-muted/20 p-2.5 text-sm leading-5 text-foreground">
              {brief.summary}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">Ứng viên cần chăm sóc: {candidatesCount}</Badge>
              <Badge variant="secondary">Đề xuất tạo mới/cập nhật: {brief.proposals.length}</Badge>
              {runId && (
                <Badge variant="outline" className="font-mono text-[10px]">
                  runId: {runId}
                </Badge>
              )}
              <Link
                to="/ai-center"
                className="ml-auto inline-flex items-center gap-1 font-medium text-primary hover:underline"
                data-testid="sales-daily-brief-ai-center-link"
              >
                Mở hộp thư phê duyệt đề xuất <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>

            {brief.proposals.length > 0 && (
              <ul className="space-y-1.5">
                {brief.proposals.map((proposal) => (
                  <li
                    key={proposal.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">{proposal.title}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">{proposal.templateId}</Badge>
                        <Badge variant="outline" className="text-[10px]">{proposal.status}</Badge>
                      </div>
                      <p className="text-muted-foreground">{proposal.rationale}</p>
                    </div>
                    <Link to="/ai-center" className="shrink-0 font-medium text-primary hover:underline">
                      Xem & duyệt →
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            <p className="text-[11px] text-muted-foreground">
              Mọi đề xuất công việc đều ở trạng thái chờ phê duyệt, không tự động thay đổi trạng thái khách hàng hay gửi tin nhắn.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
