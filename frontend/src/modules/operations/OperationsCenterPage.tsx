import { useState } from 'react';
import { AlertTriangle, CheckSquare, Clock, Layers, ShieldCheck, SlidersHorizontal, Workflow } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/app/shared';
import { DisclosureSection, PageHeader } from '@/design-system/components';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { DistributionCenterTab } from './DistributionCenterTab';
import { AttentionSlaTab } from './AttentionSlaTab';
import { WorkflowAutomationTab } from './WorkflowAutomationTab';
import { BusinessApprovalsTab } from './BusinessApprovalsTab';
import { OperationalExceptionsTab } from './OperationalExceptionsTab';
import { CommercialExecutionTab } from './CommercialExecutionTab';
import { ManagerOpsCopilotCard } from './ManagerOpsCopilotCard';

export function OperationsCenterPage() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const [tab, setTab] = useState<'distribution' | 'attention' | 'approvals' | 'exceptions' | 'execution' | 'automation'>('distribution');

  return (
    <div className="space-y-4" data-testid="operations-center-page">
      <PageHeader
        title="Điều hành & SLA"
        description="Phân bổ hồ sơ, theo dõi giờ làm việc SLA và quản trị quy tắc tự động hóa nội bộ có kiểm soát."
      />

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {tab === 'distribution'
          ? 'Đang xem tab Điều phối phân bổ.'
          : tab === 'attention'
            ? 'Đang xem tab Hạn phản hồi SLA và giờ làm việc.'
            : tab === 'approvals'
              ? 'Đang xem tab Phê duyệt nghiệp vụ.'
              : tab === 'exceptions'
                ? 'Đang xem tab Ngoại lệ vận hành.'
                : tab === 'execution'
                  ? 'Đang xem tab Sơ loại, Kho Lead chung và Quy trình.'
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
              <Clock className="mr-1.5 size-4" aria-hidden="true" /> Hạn phản hồi SLA &amp; Giờ làm việc
            </TabsTrigger>
            <TabsTrigger value="approvals" data-testid="ops-tab-approvals">
              <CheckSquare className="mr-1.5 size-4" aria-hidden="true" /> Phê duyệt nghiệp vụ
            </TabsTrigger>
            <TabsTrigger value="exceptions" data-testid="ops-tab-exceptions">
              <AlertTriangle className="mr-1.5 size-4" aria-hidden="true" /> Ngoại lệ vận hành
            </TabsTrigger>
            <TabsTrigger value="execution" data-testid="ops-tab-execution">
              <Layers className="mr-1.5 size-4" aria-hidden="true" /> Sơ loại, Kho Lead chung &amp; Quy trình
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
          <TabsContent value="approvals">
            <BusinessApprovalsTab />
          </TabsContent>
          <TabsContent value="exceptions">
            <OperationalExceptionsTab />
          </TabsContent>
          <TabsContent value="execution">
            <CommercialExecutionTab />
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
