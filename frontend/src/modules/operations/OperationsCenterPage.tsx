import { useState } from 'react';
import { Clock, ShieldCheck, SlidersHorizontal, Workflow } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState, PageTitle } from '@/app/shared';
import { NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { DistributionCenterTab } from './DistributionCenterTab';
import { AttentionSlaTab } from './AttentionSlaTab';
import { WorkflowAutomationTab } from './WorkflowAutomationTab';

export function OperationsCenterPage() {
  const { session } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);
  const [tab, setTab] = useState<'distribution' | 'attention' | 'automation'>('distribution');

  return (
    <div data-testid="operations-center-page">
      <PageTitle
        eyebrow="Trung tâm điều hành · Admin & Manager"
        title="Điều hành & SLA"
        description="Giám sát đề xuất phân bổ Lead (proposal-only), cấu hình múi giờ IANA / giờ làm việc SLA và điều khiển tự động hóa nội bộ có kiểm soát."
      />

      <div role="status" aria-live="polite" className="sr-only">
        {tab === 'distribution'
          ? 'Đang xem tab Điều phối phân bổ.'
          : tab === 'attention'
            ? 'Đang xem tab Attention và Giờ làm việc SLA.'
            : 'Đang xem tab Tự động hóa nội bộ có kiểm soát.'}
      </div>

      {!canManage ? (
        <EmptyState title="Cần quyền Manager hoặc Admin">
          Trung tâm Điều hành & SLA chỉ dành cho vai trò quản lý và quản trị viên không gian làm việc.
        </EmptyState>
      ) : (
        <Tabs value={tab} onValueChange={value => setTab(value as typeof tab)}>
          <TabsList className="mb-5 flex-wrap" aria-label="Danh mục trung tâm điều hành">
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
      )}

      <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0 text-teal-700" aria-hidden="true" />
        Mọi hành động điều hành đều tuân thủ I-03 (không tự động đột biến thay nhân sự), I-05 (append-only) và giữ nguyên biên giới CE-1.
      </p>
    </div>
  );
}
