import { useMemo, useState, type FormEvent } from 'react';
import { RefreshCcw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { formatShortCode } from '@/design-system/terminology';
import { northStart } from '@/providers/north-start';
import {
  formatVnd,
  resolveProfilePipelines,
  type CrmBranch,
  type CrmCatalogItem,
  type CrmCustomerRecord,
  type CrmProfileResponse,
  type CrmRepeatPurchaseResult,
} from '@/api/crm-types';

function resolveCustomerId(customer: CrmCustomerRecord): string {
  return customer.customerId ?? customer.id ?? '';
}

function resolveCatalogId(item: CrmCatalogItem): string {
  return item.catalogItemId ?? item.id ?? '';
}

function resolveBranchId(branch: CrmBranch): string {
  return branch.branchId ?? branch.id ?? '';
}

export function RepeatEpisodeDialog({
  customer,
  onClose,
  onCreated,
}: {
  readonly customer: CrmCustomerRecord;
  readonly onClose: () => void;
  readonly onCreated: (result: CrmRepeatPurchaseResult) => void;
}) {
  const customerId = resolveCustomerId(customer);
  const [episodeKind, setEpisodeKind] = useState<'repeat_purchase' | 'renewal'>('repeat_purchase');
  const [productId, setProductId] = useState('');
  const [pipelineId, setPipelineId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [title, setTitle] = useState('');
  const [expectedValueMinor, setExpectedValueMinor] = useState('');
  const [reason, setReason] = useState('');
  const [utterance, setUtterance] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const profile = useRemote<CrmProfileResponse>('/v1/crm/profile', 0);
  const catalog = useRemote<{ items?: CrmCatalogItem[]; catalog?: CrmCatalogItem[] }>('/v1/crm/catalog', 0);
  const branchesEnabled = Boolean(profile.data?.branchesEnabled);
  const branches = useRemote<{ items?: CrmBranch[] }>(branchesEnabled ? '/v1/crm/branches' : null, 0);

  const pipelines = useMemo(() => resolveProfilePipelines(profile.data), [profile.data]);
  const catalogItems = catalog.data?.items ?? catalog.data?.catalog ?? [];
  const branchItems = branches.data?.items ?? [];

  function handleProductChange(id: string) {
    setProductId(id);
    const chosen = catalogItems.find(item => resolveCatalogId(item) === id);
    if (!chosen) return;
    if (!title.trim()) {
      setTitle(`${episodeKind === 'renewal' ? 'Gia hạn' : 'Tái mua'} ${chosen.name} — ${customer.displayName}`);
    }
    const price = chosen.tuitionMinor ?? chosen.priceMinor;
    if (typeof price === 'number' && !expectedValueMinor.trim()) {
      setExpectedValueMinor(String(price));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !customerId) return;
    if (!reason.trim()) {
      setError('Vui lòng nhập lý do khởi tạo cơ hội tái mua / gia hạn.');
      return;
    }
    const parsedVal = expectedValueMinor.trim() ? Number(expectedValueMinor.trim()) : undefined;
    if (expectedValueMinor.trim() && (!Number.isFinite(parsedVal) || (parsedVal ?? -1) < 0)) {
      setError('Giá trị dự kiến phải là số không âm.');
      return;
    }

    const ticket = northStart.generation;
    setBusy(true);
    setError('');
    try {
      const result = await northStart.request<CrmRepeatPurchaseResult>(
        `/v1/crm/customers/${encodeURIComponent(customerId)}/repeat-episode`,
        {
          method: 'POST',
          body: JSON.stringify({
            episodeKind,
            ...(productId ? { productId } : {}),
            ...(pipelineId ? { pipelineId } : {}),
            ...(branchesEnabled && branchId ? { branchId } : {}),
            ...(title.trim() ? { title: title.trim() } : {}),
            ...(parsedVal !== undefined ? { expectedValueMinor: Math.round(parsedVal) } : {}),
            reason: reason.trim(),
            ...(utterance.trim() ? { utterance: utterance.trim() } : {}),
          }),
          redirectOnForbidden: false,
        },
      );
      if (ticket !== northStart.generation) return;
      const resolvedLeadId = result.newLeadId ?? result.leadId;
      const resolvedDealId = result.newDeal?.id ?? result.newDeal?.dealId ?? result.dealId ?? null;
      onCreated({
        ...result,
        ...(resolvedLeadId ? { newLeadId: resolvedLeadId, leadId: resolvedLeadId } : {}),
        ...(resolvedDealId ? { dealId: resolvedDealId } : {}),
      });
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setError(cause?.message || 'Không thể khởi tạo cơ hội tái mua / gia hạn.');
    } finally {
      if (ticket === northStart.generation) setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-xl" data-testid="repeat-episode-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RefreshCcw className="size-4 text-primary" /> Tạo cơ hội tái mua / gia hạn
          </DialogTitle>
          <DialogDescription>
            Khách hàng 360: <strong>{customer.displayName}</strong> <span className="font-mono text-xs">{formatShortCode(customerId)}</span>
          </DialogDescription>
        </DialogHeader>

        {/* Canonical safeguards: I-01 Customer ≠ Lead, I-06 No Auto-Merge, I-07 Stable Lead ID */}
        <div className="flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-950" data-testid="repeat-episode-invariant-notice">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-teal-700" aria-hidden="true" />
          <p className="leading-5">
            Thao tác này tạo một <strong>Lead &amp; Cơ hội hoàn toàn mới</strong> liên kết có kiểm toán tới Khách hàng 360 — không ghi đè lịch sử mua cũ và không tự động gộp hồ sơ.
          </p>
        </div>

        <form className="space-y-3" onSubmit={event => void submit(event)}>
          <ErrorNotice message={error} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="repeat-episode-kind">Loại cơ hội *</Label>
              <select
                id="repeat-episode-kind"
                value={episodeKind}
                onChange={e => setEpisodeKind(e.target.value as 'repeat_purchase' | 'renewal')}
                className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
              >
                <option value="repeat_purchase">Tái mua / Đăng ký mới</option>
                <option value="renewal">Gia hạn / Lộ trình tiếp theo</option>
              </select>
            </div>

            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="repeat-episode-value">Giá trị dự kiến (VND)</Label>
              <Input
                id="repeat-episode-value"
                type="number"
                min={0}
                step={100000}
                value={expectedValueMinor}
                onChange={e => setExpectedValueMinor(e.target.value)}
                placeholder="15000000"
                className="w-full min-w-0"
              />
              {expectedValueMinor.trim() !== '' && Number.isFinite(Number(expectedValueMinor)) && Number(expectedValueMinor) >= 0 && (
                <p className="text-[11px] font-medium text-teal-800">{formatVnd(Number(expectedValueMinor))}</p>
              )}
            </div>
          </div>

          {catalogItems.length > 0 && (
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="repeat-episode-product">Sản phẩm / Khóa học (tùy chọn)</Label>
              <select
                id="repeat-episode-product"
                value={productId}
                onChange={e => handleProductChange(e.target.value)}
                className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">Chọn từ danh mục…</option>
                {catalogItems.map(item => (
                  <option key={resolveCatalogId(item)} value={resolveCatalogId(item)}>
                    {item.name} ({formatVnd(item.tuitionMinor ?? item.priceMinor)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {pipelines.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="repeat-episode-pipeline">Business Pipeline</Label>
              <select
                id="repeat-episode-pipeline"
                value={pipelineId}
                onChange={e => setPipelineId(e.target.value)}
                className="h-10 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">Pipeline mặc định</option>
                {pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}

          {branchesEnabled && branchItems.length > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor="repeat-episode-branch">Chi nhánh / Cơ sở</Label>
              <select
                id="repeat-episode-branch"
                value={branchId}
                onChange={e => setBranchId(e.target.value)}
                className="h-10 rounded-md border bg-background px-3 text-sm"
              >
                <option value="">Không chọn chi nhánh cụ thể</option>
                {branchItems.map(b => <option key={resolveBranchId(b)} value={resolveBranchId(b)}>{b.name}</option>)}
              </select>
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="repeat-episode-title">Tiêu đề cơ hội mới (tùy chọn)</Label>
            <Input
              id="repeat-episode-title"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder={`VD: ${episodeKind === 'renewal' ? 'Gia hạn' : 'Tái mua'} lộ trình tiếp theo — ${customer.displayName}`}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="repeat-episode-reason">Lý do &amp; bằng chứng kiểm toán *</Label>
            <Input
              id="repeat-episode-reason"
              required
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="VD: Học viên hoàn thành IELTS 5.5, đăng ký lộ trình 6.5 kỳ tới"
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="repeat-episode-utterance">Ghi nhận nhu cầu khách hàng (tùy chọn)</Label>
            <Input
              id="repeat-episode-utterance"
              value={utterance}
              onChange={e => setUtterance(e.target.value)}
              placeholder="VD: Phụ huynh nhắn Zalo hỏi lịch khai giảng tháng sau"
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Đóng</Button>
            <Button type="submit" disabled={busy} data-testid="repeat-episode-submit-btn">
              {busy ? 'Đang khởi tạo…' : 'Tạo cơ hội mới'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
