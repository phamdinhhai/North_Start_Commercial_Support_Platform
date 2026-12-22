import { useEffect, useState } from 'react';
import { ShieldCheck, TerminalSquare } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { northStart, roleLabel } from '@/providers/north-start';
import { CopilotMemoryInspector } from './CopilotMemoryInspector';

interface AuthorizedToolDto {
  readonly toolId: string;
  readonly version: string;
  readonly effectClass: 'R0_READ' | 'R1_PROPOSAL';
  readonly allowedRoles: readonly string[];
  readonly description: string;
  readonly draftOnly: boolean;
}

const TOOL_LABELS_VI: Readonly<Record<string, string>> = {
  'crm.read_lead_context': 'Đọc ngữ cảnh Lead (I-09)',
  'crm.read_customer_360': 'Đọc hồ sơ Khách hàng 360',
  'crm.search_customers': 'Tìm kiếm danh bạ Khách hàng (I-09)',
  'kb.search_approved': 'Tra cứu Kho tri thức đã duyệt',
  'ops.read_manager_exceptions': 'Đọc ngoại lệ SLA & Vận hành',
  'ops.read_data_quality': 'Kiểm tra chất lượng dữ liệu kết nối',
  'ops.read_work_queue': 'Đọc hàng đợi công việc & Lead (I-09)',
  'ads.read_campaign_summary': 'Đọc tổng hợp hiệu suất Quảng cáo',
  'inbox.read_conversation_summary': 'Đọc tóm tắt hội thoại Hộp thư',
  'revenue.read_intelligence': 'Đọc phân tích Doanh thu xác minh',
  'service.read_cases_and_retention': 'Đọc ticket CSKH & Giữ chân',
  'analytics.compare_periods': 'So sánh hiệu suất Quảng cáo theo kỳ',
  'org.read_team_structure': 'Đọc cơ cấu đội ngũ & vai trò (không PII)',
  'report.build_structured_summary': 'Tạo bảng & biểu đồ KPI có cấu trúc',
  'assist.draft_qualification_proposal': 'Đề xuất phân loại Lead (Nháp)',
  'assist.draft_followup_proposal': 'Đề xuất chăm sóc tiếp theo (Nháp)',
  'assist.draft_kb_steward_proposal': 'Kiểm tra chất lượng Kho tri thức',
};

/**
 * AI Command Center & Agent Studio — Authorized Tool Fabric + Governed 4-Tier Memory Panel.
 * Completes the 11-pillar AI Command Center surface (Models, Agents, Skills, Tools, Memory,
 * Policies, Schedules, Traces, Approvals, Budgets, Evaluation) without duplicating stores.
 */
export function AiToolFabricAndMemoryPanel({ revision }: { readonly revision: number }) {
  const [tools, setTools] = useState<readonly AuthorizedToolDto[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setLoading(true);
    northStart
      .request<{ items?: readonly AuthorizedToolDto[] }>('/v1/copilot/tools', {
        signal: controller.signal,
        redirectOnForbidden: false,
      })
      .then((res) => {
        if (alive) setTools(res.items ?? []);
      })
      .catch(() => {
        if (alive) setTools([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [revision]);

  return (
    <div className="space-y-4" data-testid="ai-tool-fabric-and-memory-panel">
      <Card data-testid="ai-authorized-tools-card">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <TerminalSquare className="size-4 text-[#0D9488]" aria-hidden="true" />
            Danh mục Công cụ Ủy quyền AI ({tools.length} công cụ)
          </CardTitle>
          <Badge variant="outline" className="text-[10px]">
            <ShieldCheck className="mr-1 size-3 text-teal-700" aria-hidden="true" />
            Chỉ đọc &amp; Đề xuất nháp (I-03 / I-09)
          </Badge>
        </CardHeader>
        <CardContent className="text-xs">
          {loading ? (
            <p className="text-muted-foreground">Đang tải danh mục công cụ được ủy quyền…</p>
          ) : tools.length === 0 ? (
            <p className="text-muted-foreground">Không có công cụ nào khả dụng trong phạm vi vai trò hiện tại.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {tools.map((t) => (
                <div key={t.toolId} className="rounded-lg border border-border/80 bg-muted/15 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-semibold text-[#17233B] truncate">
                      {TOOL_LABELS_VI[t.toolId] ?? t.toolId}
                    </span>
                    <Badge
                      variant={t.effectClass === 'R0_READ' ? 'secondary' : 'outline'}
                      className="shrink-0 font-mono text-[10px]"
                    >
                      {t.effectClass === 'R0_READ' ? 'Chỉ đọc' : 'Đề xuất nháp'}
                    </Badge>
                  </div>
                  <p className="font-mono text-[10px] text-muted-foreground truncate" title={t.toolId}>
                    {t.toolId}@{t.version}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Vai trò: <span className="text-foreground">{t.allowedRoles.map(roleLabel).join(', ')}</span>
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <CopilotMemoryInspector />
    </div>
  );
}
