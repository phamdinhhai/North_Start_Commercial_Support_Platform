import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { KanbanSquare, ListChecks, Plus, RefreshCw, Sparkles, Table2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorNotice, useRemote } from '@/app/shared';
import { CompactToolbar, DisclosureSection, PageHeader } from '@/design-system/components';
import { formatPipelineName, formatStageLabel } from '@/design-system/terminology';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  resolveProfileCustomFields,
  resolveProfilePipelines,
  resolveProfileStages,
  type CrmBranch,
  type CrmCatalogItem,
  type CrmDealRecord,
  type CrmPipelineStage,
  type CrmProfileResponse,
  type CrmSubStatusCategory,
} from '@/api/crm-types';
import { TasksPage } from '@/modules/tasks/TasksPage';
import { CreateDealDialog } from './CreateDealDialog';
import { PipelineDealCard, formatDealExpectedValue } from './PipelineDealCard';
import { PipelineDealListGrid } from './PipelineDealListGrid';
import { PipelineForecastAndBulkBar } from './PipelineForecastAndBulkBar';
import { StageTransitionDialog } from './StageTransitionDialog';
import { ScopedPipelineForecastCard } from './ScopedPipelineForecastCard';
import { isEducationProfile, resolvePipelineHeading } from './assignee-display';
import { useAssigneeDirectory } from './use-assignee-directory';

function resolveStageKey(stage: CrmPipelineStage): string {
  return stage.stageKey ?? stage.key;
}

function resolveDealId(deal: CrmDealRecord): string {
  return deal.dealId ?? deal.id ?? '';
}

function resolveCatalogId(item: CrmCatalogItem): string {
  return item.catalogItemId ?? item.id ?? item.name;
}

function resolveBranchId(branch: CrmBranch): string {
  return branch.branchId ?? branch.id ?? '';
}

export function EducationPipelinePage() {
  const { session, generation } = useSession();
  const canIntake = NorthStartPermissionProvider.canIntake(session);
  const canManage = NorthStartPermissionProvider.canManage(session);
  const assigneeDirectory = useAssigneeDirectory();

  const [viewMode, setViewMode] = useState<'crm' | 'workitems'>('crm');
  const [crmLayout, setCrmLayout] = useState<'kanban' | 'list'>('kanban');
  const [revision, setRevision] = useState(0);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState<'all' | CrmSubStatusCategory>('all');
  const [selectedDealIds, setSelectedDealIds] = useState<string[]>([]);
  const [transitionDialog, setTransitionDialog] = useState<{
    deal: CrmDealRecord;
    targetStageKey?: string;
    missingKeys?: readonly string[];
  } | null>(null);

  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    setNotice('');
    setActionError('');
    setBusyId(null);
    setCreateOpen(false);
    setSelectedDealIds([]);
    setTransitionDialog(null);
  }, [generation]);

  const crmActive = viewMode === 'crm';
  const profile = useRemote<CrmProfileResponse>(crmActive ? '/v1/crm/profile' : null, revision);
  const pipelines = useMemo(() => resolveProfilePipelines(profile.data), [profile.data]);
  const activePipeline = useMemo(
    () => pipelines.find(p => p.id === selectedPipelineId) ?? pipelines.find(p => p.isDefault) ?? pipelines[0],
    [pipelines, selectedPipelineId],
  );
  const activePipelineId = activePipeline?.id ?? '';
  const stages = useMemo(
    () => resolveProfileStages(profile.data, activePipelineId).slice(0, 12),
    [profile.data, activePipelineId],
  );
  const customFields = useMemo(() => resolveProfileCustomFields(profile.data), [profile.data]);
  const branchesEnabled = Boolean(profile.data?.branchesEnabled);
  const isEducationWorkspace = isEducationProfile(profile.data);
  const pipelineHeading = resolvePipelineHeading(profile.data, activePipeline?.name);

  const branches = useRemote<{ enabled?: boolean; items?: CrmBranch[] }>(
    crmActive && branchesEnabled ? '/v1/crm/branches' : null,
    revision,
  );
  const branchItems = branches.data?.items ?? [];

  const dealsPath = useMemo(() => {
    if (!crmActive) return null;
    const params = new URLSearchParams();
    if (activePipelineId) params.set('pipelineId', activePipelineId);
    if (branchesEnabled && selectedBranchId) params.set('branchId', selectedBranchId);
    if (subStatusFilter !== 'all') params.set('subStatusCategory', subStatusFilter);
    const qs = params.toString();
    return '/v1/crm/deals' + (qs ? `?${qs}` : '');
  }, [crmActive, activePipelineId, branchesEnabled, selectedBranchId, subStatusFilter]);

  const deals = useRemote<{ items?: CrmDealRecord[]; deals?: CrmDealRecord[] }>(dealsPath, revision);
  const catalog = useRemote<{ items?: CrmCatalogItem[]; catalog?: CrmCatalogItem[] }>(crmActive ? '/v1/crm/catalog' : null, revision);

  const dealItems = deals.data?.items ?? deals.data?.deals ?? [];
  const catalogItems = catalog.data?.items ?? catalog.data?.catalog ?? [];

  async function seedEducationCatalog() {
    if (busyId || !canManage) return;
    const ticket = northStart.generation;
    setBusyId('seed-catalog');
    setActionError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/catalog/seed-education', { method: 'POST', body: '{}', redirectOnForbidden: false });
      if (ticket !== northStart.generation) return;
      setNotice('Đã khởi tạo danh mục mẫu cho không gian làm việc.');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setActionError(
        cause?.status === 403
          ? 'Chỉ Quản trị viên hoặc Quản lý được khởi tạo danh mục mẫu.'
          : cause?.message || 'Không thể khởi tạo danh mục mẫu.',
      );
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  async function advanceStage(deal: CrmDealRecord, currentStage: CrmPipelineStage, nextStageKey: string) {
    const dealId = resolveDealId(deal);
    if (!dealId || !nextStageKey || nextStageKey === deal.stageKey || busyId) return;
    if (currentStage.mandatoryFieldsOnExit?.length) {
      setTransitionDialog({ deal, targetStageKey: nextStageKey });
      return;
    }
    const ticket = northStart.generation;
    setBusyId(dealId);
    setActionError('');
    setNotice('');
    try {
      await northStart.request(`/v1/crm/deals/${encodeURIComponent(dealId)}/stage`, {
        method: 'POST',
        body: JSON.stringify({
          stageKey: nextStageKey,
          reason: `Chuyển giai đoạn kinh doanh sang ${nextStageKey} trên bảng tiến độ`,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      const nextStageObj = stages.find(s => resolveStageKey(s) === nextStageKey);
      const nextStageLabel = formatStageLabel(nextStageObj?.label ?? nextStageKey);
      setNotice(`Đã chuyển cơ hội "${deal.title}" sang giai đoạn ${nextStageLabel}. Trạng thái Lead không bị thay đổi tự động.`);
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      if (cause?.status === 422 && cause?.body?.code === 'MANDATORY_EXIT_FIELDS_MISSING') {
        const missing = Array.isArray(cause.body?.details?.missingFieldKeys) ? cause.body.details.missingFieldKeys : [];
        setTransitionDialog({ deal, targetStageKey: nextStageKey, missingKeys: missing });
      } else {
        setActionError(
          cause?.status === 403
            ? 'Bạn không có quyền cập nhật giai đoạn cơ hội này.'
            : cause?.message || 'Không thể cập nhật giai đoạn cơ hội.',
        );
      }
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  function toggleDealSelection(id: string) {
    setSelectedDealIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  return (
    <div className="min-w-0 max-w-full space-y-4" data-testid="education-pipeline-page">
      <PageHeader
        title="Tiến độ bán hàng"
        description={
          crmActive
            ? 'Theo dõi cơ hội theo từng giai đoạn tư vấn, giá trị dự kiến và cảnh báo chậm xử lý.'
            : 'Theo dõi trạng thái công việc chăm sóc khách hàng trên bảng cột.'
        }
        actions={
          crmActive ? (
            <div className="flex flex-wrap items-center gap-2">
              {canIntake && (
                <Button type="button" size="sm" onClick={() => { setActionError(''); setCreateOpen(true); }} data-testid="create-deal-btn">
                  <Plus className="mr-1.5 size-4" aria-hidden="true" /> Tạo cơ hội
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Làm mới
              </Button>
            </div>
          ) : undefined
        }
      />

      <CompactToolbar ariaLabel="Chuyển chế độ và bộ lọc tiến độ bán hàng">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chế độ xem Tiến độ bán hàng">
          <Button type="button" size="sm" variant={viewMode === 'crm' ? 'default' : 'outline'} aria-pressed={viewMode === 'crm'} onClick={() => setViewMode('crm')} data-testid="pipeline-mode-crm">
            <KanbanSquare className="mr-1.5 size-4" aria-hidden="true" /> {pipelineHeading}
          </Button>
          <Button type="button" size="sm" variant={viewMode === 'workitems' ? 'default' : 'outline'} aria-pressed={viewMode === 'workitems'} onClick={() => setViewMode('workitems')} data-testid="pipeline-mode-workitems">
            <ListChecks className="mr-1.5 size-4" aria-hidden="true" /> Bảng trạng thái công việc
          </Button>
        </div>

        {crmActive && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Bố cục cơ hội">
              <Button type="button" size="sm" variant={crmLayout === 'kanban' ? 'default' : 'ghost'} className="h-7 px-2 text-xs" onClick={() => setCrmLayout('kanban')} data-testid="pipeline-layout-kanban">
                <KanbanSquare className="mr-1 size-3.5" aria-hidden="true" /> Kanban
              </Button>
              <Button type="button" size="sm" variant={crmLayout === 'list' ? 'default' : 'ghost'} className="h-7 px-2 text-xs" onClick={() => setCrmLayout('list')} data-testid="pipeline-layout-list">
                <Table2 className="mr-1 size-3.5" aria-hidden="true" /> Danh sách
              </Button>
            </div>
            {pipelines.length > 1 && (
              <select aria-label="Chọn quy trình bán hàng" value={activePipelineId} onChange={e => { setSelectedPipelineId(e.target.value); setSelectedDealIds([]); }} className="h-8 rounded-md border border-border bg-background px-2.5 text-xs" data-testid="pipeline-switcher">
                {pipelines.map(p => <option key={p.id} value={p.id}>{formatPipelineName(p.name)}</option>)}
              </select>
            )}
            {branchesEnabled && (
              <select aria-label="Lọc theo Chi nhánh / Cơ sở" value={selectedBranchId} onChange={e => setSelectedBranchId(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2.5 text-xs" data-testid="pipeline-branch-filter">
                <option value="">Tất cả chi nhánh / cơ sở</option>
                {branchItems.map(b => <option key={resolveBranchId(b)} value={resolveBranchId(b)}>{b.name}</option>)}
              </select>
            )}
            <select aria-label="Lọc theo phân loại trạng thái" value={subStatusFilter} onChange={e => setSubStatusFilter(e.target.value as 'all' | CrmSubStatusCategory)} className="h-8 rounded-md border border-border bg-background px-2.5 text-xs" data-testid="pipeline-substatus-filter">
              <option value="all">Tất cả trạng thái</option>
              <option value="active">Đang xử lý</option>
              <option value="delay">Tạm hoãn</option>
              <option value="cancel">Đã hủy</option>
            </select>
          </div>
        )}
      </CompactToolbar>

      {viewMode === 'workitems' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/25 px-3.5 py-2 text-xs text-muted-foreground">
            <span>Bảng cột này đồng bộ cùng dữ liệu với Trung tâm công việc hằng ngày.</span>
            <Link to="/tasks" className="font-medium text-primary hover:underline">Mở Trung tâm công việc đầy đủ →</Link>
          </div>
          <TasksPage board />
        </div>
      ) : (
        <>
          <PipelineForecastAndBulkBar
            deals={dealItems}
            stages={stages}
            canManage={canManage}
            selectedDealIds={selectedDealIds}
            onClearSelection={() => setSelectedDealIds([])}
            onBulkCompleted={msg => { setNotice(msg); setRevision(v => v + 1); }}
            onError={msg => setActionError(msg)}
          />

          {/* Governance boundary: Business Stage ≠ Canonical State (CE-1) */}
          <p className="text-xs text-muted-foreground" data-testid="ce1-stage-boundary-badge">
            Chuyển giai đoạn cơ hội không tự động thay đổi trạng thái hồ sơ Lead và không tự xác nhận doanh thu thực thu.
          </p>

          <ErrorNotice message={actionError || deals.error || profile.error} />
          {notice && (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
              {notice}
            </p>
          )}

          {crmLayout === 'list' ? (
            <PipelineDealListGrid
              deals={dealItems}
              stages={stages}
              canManage={canManage}
              canIntake={canIntake}
              busy={busyId !== null}
              selectedDealIds={selectedDealIds}
              assigneeDirectory={assigneeDirectory}
              currentUserId={session.context?.userId}
              onSelectionChange={setSelectedDealIds}
              onOpenTransition={target => setTransitionDialog({ deal: target, targetStageKey: target.stageKey })}
            />
          ) : (
            <div className="max-w-full min-w-0 overflow-x-auto pb-2" data-testid="education-kanban-board">
              <div className="flex min-w-max items-start gap-3.5">
                {stages.map((stage, stageIndex) => {
                  const key = resolveStageKey(stage);
                  const stageDeals = dealItems.filter(d => d.stageKey === key);
                  const stageTotalMinor = stageDeals.reduce((sum, d) => sum + (d.expectedValueMinor ?? 0), 0);
                  const nextStage = stages[stageIndex + 1];
                  return (
                    <section
                      key={key}
                      className="w-[280px] shrink-0 rounded-xl border border-border/80 bg-muted/35 p-3 sm:w-[296px]"
                      data-testid={`pipeline-stage-${key}`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {stage.levelCode && (
                            <Badge variant="outline" className="shrink-0 bg-background font-mono text-[10px]" data-testid={`stage-level-code-${key}`}>
                              {stage.levelCode}
                            </Badge>
                          )}
                          <h2 className="truncate text-sm font-semibold text-foreground">{formatStageLabel(stage.label)}</h2>
                        </div>
                        <Badge variant="secondary" className="tabular-nums">{stageDeals.length}</Badge>
                      </div>
                      <p className="mb-2.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                        {stageTotalMinor > 0 ? `${formatDealExpectedValue(stageTotalMinor)}` : '0 ₫'}
                        {typeof stage.probabilityPct === 'number' ? ` · ${stage.probabilityPct}%` : ''}
                        {stage.rottingAfterDays ? ` · SLA ${stage.rottingAfterDays}n` : ''}
                      </p>

                    <div className="space-y-2.5">
                      {stageDeals.map(deal => {
                        const id = resolveDealId(deal);
                        return (
                          <PipelineDealCard
                            key={id || `${deal.leadId}-${deal.title}`}
                            deal={deal}
                            dealId={id}
                            checked={id !== '' && selectedDealIds.includes(id)}
                            canManage={canManage}
                            canIntake={canIntake}
                            busy={busyId !== null}
                            nextStage={nextStage}
                            assigneeDirectory={assigneeDirectory}
                            currentUserId={session.context?.userId}
                            onToggleSelect={toggleDealSelection}
                            onOpenTransition={target => setTransitionDialog({ deal: target, targetStageKey: target.stageKey })}
                            onAdvanceNext={(target, nextKey) => void advanceStage(target, stage, nextKey)}
                          />
                        );
                      })}
                      {!stageDeals.length && (
                        <p className="py-6 text-center text-xs text-muted-foreground">Chưa có cơ hội</p>
                      )}
                    </div>
                  </section>
                  );
                })}
              </div>
            </div>
          )}

          {canManage && (
            <DisclosureSection
              title="Dự báo doanh thu có trọng số theo tiền tệ (BG-18 / BG-26)"
              summary="Loại trừ cơ hội thay thế trùng & cơ hội đã hủy"
            >
              <ScopedPipelineForecastCard revision={revision} />
            </DisclosureSection>
          )}

          <DisclosureSection
            title={isEducationWorkspace ? 'Cấu hình danh mục khóa học / Sản phẩm' : 'Cấu hình danh mục sản phẩm / Dịch vụ'}
            summary={`${catalogItems.length} mục`}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  to="/products"
                  className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                  data-testid="pipeline-catalog-link"
                >
                  Quản lý danh mục Sản phẩm &amp; Dịch vụ →
                </Link>
                {canManage && isEducationWorkspace && (
                  <Button type="button" size="sm" variant="outline" disabled={busyId !== null} onClick={() => void seedEducationCatalog()} data-testid="seed-education-catalog-btn">
                    <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                    {busyId === 'seed-catalog'
                      ? 'Đang khởi tạo…'
                      : 'Khởi tạo danh mục khóa học mẫu'}
                  </Button>
                )}
              </div>
              {catalog.loading && !catalogItems.length ? (
                <p className="text-xs text-muted-foreground">Đang tải danh mục…</p>
              ) : catalogItems.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {catalogItems.map(item => (
                    <div key={resolveCatalogId(item)} className="rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs">
                      <p className="font-semibold text-foreground">{item.name}</p>
                      <p className="mt-0.5 text-muted-foreground">
                        {formatDealExpectedValue(item.tuitionMinor ?? item.priceMinor)}
                        {item.durationLabel ? ` · ${item.durationLabel}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Chưa có sản phẩm hoặc dịch vụ trong danh mục.{' '}
                  {canManage ? (
                    <>
                      Nhấn nút khởi tạo danh mục mẫu ở trên hoặc mở{' '}
                      <Link to="/products" className="font-medium text-primary underline-offset-4 hover:underline">
                        Quản lý danh mục Sản phẩm &amp; Dịch vụ →
                      </Link>
                    </>
                  ) : (
                    <>
                      Liên hệ Quản lý hoặc Quản trị viên để thiết lập danh mục, hoặc xem{' '}
                      <Link to="/products" className="font-medium text-primary underline-offset-4 hover:underline">
                        Quản lý danh mục Sản phẩm &amp; Dịch vụ →
                      </Link>
                    </>
                  )}
                </p>
              )}
            </div>
          </DisclosureSection>
        </>
      )}

      {createOpen && (
        <CreateDealDialog
          stages={stages}
          catalogItems={catalogItems}
          activePipelineId={activePipelineId}
          branchesEnabled={branchesEnabled}
          selectedBranchId={selectedBranchId}
          revision={revision}
          onClose={() => setCreateOpen(false)}
          onCreated={msg => { setCreateOpen(false); setNotice(msg); setRevision(v => v + 1); }}
        />
      )}

      {transitionDialog && (
        <StageTransitionDialog
          deal={transitionDialog.deal}
          stages={stages}
          customFields={customFields}
          initialTargetStageKey={transitionDialog.targetStageKey}
          initialMissingFieldKeys={transitionDialog.missingKeys}
          onClose={() => setTransitionDialog(null)}
          onCompleted={msg => { setTransitionDialog(null); setNotice(msg); setRevision(v => v + 1); }}
        />
      )}
    </div>
  );
}
