import { useState, type FormEvent } from 'react';
import { GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { northStart, useSession, workspaceClassification, type LeadRecord } from '@/providers/north-start';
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
  const { session } = useSession();
  const [leadId, setLeadId] = useState('');
  const [dealTitle, setDealTitle] = useState('');
  const [catalogItemId, setCatalogItemId] = useState('');
  const [stageKey, setStageKey] = useState(() => (stages[0] ? resolveStageKey(stages[0]) : 'inquiry_received'));
  const [expectedValueMinor, setExpectedValueMinor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const leads = useRemote<{ items: LeadRecord[] }>(
    '/v1/pilot/leads?classification=' + workspaceClassification(session) + '&limit=50',
    revision,
  );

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
          ...(catalogItemId ? { catalogItemId } : {}),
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
      <DialogContent className="sm:max-w-lg" data-testid="create-deal-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GraduationCap className="size-4 text-primary" /> Tạo cơ hội mới
          </DialogTitle>
          <DialogDescription>Gắn cơ hội kinh doanh (Deal) với một Lead hiện có. Không thay đổi trạng thái chuẩn CE-1.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => void submit(event)}>
          <ErrorNotice message={error} />
          <div className="grid gap-1.5">
            <Label htmlFor="deal-lead-select">Chọn Lead *</Label>
            {leads.data?.items?.length ? (
              <select id="deal-lead-select" required value={leadId} onChange={e => setLeadId(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
                <option value="">Chọn hồ sơ khách tiềm năng…</option>
                {leads.data.items.map(l => <option key={l.leadId} value={l.leadId}>{l.displayName} ({l.leadId})</option>)}
              </select>
            ) : (
              <Input id="deal-lead-select" required value={leadId} onChange={e => setLeadId(e.target.value)} placeholder="Nhập Lead ID..." />
            )}
          </div>
          {catalogItems.length > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor="deal-course-select">Sản phẩm / Khóa học mục tiêu (tùy chọn)</Label>
              <select id="deal-course-select" value={catalogItemId} onChange={e => handleSelectCourse(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
                <option value="">Không chọn từ danh mục</option>
                {catalogItems.map(item => <option key={resolveCatalogId(item)} value={resolveCatalogId(item)}>{item.name} ({formatVnd(item.tuitionMinor ?? item.priceMinor)})</option>)}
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
              <select id="deal-stage-select" value={stageKey} onChange={e => setStageKey(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
                {stages.map(s => <option key={resolveStageKey(s)} value={resolveStageKey(s)}>{s.levelCode ? `[${s.levelCode}] ` : ''}{s.label}</option>)}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="deal-value-input">Giá trị dự kiến (VND)</Label>
              <Input id="deal-value-input" type="number" min={0} step={100000} value={expectedValueMinor} onChange={e => setExpectedValueMinor(e.target.value)} placeholder="12000000" />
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
