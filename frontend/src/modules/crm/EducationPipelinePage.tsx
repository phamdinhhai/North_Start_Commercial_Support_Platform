import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, ArrowRightLeft, BookOpen, Clock, ExternalLink, Flame,
  KanbanSquare, ListChecks, Plus, RefreshCw, ShieldAlert, Sparkles,
} from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNotice, PageTitle, StatusBadge, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import {
  formatVnd,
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
import { PipelineForecastAndBulkBar } from './PipelineForecastAndBulkBar';
import { StageTransitionDialog } from './StageTransitionDialog';
import { isEducationProfile, resolveAssigneeDisplayName, resolvePipelineHeading } from './assignee-display';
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
      setNotice('Đã khởi tạo danh mục khóa học mẫu Giáo dục & Đào tạo.');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setActionError(cause?.status === 403
        ? 'Chỉ Quản trị viên hoặc Quản lý được khởi tạo danh mục mẫu.'
        : cause?.message || 'Không thể khởi tạo danh mục khóa học mẫu.');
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
          reason: `Chuyển giai đoạn kinh doanh sang ${nextStageKey} trên bảng Pipeline`,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      const nextStageLabel = stages.find(s => resolveStageKey(s) === nextStageKey)?.label ?? nextStageKey;
      setNotice(`Đã chuyển cơ hội "${deal.title}" sang giai đoạn ${nextStageLabel}. Trạng thái Lead không bị thay đổi tự động.`);
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      if (cause?.status === 422 && cause?.body?.code === 'MANDATORY_EXIT_FIELDS_MISSING') {
        const missing = Array.isArray(cause.body?.details?.missingFieldKeys) ? cause.body.details.missingFieldKeys : [];
        setTransitionDialog({ deal, targetStageKey: nextStageKey, missingKeys: missing });
      } else {
        setActionError(cause?.status === 403
          ? 'Bạn không có quyền cập nhật giai đoạn cơ hội này.'
          : cause?.message || 'Không thể cập nhật giai đoạn cơ hội.');
      }
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  function toggleDealSelection(id: string) {
    setSelectedDealIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  const gridColsClass = stages.length <= 4 ? 'xl:grid-cols-4' : stages.length <= 6 ? 'xl:grid-cols-3 2xl:grid-cols-6' : 'xl:grid-cols-4 2xl:grid-cols-5';

  return (
    <div className="space-y-5" data-testid="education-pipeline-page">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 p-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Chế độ xem Tiến độ bán hàng">
          <Button type="button" size="sm" variant={viewMode === 'crm' ? 'default' : 'outline'} aria-pressed={viewMode === 'crm'} onClick={() => setViewMode('crm')} data-testid="pipeline-mode-crm">
            <KanbanSquare className="mr-1.5 size-4" /> {pipelineHeading}
          </Button>
          <Button type="button" size="sm" variant={viewMode === 'workitems' ? 'default' : 'outline'} aria-pressed={viewMode === 'workitems'} onClick={() => setViewMode('workitems')} data-testid="pipeline-mode-workitems">
            <ListChecks className="mr-1.5 size-4" /> Bảng trạng thái công việc
          </Button>
        </div>
        {crmActive && (
          <div className="flex flex-wrap items-center gap-2">
            {pipelines.length > 1 && (
              <select
                aria-label="Chọn Business Pipeline"
                value={activePipelineId}
                onChange={e => { setSelectedPipelineId(e.target.value); setSelectedDealIds([]); }}
                className="h-8 rounded-md border bg-background px-2.5 text-xs"
                data-testid="pipeline-switcher"
              >
                {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            {branchesEnabled && (
              <select
                aria-label="Lọc theo Chi nhánh / Cơ sở"
                value={selectedBranchId}
                onChange={e => setSelectedBranchId(e.target.value)}
                className="h-8 rounded-md border bg-background px-2.5 text-xs"
                data-testid="pipeline-branch-filter"
              >
                <option value="">Tất cả chi nhánh / cơ sở</option>
                {branchItems.map(b => <option key={resolveBranchId(b)} value={resolveBranchId(b)}>{b.name}</option>)}
              </select>
            )}
            <select
              aria-label="Lọc theo phân loại trạng thái"
              value={subStatusFilter}
              onChange={e => setSubStatusFilter(e.target.value as 'all' | CrmSubStatusCategory)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
              data-testid="pipeline-substatus-filter"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="active">Đang xử lý</option>
              <option value="delay">Tạm hoãn</option>
              <option value="cancel">Đã hủy</option>
            </select>
            {canManage && (
              <Button type="button" size="sm" variant="outline" disabled={busyId !== null} onClick={() => void seedEducationCatalog()} data-testid="seed-education-catalog-btn">
                <Sparkles className="mr-1.5 size-4" />
                {busyId === 'seed-catalog'
                  ? 'Đang khởi tạo…'
                  : (isEducationWorkspace ? 'Khởi tạo danh mục khóa học mẫu' : 'Khởi tạo danh mục mẫu')}
              </Button>
            )}
            {canIntake && (
              <Button type="button" size="sm" onClick={() => { setActionError(''); setCreateOpen(true); }} data-testid="create-deal-btn">
                <Plus className="mr-1.5 size-4" /> Tạo cơ hội (Deal)
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
              <RefreshCw className="size-4" />
            </Button>
          </div>
        )}
      </div>

      {viewMode === 'workitems' ? (
        <TasksPage board />
      ) : (
        <>
          <PageTitle
            eyebrow={activePipeline?.name ?? profile.data?.templateName ?? 'Quy trình kinh doanh'}
            title={pipelineHeading}
            description="Quản lý tiến độ tư vấn theo quy trình kinh doanh tùy biến. Giai đoạn cơ hội tách biệt hoàn toàn với trạng thái Lead chuẩn."
          />

          {/* Governance boundary: Business Stage ≠ Canonical State (CE-1) */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs text-teal-950" data-testid="ce1-stage-boundary-badge">
            <ShieldAlert className="size-4 shrink-0 text-teal-700" />
            <Badge variant="secondary">Giai đoạn cơ hội</Badge>
            <span>≠</span>
            <Badge variant="outline">Trạng thái Lead chuẩn</Badge>
            <span>Chuyển giai đoạn cơ hội không tự động thay đổi trạng thái Lead và không xác nhận doanh thu thực thu (UNKNOWN).</span>
          </div>

          <PipelineForecastAndBulkBar
            deals={dealItems}
            stages={stages}
            canManage={canManage}
            selectedDealIds={selectedDealIds}
            onClearSelection={() => setSelectedDealIds([])}
            onBulkCompleted={msg => { setNotice(msg); setRevision(v => v + 1); }}
            onError={msg => setActionError(msg)}
          />

          <ErrorNotice message={actionError || deals.error || profile.error} />
          {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <BookOpen className="size-4 text-primary" />
                {isEducationWorkspace ? 'Danh mục khóa học / Sản phẩm' : 'Danh mục sản phẩm / Dịch vụ'} ({catalogItems.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {catalog.loading && !catalogItems.length ? (
                <p className="text-xs text-muted-foreground">Đang tải danh mục…</p>
              ) : catalogItems.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {catalogItems.map(item => (
                    <div key={resolveCatalogId(item)} className="rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                      <p className="font-semibold">{item.name}</p>
                      <p className="mt-0.5 text-muted-foreground">
                        {formatVnd(item.tuitionMinor ?? item.priceMinor)}
                        {item.durationLabel ? ` · ${item.durationLabel}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Chưa có sản phẩm/khóa học trong danh mục. {canManage ? 'Nhấn "Khởi tạo danh mục khóa học mẫu" hoặc áp dụng Starter Kit trong Cài đặt.' : 'Liên hệ Admin/Manager để thiết lập.'}
                </p>
              )}
            </CardContent>
          </Card>

          <div className={`grid items-start gap-4 md:grid-cols-2 ${gridColsClass}`} data-testid="education-kanban-board">
            {stages.map((stage, stageIndex) => {
              const key = resolveStageKey(stage);
              const stageDeals = dealItems.filter(d => d.stageKey === key);
              const nextStage = stages[stageIndex + 1];
              return (
                <section key={key} className="min-w-0 rounded-xl border bg-slate-50/90 p-3" data-testid={`pipeline-stage-${key}`}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {stage.levelCode && (
                        <Badge variant="outline" className="shrink-0 bg-white font-mono text-[10px]" data-testid={`stage-level-code-${key}`}>
                          {stage.levelCode}
                        </Badge>
                      )}
                      <h2 className="truncate text-sm font-semibold">{stage.label}</h2>
                    </div>
                    <Badge variant="secondary">{stageDeals.length}</Badge>
                  </div>
                  {typeof stage.probabilityPct === 'number' && (
                    <p className="mb-2 text-[11px] text-muted-foreground">
                      Trọng số Forecast: {stage.probabilityPct}%{stage.rottingAfterDays ? ` · SLA ${stage.rottingAfterDays}d` : ''}
                    </p>
                  )}
                  <div className="space-y-3">
                    {stageDeals.map(deal => {
                      const id = resolveDealId(deal);
                      const checked = id !== '' && selectedDealIds.includes(id);
                      return (
                        <Card key={id || `${deal.leadId}-${deal.title}`} className="shadow-xs">
                          <CardContent className="space-y-2 p-3.5 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2">
                                {canManage && id && (
                                  <input
                                    type="checkbox"
                                    aria-label={`Chọn cơ hội ${deal.title}`}
                                    checked={checked}
                                    onChange={() => toggleDealSelection(id)}
                                    className="mt-1"
                                  />
                                )}
                                <p className="font-semibold leading-5 text-foreground">{deal.title}</p>
                              </div>
                              <Badge variant="outline" className="shrink-0 text-[10px]">Giai đoạn cơ hội</Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {deal.subStatusCategory && deal.subStatusCategory !== 'active' && (
                                <Badge variant="outline" className={deal.subStatusCategory === 'cancel' ? 'border-red-300 bg-red-50 text-red-900 text-[10px]' : 'border-amber-300 bg-amber-50 text-amber-900 text-[10px]'}>
                                  {deal.subStatusCategory === 'delay' ? 'Tạm hoãn' : 'Đã hủy'}{deal.subStatusReason ? `: ${deal.subStatusReason}` : ''}
                                </Badge>
                              )}
                              {deal.rotting?.isRotting ? (
                                <Badge variant="outline" className="gap-1 border-red-300 bg-red-50 text-[10px] text-red-900">
                                  <Flame className="size-3" /> Quá hạn {deal.rotting.daysInStage} ngày
                                </Badge>
                              ) : deal.rotting?.isWarning ? (
                                <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-[10px] text-amber-900">
                                  <Clock className="size-3" /> Cảnh báo {deal.rotting.daysInStage} ngày
                                </Badge>
                              ) : null}
                              {deal.episodeKind && deal.episodeKind !== 'initial' && (
                                <Badge variant="secondary" className="text-[10px]">
                                  {deal.episodeKind === 'renewal' ? 'Gia hạn' : 'Tái mua'}
                                </Badge>
                              )}
                            </div>
                            <p className="text-muted-foreground">
                              Lead: <strong className="text-foreground">{deal.leadDisplayName ?? deal.leadId}</strong>
                            </p>
                            {deal.ownerUserId && (
                              <p className="text-muted-foreground">
                                Phụ trách: <span className="font-medium text-foreground">{resolveAssigneeDisplayName(deal.ownerUserId, assigneeDirectory, { currentUserId: session.context?.userId })}</span>
                              </p>
                            )}
                            {deal.canonicalLeadStatus && (
                              <div className="flex items-center gap-1.5">
                                <span className="text-muted-foreground">Trạng thái Lead:</span>
                                <StatusBadge value={deal.canonicalLeadStatus} />
                              </div>
                            )}
                            <p className="font-medium text-teal-900">
                              Giá trị dự kiến: {formatVnd(deal.expectedValueMinor)}
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t pt-2">
                              <Link to={`/leads/${encodeURIComponent(deal.leadId)}/show`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                                Mở Lead <ExternalLink className="size-3" />
                              </Link>
                              {canIntake && id && (
                                <div className="flex flex-wrap gap-1">
                                  <Button type="button" size="sm" variant="ghost" className="h-7 px-1.5 text-[11px]" disabled={busyId !== null} onClick={() => setTransitionDialog({ deal, targetStageKey: deal.stageKey })} title="Chuyển tầng / Delay / Cancel">
                                    <ArrowRightLeft className="size-3" />
                                  </Button>
                                  {nextStage && (
                                    <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={busyId !== null} onClick={() => void advanceStage(deal, stage, resolveStageKey(nextStage))} data-testid={`advance-deal-${id}`}>
                                      {nextStage.label} <ArrowRight className="ml-1 size-3" />
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                    {!stageDeals.length && <p className="py-6 text-center text-xs text-muted-foreground">Chưa có cơ hội</p>}
                  </div>
                </section>
              );
            })}
          </div>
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
