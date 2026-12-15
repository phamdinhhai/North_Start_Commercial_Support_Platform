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
            Danh mục mẫu tự động hóa có kiểm soát (AUT-T01 · AUT-T02 · AUT-T03)
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Tái sử dụng hoàn toàn PilotWorkItem và nhật ký kiểm toán hiện hữu — không tạo hệ thống công việc song song.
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
      <CardContent className="grid gap-2.5 pt-1 md:grid-cols-3">
        {PILOT_AUTOMATION_TEMPLATES.map((tpl) => (
          <div
            key={tpl.id}
            data-testid={`automation-template-${tpl.id.toLowerCase()}`}
            className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <Badge variant="outline" className="font-mono text-[10px]">
                {tpl.id}
              </Badge>
              <Badge variant={killSwitchActive ? 'destructive' : 'secondary'} className="text-[10px]">
                {killSwitchActive ? 'Đang ngắt Kill-Switch' : 'I-03 Không tự gửi'}
              </Badge>
            </div>
            <p className="font-medium text-foreground">{tpl.title}</p>
            <p className="font-mono text-[10px] text-muted-foreground">{tpl.ruleKeys}</p>
            <p className="text-[11px] text-muted-foreground">{tpl.authority}</p>
            <p className="text-[10px] text-teal-800">Profile: {tpl.starterKits}</p>
          </div>
        ))}
      </CardContent>
      <div className="px-6 pb-4">
        <AutomationAiDraftCard />
      </div>
    </Card>
  );
}
