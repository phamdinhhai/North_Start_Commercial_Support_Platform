import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, BookOpen, ExternalLink, GraduationCap, KanbanSquare, ListChecks, Plus, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, PageTitle, StatusBadge, useRemote } from '@/app/shared';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
import {
  DEFAULT_EDUCATION_STAGES,
  formatVnd,
  type CrmCatalogItem,
  type CrmDealRecord,
  type CrmPipelineStage,
  type CrmProfileResponse,
} from '@/api/crm-types';
import { TasksPage } from '@/modules/tasks/TasksPage';

function resolveStageKey(stage: CrmPipelineStage): string {
  return stage.stageKey ?? stage.key;
}

function resolveDealId(deal: CrmDealRecord): string {
  return deal.dealId ?? deal.id ?? '';
}

function resolveCatalogId(item: CrmCatalogItem): string {
  return item.catalogItemId ?? item.id ?? item.name;
}

export function EducationPipelinePage() {
  const { session, generation } = useSession();
  const canIntake = NorthStartPermissionProvider.canIntake(session);
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [viewMode, setViewMode] = useState<'crm' | 'workitems'>('crm');
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [leadId, setLeadId] = useState('');
  const [dealTitle, setDealTitle] = useState('');
  const [catalogItemId, setCatalogItemId] = useState('');
  const [stageKey, setStageKey] = useState('inquiry');
  const [expectedValueMinor, setExpectedValueMinor] = useState('');

  useEffect(() => {
    setNotice('');
    setActionError('');
    setBusyId(null);
    setCreateOpen(false);
  }, [generation]);

  const crmActive = viewMode === 'crm';
  const profile = useRemote<CrmProfileResponse>(crmActive ? '/v1/crm/profile' : null, revision);
  const deals = useRemote<{ items?: CrmDealRecord[]; deals?: CrmDealRecord[] }>(crmActive ? '/v1/crm/deals' : null, revision);
  const catalog = useRemote<{ items?: CrmCatalogItem[]; catalog?: CrmCatalogItem[] }>(crmActive ? '/v1/crm/catalog' : null, revision);
  const leads = useRemote<{ items: LeadRecord[] }>(
    createOpen ? '/v1/pilot/leads?classification=' + workspaceClassification(session) + '&limit=50' : null,
    revision,
  );

  const stages = (profile.data?.stages?.length ? profile.data.stages : DEFAULT_EDUCATION_STAGES).slice(0, 8);
  const dealItems = deals.data?.items ?? deals.data?.deals ?? [];
  const catalogItems = catalog.data?.items ?? catalog.data?.catalog ?? [];

  async function seedEducationCatalog() {
    if (busyId || !canManage) return;
    const ticket = northStart.generation;
    setBusyId('seed-catalog');
    setActionError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/catalog/seed-education', {
        method: 'POST',
        body: '{}',
        redirectOnForbidden: false,
      });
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

  async function advanceStage(deal: CrmDealRecord, nextStageKey: string) {
    const dealId = resolveDealId(deal);
    if (!dealId || !nextStageKey || nextStageKey === deal.stageKey || busyId) return;
    const ticket = northStart.generation;
    setBusyId(dealId);
    setActionError('');
    setNotice('');
    try {
      await northStart.request(`/v1/crm/deals/${encodeURIComponent(dealId)}/stage`, {
        method: 'POST',
        body: JSON.stringify({
          stageKey: nextStageKey,
          reason: `Chuyển giai đoạn kinh doanh sang ${nextStageKey} trên bảng Tuyển sinh`,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setNotice(`Đã chuyển cơ hội "${deal.title}" sang giai đoạn ${nextStageKey}. Trạng thái chuẩn CE-1 của Lead không bị thay đổi tự động.`);
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setActionError(cause?.status === 403
        ? 'Bạn không có quyền cập nhật giai đoạn cơ hội này.'
        : cause?.message || 'Không thể cập nhật giai đoạn cơ hội.');
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  async function createDeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyId || !canIntake) return;
    if (!leadId.trim() || !dealTitle.trim()) {
      setActionError('Cần chọn Lead và nhập tiêu đề cơ hội tuyển sinh.');
      return;
    }
    const parsedVal = expectedValueMinor.trim() ? Number(expectedValueMinor.trim()) : undefined;
    if (expectedValueMinor.trim() && (!Number.isFinite(parsedVal) || (parsedVal ?? -1) < 0)) {
      setActionError('Học phí dự kiến phải là số không âm.');
      return;
    }
    const ticket = northStart.generation;
    setBusyId('create-deal');
    setActionError('');
    try {
      await northStart.request('/v1/crm/deals', {
        method: 'POST',
        body: JSON.stringify({
          leadId: leadId.trim(),
          title: dealTitle.trim(),
          stageKey,
          currency: 'VND',
          ...(catalogItemId ? { catalogItemId } : {}),
          ...(parsedVal !== undefined ? { expectedValueMinor: Math.round(parsedVal) } : {}),
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setCreateOpen(false);
      setLeadId('');
      setDealTitle('');
      setCatalogItemId('');
      setExpectedValueMinor('');
      setNotice('Đã tạo cơ hội tuyển sinh mới trên Pipeline Giáo dục.');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setActionError(cause?.message || 'Không thể tạo cơ hội tuyển sinh.');
    } finally {
      if (ticket === northStart.generation) setBusyId(null);
    }
  }

  function handleSelectCourse(id: string) {
    setCatalogItemId(id);
    const chosen = catalogItems.find(item => resolveCatalogId(item) === id);
    if (!chosen) return;
    if (!dealTitle.trim()) setDealTitle(`Đăng ký ${chosen.name}`);
    const tuition = chosen.tuitionMinor ?? chosen.priceMinor;
    if (typeof tuition === 'number' && !expectedValueMinor.trim()) {
      setExpectedValueMinor(String(tuition));
    }
  }

  return (
    <div className="space-y-5" data-testid="education-pipeline-page">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 p-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Chế độ xem Tiến độ bán hàng">
          <Button
            type="button"
            size="sm"
            variant={viewMode === 'crm' ? 'default' : 'outline'}
            aria-pressed={viewMode === 'crm'}
            onClick={() => setViewMode('crm')}
            data-testid="pipeline-mode-crm"
          >
            <KanbanSquare className="mr-1.5 size-4" /> Pipeline Tuyển sinh & Cơ hội (Native CRM)
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewMode === 'workitems' ? 'default' : 'outline'}
            aria-pressed={viewMode === 'workitems'}
            onClick={() => setViewMode('workitems')}
            data-testid="pipeline-mode-workitems"
          >
            <ListChecks className="mr-1.5 size-4" /> Bảng trạng thái Công việc (WorkItems)
          </Button>
        </div>
        {crmActive && (
          <div className="flex flex-wrap gap-2">
            {canManage && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyId !== null}
                onClick={() => void seedEducationCatalog()}
                data-testid="seed-education-catalog-btn"
              >
                <Sparkles className="mr-1.5 size-4" />
                {busyId === 'seed-catalog' ? 'Đang khởi tạo…' : 'Khởi tạo danh mục khóa học mẫu'}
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
            eyebrow={`Native CRM · ${profile.data?.templateName ?? 'Giáo dục & Đào tạo (6 giai đoạn)'}`}
            title="Pipeline Tuyển sinh & Cơ hội"
            description="Quản lý tiến độ tư vấn học viên từ Tiếp nhận đến Ghi danh. Giai đoạn cơ hội (Business Stage) tách biệt hoàn toàn với trạng thái chuẩn CE-1 của Lead."
          />

          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs text-teal-950"
            data-testid="ce1-stage-boundary-badge"
          >
            <ShieldAlert className="size-4 shrink-0 text-teal-700" />
            <Badge variant="secondary">Business Stage (Native CRM)</Badge>
            <span>≠</span>
            <Badge variant="outline">Canonical State (CE-1)</Badge>
            <span>Chuyển giai đoạn Deal không tự động thay đổi trạng thái Lead chuẩn (CE-1) và không xác nhận doanh thu thực thu (UNKNOWN).</span>
          </div>

          <ErrorNotice message={actionError || deals.error || profile.error} />
          {notice && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <BookOpen className="size-4 text-primary" />
                Danh mục khóa học / Chương trình đào tạo ({catalogItems.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {catalog.loading && !catalogItems.length ? (
                <p className="text-xs text-muted-foreground">Đang tải danh mục khóa học…</p>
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
                  Chưa có khóa học trong danh mục. {canManage ? 'Nhấn "Khởi tạo danh mục khóa học mẫu" để tạo nhanh gói khóa học mẫu.' : 'Liên hệ Admin/Manager để thiết lập danh mục khóa học.'}
                </p>
              )}
            </CardContent>
          </Card>

          <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6" data-testid="education-kanban-board">
            {stages.map((stage, stageIndex) => {
              const key = resolveStageKey(stage);
              const stageDeals = dealItems.filter(d => d.stageKey === key);
              const nextStage = stages[stageIndex + 1];
              return (
                <section key={key} className="min-w-0 rounded-xl border bg-slate-50/90 p-3" data-testid={`pipeline-stage-${key}`}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="truncate text-sm font-semibold">{stage.label}</h2>
                    <Badge variant="secondary">{stageDeals.length}</Badge>
                  </div>
                  <div className="space-y-3">
                    {stageDeals.map(deal => {
                      const id = resolveDealId(deal);
                      return (
                        <Card key={id || `${deal.leadId}-${deal.title}`} className="shadow-xs">
                          <CardContent className="space-y-2.5 p-3.5 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold leading-5 text-foreground">{deal.title}</p>
                              <Badge variant="outline" className="shrink-0 text-[10px]">Business Stage</Badge>
                            </div>
                            <p className="text-muted-foreground">
                              Học viên / Lead: <strong className="text-foreground">{deal.leadDisplayName ?? deal.leadId}</strong>
                            </p>
                            {deal.canonicalLeadStatus && (
                              <div className="flex items-center gap-1.5">
                                <span className="text-muted-foreground">CE-1:</span>
                                <StatusBadge value={deal.canonicalLeadStatus} />
                              </div>
                            )}
                            <p className="font-medium text-teal-900">
                              Học phí dự kiến: {formatVnd(deal.expectedValueMinor)}
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t pt-2">
                              <Link
                                to={`/leads/${encodeURIComponent(deal.leadId)}/show`}
                                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                              >
                                Mở Lead <ExternalLink className="size-3" />
                              </Link>
                              {canIntake && nextStage && id && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px]"
                                  disabled={busyId !== null}
                                  onClick={() => void advanceStage(deal, resolveStageKey(nextStage))}
                                  data-testid={`advance-deal-${id}`}
                                >
                                  {nextStage.label} <ArrowRight className="ml-1 size-3" />
                                </Button>
                              )}
                            </div>
                          </CardContent>
                        </Card>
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
        </>
      )}

      {createOpen && (
        <Dialog open onOpenChange={open => { if (!open && !busyId) setCreateOpen(false); }}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" /> Tạo cơ hội tuyển sinh mới
              </DialogTitle>
              <DialogDescription>
                Gắn cơ hội kinh doanh (Deal) với một Lead hiện có. Không thay đổi trạng thái chuẩn CE-1.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={event => void createDeal(event)}>
              <ErrorNotice message={actionError} />
              <div className="grid gap-1.5">
                <Label htmlFor="deal-lead-select">Chọn Lead *</Label>
                {leads.data?.items?.length ? (
                  <select
                    id="deal-lead-select"
                    required
                    value={leadId}
                    onChange={e => setLeadId(e.target.value)}
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                  >
                    <option value="">Chọn hồ sơ khách tiềm năng…</option>
                    {leads.data.items.map(l => (
                      <option key={l.leadId} value={l.leadId}>{l.displayName} ({l.leadId})</option>
                    ))}
                  </select>
                ) : (
                  <Input id="deal-lead-select" required value={leadId} onChange={e => setLeadId(e.target.value)} placeholder="Nhập Lead ID..." />
                )}
              </div>
              {catalogItems.length > 0 && (
                <div className="grid gap-1.5">
                  <Label htmlFor="deal-course-select">Khóa học mục tiêu (tùy chọn)</Label>
                  <select
                    id="deal-course-select"
                    value={catalogItemId}
                    onChange={e => handleSelectCourse(e.target.value)}
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                  >
                    <option value="">Không chọn từ danh mục</option>
                    {catalogItems.map(item => (
                      <option key={resolveCatalogId(item)} value={resolveCatalogId(item)}>
                        {item.name} ({formatVnd(item.tuitionMinor ?? item.priceMinor)})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="deal-title-input">Tên cơ hội *</Label>
                <Input id="deal-title-input" required value={dealTitle} onChange={e => setDealTitle(e.target.value)} placeholder="VD: Khóa IELTS 6.5 kỳ Thu" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="deal-stage-select">Giai đoạn khởi tạo</Label>
                  <select
                    id="deal-stage-select"
                    value={stageKey}
                    onChange={e => setStageKey(e.target.value)}
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                  >
                    {stages.map(s => <option key={resolveStageKey(s)} value={resolveStageKey(s)}>{s.label}</option>)}
                  </select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="deal-value-input">Học phí dự kiến (VND)</Label>
                  <Input id="deal-value-input" type="number" min={0} step={100000} value={expectedValueMinor} onChange={e => setExpectedValueMinor(e.target.value)} placeholder="12000000" />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t pt-3">
                <Button type="button" variant="outline" disabled={busyId !== null} onClick={() => setCreateOpen(false)}>Đóng</Button>
                <Button type="submit" disabled={busyId !== null}>{busyId === 'create-deal' ? 'Đang tạo…' : 'Tạo cơ hội'}</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
