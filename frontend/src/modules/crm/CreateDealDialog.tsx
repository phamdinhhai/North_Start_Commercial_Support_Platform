import { useState, type FormEvent } from 'react';
import { GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice } from '@/app/shared';
import { SearchableLeadPicker } from '@/design-system/EntityPicker';
import { formatStageLabel } from '@/design-system/terminology';
import { northStart } from '@/providers/north-start';
import {
  formatVnd,
  type CrmCatalogItem,
  type CrmPipelineStage,
} from '@/api/crm-types';

function resolveStageKey(stage: CrmPipelineStage): string {
  return stage.stageKey ?? stage.key;
}

function resolveCatalogId(item: CrmCatalogItem): string {
  return item.catalogItemId ?? item.id ?? item.name;
}

export function CreateDealDialog({
  stages,
  catalogItems,
  activePipelineId,
  branchesEnabled,
  selectedBranchId,
  revision,
  onClose,
  onCreated,
}: {
  readonly stages: readonly CrmPipelineStage[];
  readonly catalogItems: readonly CrmCatalogItem[];
  readonly activePipelineId: string;
  readonly branchesEnabled: boolean;
  readonly selectedBranchId: string;
  readonly revision: number;
  readonly onClose: () => void;
  readonly onCreated: (message: string) => void;
}) {
  const [leadId, setLeadId] = useState('');
  const [dealTitle, setDealTitle] = useState('');
  const [catalogItemId, setCatalogItemId] = useState('');
  const [stageKey, setStageKey] = useState(() => (stages[0] ? resolveStageKey(stages[0]) : 'inquiry_received'));
  const [expectedValueMinor, setExpectedValueMinor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  void revision;

  function handleSelectCourse(id: string) {
    setCatalogItemId(id);
    const chosen = catalogItems.find(item => resolveCatalogId(item) === id);
    if (!chosen) return;
    if (!dealTitle.trim()) setDealTitle(`Đăng ký ${chosen.name}`);
    const tuition = chosen.tuitionMinor ?? chosen.priceMinor;
    if (typeof tuition === 'number' && !expectedValueMinor.trim()) setExpectedValueMinor(String(tuition));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!leadId.trim() || !dealTitle.trim()) {
      setError('Cần chọn Lead và nhập tiêu đề cơ hội.');
      return;
    }
    const parsedVal = expectedValueMinor.trim() ? Number(expectedValueMinor.trim()) : undefined;
    if (expectedValueMinor.trim() && (!Number.isFinite(parsedVal) || (parsedVal ?? -1) < 0)) {
      setError('Giá trị dự kiến phải là số không âm.');
      return;
    }
    const chosenStage = stageKey || (stages[0] ? resolveStageKey(stages[0]) : 'inquiry_received');
    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      await northStart.request('/v1/crm/deals', {
        method: 'POST',
        body: JSON.stringify({
          leadId: leadId.trim(),
          title: dealTitle.trim(),
          stageKey: chosenStage,
          currency: 'VND',
          ...(activePipelineId ? { pipelineId: activePipelineId } : {}),
          ...(branchesEnabled && selectedBranchId ? { branchId: selectedBranchId } : {}),
          ...(catalogItemId ? { productId: catalogItemId } : {}),
          ...(parsedVal !== undefined ? { expectedValueMinor: Math.round(parsedVal) } : {}),
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      onCreated('Đã tạo cơ hội mới trên Business Pipeline.');
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể tạo cơ hội.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-xl" data-testid="create-deal-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GraduationCap className="size-4 text-primary" /> Tạo cơ hội mới
          </DialogTitle>
          <DialogDescription>Gắn cơ hội kinh doanh với một hồ sơ khách tiềm năng trong phạm vi quyền của bạn.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => void submit(event)}>
          <ErrorNotice message={error} />
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="deal-lead-select">Chọn hồ sơ khách tiềm năng (Lead) *</Label>
            <SearchableLeadPicker
              id="deal-lead-select"
              value={leadId}
              onChange={setLeadId}
              onSelectLead={lead => { if (!dealTitle.trim()) setDealTitle(`Cơ hội tư vấn — ${lead.displayName}`); }}
              testId="deal-lead-picker"
            />
          </div>
          {catalogItems.length > 0 && (
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="deal-course-select">Sản phẩm / Khóa học mục tiêu (tùy chọn)</Label>
              <select id="deal-course-select" value={catalogItemId} onChange={e => handleSelectCourse(e.target.value)} className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm">
                <option value="">Không chọn từ danh mục</option>
                {catalogItems.map(item => <option key={resolveCatalogId(item)} value={resolveCatalogId(item)}>{item.name} ({formatVnd(item.tuitionMinor ?? item.priceMinor)})</option>)}
              </select>
            </div>
          )}
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="deal-title-input">Tên cơ hội *</Label>
            <Input id="deal-title-input" required value={dealTitle} onChange={e => setDealTitle(e.target.value)} placeholder="VD: Khóa IELTS 6.5 kỳ Thu" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="deal-stage-select">Giai đoạn khởi tạo</Label>
              <select id="deal-stage-select" value={stageKey} onChange={e => setStageKey(e.target.value)} className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm">
                {stages.map(s => <option key={resolveStageKey(s)} value={resolveStageKey(s)}>{s.levelCode ? `[${s.levelCode}] ` : ''}{formatStageLabel(s.label ?? resolveStageKey(s))}</option>)}
              </select>
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="deal-value-input">Giá trị dự kiến (VND)</Label>
              <Input id="deal-value-input" type="number" min={0} step={100000} value={expectedValueMinor} onChange={e => setExpectedValueMinor(e.target.value)} placeholder="12000000" className="w-full min-w-0" />
              {expectedValueMinor.trim() !== '' && Number.isFinite(Number(expectedValueMinor)) && Number(expectedValueMinor) >= 0 && (
                <p className="text-[11px] font-medium text-teal-800">{formatVnd(Number(expectedValueMinor))}</p>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Đóng</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Đang tạo…' : 'Tạo cơ hội'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
