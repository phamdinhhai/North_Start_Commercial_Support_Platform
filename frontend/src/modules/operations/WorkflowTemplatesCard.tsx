import { Layers, TestTube2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AutomationAiDraftCard } from './AutomationAiDraftCard';

interface WorkflowTemplatesCardProps {
  readonly busy: boolean;
  readonly killSwitchActive: boolean;
  readonly onDryRun: () => void;
}

const PILOT_AUTOMATION_TEMPLATES = [
  {
    id: 'AUT-T01',
    title: 'Tiếp nhận & phân công Lead chưa có Sales',
    ruleKeys: 'UNASSIGNED_LEAD_ALERT · UNACCEPTED_HANDOFF_REMINDER',
    authority: 'Tạo WorkItem chuẩn (PilotWorkItem) + Audit append-only · Không đổi trạng thái Lead',
    starterKits: 'General Sales · Education/Telesales',
  },
  {
    id: 'AUT-T02',
    title: 'Giám sát SLA phản hồi & công việc quá hạn',
    ruleKeys: 'ATTENTION_SLA_BREACH_ESCALATION (600s/900s) · OVERDUE_WORKITEM_ESCALATION',
    authority: 'Cảnh báo nội bộ theo giờ làm việc workspace · Không tự gửi tin cho khách hàng',
    starterKits: 'General Sales · Education/Telesales',
  },
  {
    id: 'AUT-T03',
    title: 'Rà soát lịch đồng bộ & vòng phản hồi AI Draft',
    ruleKeys: 'SYNC_SCHEDULE_DEGRADED_ALERT · AI Draft Review (I-03)',
    authority: 'Chỉ đề xuất rà soát cho Manager/Admin · Không tự động ghi ngoài hệ thống',
    starterKits: 'General Sales · Education/Telesales',
  },
] as const;

export function WorkflowTemplatesCard({
  busy,
  killSwitchActive,
  onDryRun,
}: WorkflowTemplatesCardProps) {
  return (
    <Card data-testid="automation-templates-card">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div className="space-y-0.5">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Layers className="size-4 text-teal-700" />
            Danh mục mẫu tự động hóa có kiểm soát
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Tạo công việc nội bộ có kiểm toán theo quy tắc hiện hành — không tự động gửi tin ra ngoài.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          data-testid="automation-templates-dry-run-btn"
          onClick={onDryRun}
        >
          <TestTube2 className="mr-1.5 size-3.5" />
          Xem tác động (Dry-run)
        </Button>
      </CardHeader>
      <CardContent className="grid gap-3 pt-1 md:grid-cols-3">
        {PILOT_AUTOMATION_TEMPLATES.map((tpl) => (
          <div
            key={tpl.id}
            data-testid={`automation-template-${tpl.id.toLowerCase()}`}
            title={tpl.ruleKeys}
            className="rounded-lg border border-border/80 bg-muted/20 p-3 text-xs space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-mono text-[10px] font-medium text-muted-foreground">{tpl.id}</span>
              <Badge variant={killSwitchActive ? 'destructive' : 'outline'} className="text-[10px]">
                {killSwitchActive ? 'Đang dừng' : 'Chỉ đề xuất nội bộ'}
              </Badge>
            </div>
            <p className="font-semibold text-foreground">{tpl.title}</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{tpl.authority.replace(/\(PilotWorkItem\)\s*\+?\s*/g, '')}</p>
          </div>
        ))}
      </CardContent>
      <div className="px-6 pb-4">
        <AutomationAiDraftCard />
      </div>
    </Card>
  );
}
