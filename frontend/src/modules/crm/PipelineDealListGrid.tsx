import { ArrowRightLeft, Clock, ExternalLink, Flame } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EnterpriseDataGrid, type EnterpriseGridColumn } from '@/design-system/EnterpriseDataGrid';
import { StatusChip } from '@/design-system/components';
import { formatLeadStatus, formatShortCode, formatStageAgeVi, formatStageLabel, isRawUuid } from '@/design-system/terminology';
import type { CrmDealRecord, CrmPipelineStage } from '@/api/crm-types';
import { resolveAssigneeDisplayName, type AuthorizedAssigneeEntry } from './assignee-display';
import { formatDealExpectedValue } from './PipelineDealCard';

/**
 * Reusable Sales Workbench List View powered by EnterpriseDataGrid (PDX-03).
 * Complements Kanban board with sortable VND values, column visibility, compact/comfortable density,
 * and cross-row bulk selection sharing the same server-side deals scope.
 */
export function PipelineDealListGrid({
  deals,
  stages,
  canManage,
  canIntake,
  busy,
  selectedDealIds,
  assigneeDirectory,
  currentUserId,
  onSelectionChange,
  onOpenTransition,
}: {
  readonly deals: readonly CrmDealRecord[];
  readonly stages: readonly CrmPipelineStage[];
  readonly canManage: boolean;
  readonly canIntake: boolean;
  readonly busy: boolean;
  readonly selectedDealIds: readonly string[];
  readonly assigneeDirectory: ReadonlyMap<string, AuthorizedAssigneeEntry>;
  readonly currentUserId?: string;
  readonly onSelectionChange: (ids: string[]) => void;
  readonly onOpenTransition: (deal: CrmDealRecord) => void;
}) {
  const stageLabelMap = new Map(stages.map((s) => [s.stageKey ?? s.key, formatStageLabel(s.label)]));

  const columns: readonly EnterpriseGridColumn<CrmDealRecord>[] = [
    {
      key: 'title',
      label: 'Cơ hội kinh doanh',
      sortable: true,
      sortValue: (d) => d.title,
      render: (d) => (
        <div className="min-w-0">
          <p className="font-semibold text-[#17233B]">{d.title}</p>
          <p className="text-[11px] text-muted-foreground">
            {d.leadDisplayName?.trim() || (isRawUuid(d.leadId) ? 'Khách hàng chưa đặt tên' : d.leadId)}
          </p>
        </div>
      ),
    },
    {
      key: 'stage',
      label: 'Giai đoạn',
      sortable: true,
      sortValue: (d) => stageLabelMap.get(d.stageKey) ?? d.stageKey,
      render: (d) => (
        <StatusChip
          label={stageLabelMap.get(d.stageKey) ?? formatStageLabel(d.stageKey)}
          tone="info"
          dot={false}
        />
      ),
    },
    {
      key: 'age',
      label: 'Thời gian tồn đọng',
      sortable: true,
      sortValue: (d) => d.rotting?.daysInStage ?? 0,
      render: (d) =>
        d.rotting?.isRotting ? (
          <Badge variant="outline" className="gap-1 border-rose-200 bg-rose-50 text-[10px] text-rose-800">
            <Flame className="size-3" aria-hidden="true" /> Quá hạn {formatStageAgeVi(d.rotting.daysInStage)}
          </Badge>
        ) : d.rotting?.isWarning ? (
          <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-50 text-[10px] text-amber-900">
            <Clock className="size-3" aria-hidden="true" /> {formatStageAgeVi(d.rotting.daysInStage)}
          </Badge>
        ) : typeof d.rotting?.daysInStage === 'number' ? (
          <span className="text-muted-foreground">{formatStageAgeVi(d.rotting.daysInStage)}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: 'owner',
      label: 'Người phụ trách',
      sortable: true,
      sortValue: (d) => resolveAssigneeDisplayName(d.ownerUserId, assigneeDirectory, { currentUserId }),
      render: (d) => (
        <span className="text-foreground">
          {resolveAssigneeDisplayName(d.ownerUserId, assigneeDirectory, { emptyLabel: 'Chưa phân công', currentUserId })}
        </span>
      ),
    },
    {
      key: 'leadStatus',
      label: 'Trạng thái Lead',
      defaultVisible: false,
      render: (d) => {
        if (!d.canonicalLeadStatus) return <span className="text-muted-foreground">—</span>;
        const st = formatLeadStatus(d.canonicalLeadStatus);
        return <StatusChip label={st.label} tone={st.tone} dot={false} />;
      },
    },
    {
      key: 'value',
      label: 'Giá trị dự kiến',
      align: 'right',
      sortable: true,
      sortValue: (d) => d.expectedValueMinor ?? 0,
      render: (d) => <span className="font-semibold text-[#17233B]">{formatDealExpectedValue(d.expectedValueMinor)}</span>,
    },
    {
      key: 'actions',
      label: 'Thao tác',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          {canIntake && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px]"
              disabled={busy}
              onClick={() => onOpenTransition(d)}
            >
              <ArrowRightLeft className="mr-1 size-3" aria-hidden="true" /> Chuyển tầng
            </Button>
          )}
          <Link
            to={`/leads/${encodeURIComponent(d.leadId)}/show`}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium text-[#2457D6] hover:bg-[#EEF4FF]"
          >
            Hồ sơ <ExternalLink className="size-3" aria-hidden="true" />
          </Link>
        </div>
      ),
    },
  ];

  return (
    <EnterpriseDataGrid
      rows={deals}
      rowKey={(d) => d.dealId ?? d.id ?? `${d.leadId}-${d.title}`}
      columns={columns}
      ariaLabel="Bảng danh sách cơ hội kinh doanh"
      selectable={canManage}
      selectedKeys={selectedDealIds}
      onSelectionChange={onSelectionChange}
      emptyMessage="Chưa có cơ hội nào trong quy trình đang chọn."
      testId="pipeline-deals-datagrid"
    />
  );
}
