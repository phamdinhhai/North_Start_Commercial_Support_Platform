import { useState } from 'react';
import { Clock, ShieldCheck, SlidersHorizontal, Workflow } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState, PageTitle } from '@/app/shared';
import { DisclosureSection } from '@/design-system/components';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { DistributionCenterTab } from './DistributionCenterTab';
import { AttentionSlaTab } from './AttentionSlaTab';
import { WorkflowAutomationTab } from './WorkflowAutomationTab';
import { ManagerOpsCopilotCard } from './ManagerOpsCopilotCard';

export function OperationsCenterPage() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const [tab, setTab] = useState<'distribution' | 'attention' | 'automation'>('distribution');

  return (
    <div data-testid="operations-center-page">
      <PageTitle
        eyebrow="Trung tâm điều hành · Admin & Manager"
        title="Điều hành & SLA"
        description="Giám sát đề xuất phân bổ khách tiềm năng, cấu hình múi giờ và giờ làm việc SLA, và quản lý quy tắc cảnh báo nội bộ có kiểm soát."
      />

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {tab === 'distribution'
          ? 'Đang xem tab Điều phối phân bổ.'
          : tab === 'attention'
            ? 'Đang xem tab Giờ làm việc và nghĩa vụ phản hồi SLA.'
            : 'Đang xem tab Tự động hóa nội bộ có kiểm soát.'}
      </div>

      {!canManage ? (
        <EmptyState title="Cần quyền Manager hoặc Admin">
          Trung tâm Điều hành & SLA chỉ dành cho vai trò quản lý và quản trị viên không gian làm việc.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          <DisclosureSection title="Trợ lý Điều hành Quản lý (AI)" summary="Tổng hợp ngoại lệ phân bổ, công việc quá hạn & SLA">
            <ManagerOpsCopilotCard />
          </DisclosureSection>
          <Tabs value={tab} onValueChange={value => setTab(value as typeof tab)}>
          <TabsList
            className="mb-5 flex-wrap justify-start gap-1 max-w-full group-data-[orientation=horizontal]/tabs:h-auto min-h-9 [&_[data-slot=tabs-trigger]]:h-auto [&_[data-slot=tabs-trigger]]:min-h-8 [&_[data-slot=tabs-trigger]]:flex-none"
            aria-label="Danh mục trung tâm điều hành"
          >
            <TabsTrigger value="distribution" data-testid="ops-tab-distribution">
              <SlidersHorizontal className="mr-1.5 size-4" aria-hidden="true" /> Điều phối phân bổ
            </TabsTrigger>
            <TabsTrigger value="attention" data-testid="ops-tab-attention">
              <Clock className="mr-1.5 size-4" aria-hidden="true" /> Attention & Giờ làm việc SLA
            </TabsTrigger>
            <TabsTrigger value="automation" data-testid="ops-tab-automation">
              <Workflow className="mr-1.5 size-4" aria-hidden="true" /> Tự động hóa nội bộ có kiểm soát
            </TabsTrigger>
          </TabsList>

          <TabsContent value="distribution">
            <DistributionCenterTab />
          </TabsContent>
          <TabsContent value="attention">
            <AttentionSlaTab />
          </TabsContent>
          <TabsContent value="automation">
            <WorkflowAutomationTab />
          </TabsContent>
        </Tabs>
        </div>
      )}

      {/* Governance invariants: I-03 (proposal-only), I-05 (append-only audit), CE-1 boundary */}
      <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0 text-teal-700" aria-hidden="true" />
        Mọi thao tác điều hành đều yêu cầu xác nhận từ nhân sự, lưu nhật ký kiểm toán không ghi đè và không tự thay đổi trạng thái Lead.
      </p>
    </div>
  );
}
