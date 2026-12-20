import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Package, Pencil, Plus, RefreshCw, Search, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorNotice, useRemote } from '@/app/shared';
import { CompactToolbar, PageHeader, StatusChip } from '@/design-system/components';
import { northStart, NorthStartPermissionProvider, useSession } from '@/providers/north-start';
import { formatVnd, type CrmCatalogItem, type CrmProfileResponse } from '@/api/crm-types';
import { formatMoneyMinor } from '@/api/w4-types';
import { isEducationProfile } from './assignee-display';

const CODE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const CURRENCIES = ['VND', 'USD', 'EUR', 'SGD'] as const;
const CATEGORY_SUGGESTIONS = ['course', 'service', 'product', 'package', 'consultation'] as const;
const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  course: 'Khóa học', service: 'Dịch vụ', product: 'Sản phẩm', package: 'Gói combo', consultation: 'Tư vấn',
};

const resolveItemKey = (item: CrmCatalogItem) => item.catalogItemId ?? item.id ?? item.code ?? item.name;
const resolvePriceMinor = (item: CrmCatalogItem) =>
  typeof item.priceMinor === 'number' && Number.isFinite(item.priceMinor)
    ? item.priceMinor
    : typeof item.tuitionMinor === 'number' && Number.isFinite(item.tuitionMinor) ? item.tuitionMinor : null;
const formatPriceMinorAmount = (minor: number, currency?: string) => {
  const cur = (currency ?? 'VND').trim().toUpperCase() || 'VND';
  return cur === 'VND' ? formatVnd(minor) : formatMoneyMinor(minor, cur);
};
const formatCatalogPrice = (item: CrmCatalogItem) => {
  const minor = resolvePriceMinor(item);
  if (minor === null) return 'Chưa có giá';
  return formatPriceMinorAmount(minor, item.currency);
};
const formatCategoryLabel = (cat?: string) => {
  const trimmed = (cat ?? '').trim();
  return trimmed ? (CATEGORY_LABELS[trimmed.toLowerCase()] ?? trimmed) : 'Chưa phân nhóm';
};

export function ProductCatalogPage() {
  const { session, generation } = useSession();
  const canManage = NorthStartPermissionProvider.canManage(session);

  const [revision, setRevision] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState<'save' | 'seed' | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('service');
  const [priceMinorInput, setPriceMinorInput] = useState('');
  const [currency, setCurrency] = useState('VND');
  const [durationLabel, setDurationLabel] = useState('');
  const [active, setActive] = useState(true);
  const [dialogError, setDialogError] = useState('');
  const [history, setHistory] = useState<any[] | null>(null);
  const [historyName, setHistoryName] = useState('');
  const historyRequestSeq = useRef(0);

  useEffect(() => {
    historyRequestSeq.current += 1;
    setNotice('');
    setActionError('');
    setDialogOpen(false);
    setDialogError('');
    setHistory(null);
    setHistoryName('');
    setBusy(null);
  }, [generation]);

  const profile = useRemote<CrmProfileResponse>('/v1/crm/profile', revision);
  const catalog = useRemote<{ items?: CrmCatalogItem[]; catalog?: CrmCatalogItem[] }>('/v1/crm/catalog', revision);

  const isEducation = isEducationProfile(profile.data);
  const items = useMemo(() => catalog.data?.items ?? catalog.data?.catalog ?? [], [catalog.data]);
  const categories = useMemo(
    () => [...new Set(items.map(item => (item.category ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [items],
  );
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter(item => {
      if (categoryFilter !== 'all' && (item.category ?? '').trim() !== categoryFilter) return false;
      if (statusFilter === 'active' && item.active === false) return false;
      if (statusFilter === 'inactive' && item.active !== false) return false;
      if (!q) return true;
      return `${item.code ?? ''} ${item.name} ${item.category ?? ''} ${item.durationLabel ?? ''}`.toLowerCase().includes(q);
    });
  }, [items, searchQuery, categoryFilter, statusFilter]);

  function openDialog(item?: CrmCatalogItem) {
    const itemCode = (item?.code ?? '').trim();
    const minor = item ? resolvePriceMinor(item) : null;
    setEditingCode(item ? (itemCode || null) : null);
    setCode(itemCode);
    setName(item?.name ?? '');
    setCategory((item?.category ?? '').trim() || (isEducation ? 'course' : 'service'));
    setPriceMinorInput(item ? String(minor ?? 0) : '');
    setCurrency((item?.currency ?? 'VND').trim().toUpperCase() || 'VND');
    setDurationLabel(item?.durationLabel ?? '');
    setActive(item ? item.active !== false : true);
    setDialogError('');
    setDialogOpen(true);
  }

  async function submitCatalogItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canManage) return;
    const normalizedCode = code.trim().toUpperCase();
    const trimmedName = name.trim();
    const trimmedCategory = category.trim() || (isEducation ? 'course' : 'service');
    const parsedPrice = Number(priceMinorInput);
    const normalizedCurrency = currency.trim().toUpperCase() || 'VND';
    const trimmedDuration = durationLabel.trim();

    if (!CODE_RE.test(normalizedCode)) return setDialogError('Mã sản phẩm chỉ gồm chữ, số, dấu (-) hoặc (_), bắt đầu bằng chữ hoặc số.');
    if (!trimmedName) return setDialogError('Vui lòng nhập tên sản phẩm hoặc dịch vụ.');
    if (!Number.isSafeInteger(parsedPrice) || parsedPrice < 0) return setDialogError('Giá niêm yết phải là số nguyên không âm.');

    const ticket = northStart.generation;
    setBusy('save');
    setDialogError('');
    setActionError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/catalog', {
        method: 'POST',
        body: JSON.stringify({
          code: normalizedCode,
          name: trimmedName,
          category: trimmedCategory,
          priceMinor: parsedPrice,
          currency: normalizedCurrency,
          durationLabel: trimmedDuration || null,
          active,
        }),
        redirectOnForbidden: false,
      });
      if (ticket !== northStart.generation) return;
      setDialogOpen(false);
      setNotice(
        editingCode
          ? `Đã cập nhật danh mục "${trimmedName}" (${normalizedCode}).`
          : `Đã thêm "${trimmedName}" (${normalizedCode}) vào danh mục Sản phẩm & Dịch vụ.`,
      );
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setDialogError(
        cause?.status === 403
          ? 'Chỉ Quản trị viên hoặc Quản lý mới có quyền thêm hoặc cập nhật danh mục.'
          : cause?.message || 'Không thể lưu mục danh mục.',
      );
    } finally {
      if (ticket === northStart.generation) setBusy(null);
    }
  }

  async function seedEducationCatalog() {
    if (busy || !canManage) return;
    const ticket = northStart.generation;
    setBusy('seed');
    setActionError('');
    setNotice('');
    try {
      await northStart.request('/v1/crm/catalog/seed-education', { method: 'POST', body: '{}', redirectOnForbidden: false });
      if (ticket !== northStart.generation) return;
      setNotice('Đã khởi tạo danh mục khóa học mẫu cho không gian làm việc.');
      setRevision(v => v + 1);
    } catch (cause: any) {
      if (ticket !== northStart.generation) return;
      setActionError(
        cause?.status === 403
          ? 'Chỉ Quản trị viên hoặc Quản lý mới được khởi tạo danh mục mẫu.'
          : cause?.message || 'Không thể khởi tạo danh mục mẫu.',
      );
    } finally {
      if (ticket === northStart.generation) setBusy(null);
    }
  }

  async function showPriceHistory(item: CrmCatalogItem) {
    const id = item.catalogItemId ?? item.id;
    if (!id) return;
    const ticket = northStart.generation;
    const requestSeq = ++historyRequestSeq.current;
    try {
      const result = await northStart.request<{ items?: any[] }>(
        `/v1/crm/catalog/${encodeURIComponent(id)}/price-history`,
        { method: 'GET' },
      );
      if (ticket !== northStart.generation || requestSeq !== historyRequestSeq.current) return;
      setHistory(result.items ?? []);
      setHistoryName(item.name);
    } catch (cause: any) {
      if (ticket !== northStart.generation || requestSeq !== historyRequestSeq.current) return;
      setActionError(cause?.message || 'Không thể tải lịch sử giá.');
    }
  }

  return (
    <div className="min-w-0 max-w-full space-y-4" data-testid="product-catalog-page">
      <PageHeader
        title="Sản phẩm & Dịch vụ"
        description="Quản lý danh mục sản phẩm, khóa học và gói dịch vụ dùng chung cho tư vấn và đơn hàng."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <Button type="button" size="sm" onClick={() => openDialog()} data-testid="add-catalog-item-btn">
                <Plus className="mr-1.5 size-4" aria-hidden="true" /> Thêm sản phẩm / dịch vụ
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => setRevision(v => v + 1)}>
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" /> Làm mới
            </Button>
          </div>
        }
      />

      {!canManage && (
        <p className="text-xs text-muted-foreground" data-testid="catalog-readonly-notice">
          Bạn đang xem danh mục ở chế độ chỉ đọc. Liên hệ Quản lý hoặc Quản trị viên để thêm hoặc chỉnh sửa sản phẩm và dịch vụ.
        </p>
      )}

      <ErrorNotice message={actionError || catalog.error} />
      <div aria-live="polite" aria-atomic="true">
        {notice && (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
            {notice}
          </p>
        )}
      </div>

      <CompactToolbar ariaLabel="Tìm kiếm và lọc danh mục sản phẩm">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              aria-label="Tìm theo mã, tên hoặc nhóm sản phẩm"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Tìm theo mã, tên, thời lượng…"
              className="h-8 pl-8 text-xs"
              data-testid="catalog-search-input"
            />
          </div>
          <select
            aria-label="Lọc theo nhóm sản phẩm"
            value={categoryFilter}
            onChange={e => setCategoryFilter(e.target.value)}
            className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
            data-testid="catalog-category-filter"
          >
            <option value="all">Tất cả nhóm ({items.length})</option>
            {categories.map(cat => <option key={cat} value={cat}>{formatCategoryLabel(cat)}</option>)}
          </select>
          <select
            aria-label="Lọc theo trạng thái sản phẩm"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            className="h-8 rounded-md border border-border bg-background px-2.5 text-xs"
            data-testid="catalog-status-filter"
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang áp dụng</option>
            <option value="inactive">Tạm ngưng</option>
          </select>
        </div>
        <Badge variant="outline" className="tabular-nums">{filteredItems.length} / {items.length} mục</Badge>
      </CompactToolbar>

      <Card>
        <CardContent className="p-0">
          {catalog.loading && items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">Đang tải danh mục sản phẩm &amp; dịch vụ…</p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center" data-testid="catalog-empty-state">
              <div className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
                <Package className="size-5" aria-hidden="true" />
              </div>
              <div className="max-w-md space-y-1">
                <h2 className="text-sm font-semibold text-foreground">Chưa có sản phẩm hoặc dịch vụ nào</h2>
                <p className="text-xs leading-5 text-muted-foreground">
                  {canManage
                    ? 'Tạo mục đầu tiên để đội ngũ tư vấn gắn sản phẩm vào cơ hội và đơn hàng thống nhất.'
                    : 'Quản lý hoặc Quản trị viên chưa thiết lập danh mục cho không gian làm việc này.'}
                </p>
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button type="button" size="sm" onClick={() => openDialog()}>
                    <Plus className="mr-1.5 size-4" aria-hidden="true" /> Thêm sản phẩm / dịch vụ
                  </Button>
                  {isEducation && (
                    <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void seedEducationCatalog()} data-testid="catalog-seed-education-btn">
                      <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                      {busy === 'seed' ? 'Đang khởi tạo…' : 'Khởi tạo danh mục khóa học mẫu'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
              <p className="text-sm font-medium text-foreground">Không tìm thấy mục phù hợp</p>
              <p className="text-xs text-muted-foreground">Thử từ khóa khác hoặc đặt lại bộ lọc nhóm.</p>
              <Button type="button" size="sm" variant="outline" onClick={() => { setSearchQuery(''); setCategoryFilter('all'); setStatusFilter('all'); }}>
                Xóa bộ lọc
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" aria-label="Danh sách sản phẩm và dịch vụ" data-testid="catalog-table">
                <thead>
                  <tr className="border-b bg-muted/30 text-muted-foreground">
                    <th scope="col" className="px-4 py-2.5 font-medium">Mã</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Tên sản phẩm / dịch vụ</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Nhóm</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium">Giá niêm yết</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Thời lượng / Đơn vị</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Trạng thái</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredItems.map(item => {
                    const isActive = item.active !== false;
                    const rowKey = item.code ?? resolveItemKey(item);
                    return (
                      <tr key={resolveItemKey(item)} className="hover:bg-muted/20" data-testid={`catalog-row-${rowKey}`}>
                        <td className="px-4 py-3 font-mono font-semibold text-foreground whitespace-nowrap">{item.code || '—'}</td>
                        <td className="px-4 py-3 font-medium text-foreground">{item.name}</td>
                        <td className="px-4 py-3"><Badge variant="secondary">{formatCategoryLabel(item.category)}</Badge></td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums whitespace-nowrap text-foreground">{formatCatalogPrice(item)}</td>
                        <td className="px-4 py-3 text-muted-foreground">{item.durationLabel || '—'}</td>
                        <td className="px-4 py-3"><StatusChip label={isActive ? 'Đang áp dụng' : 'Tạm ngưng'} tone={isActive ? 'success' : 'neutral'} /></td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {canManage && (
                            <Button type="button" size="sm" variant="ghost" onClick={() => openDialog(item)} data-testid={`edit-catalog-item-${rowKey}`}>
                              <Pencil className="mr-1 size-3.5" aria-hidden="true" /> Cập nhật
                            </Button>
                          )}
                          <Button type="button" size="sm" variant="ghost" onClick={() => void showPriceHistory(item)} data-testid={`price-history-${rowKey}`}>Lịch sử giá</Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {dialogOpen && canManage && (
        <Dialog open onOpenChange={open => { if (!open && busy !== 'save') setDialogOpen(false); }}>
          <DialogContent className="max-h-[90svh] overflow-auto sm:max-w-lg" data-testid="catalog-item-dialog">
            <DialogHeader>
              <DialogTitle>{editingCode ? `Cập nhật mục ${editingCode}` : 'Thêm sản phẩm / dịch vụ'}</DialogTitle>
              <DialogDescription>
                Danh mục được dùng chung cho quy trình tư vấn, tạo cơ hội và đối chiếu đơn hàng trong không gian làm việc.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={event => void submitCatalogItem(event)} className="space-y-4">
              <ErrorNotice message={dialogError} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="catalog-code">Mã sản phẩm *</Label>
                  <Input id="catalog-code" required maxLength={64} readOnly={Boolean(editingCode)} value={code} onChange={e => setCode(e.target.value)} placeholder={isEducation ? 'VD: IELTS-65' : 'VD: PKG-PRO'} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="catalog-category">Nhóm *</Label>
                  <select
                    id="catalog-category"
                    value={CATEGORY_SUGGESTIONS.includes(category as typeof CATEGORY_SUGGESTIONS[number]) ? category : 'service'}
                    onChange={e => setCategory(e.target.value)}
                    className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
                  >
                    {CATEGORY_SUGGESTIONS.map(opt => (
                      <option key={opt} value={opt}>{CATEGORY_LABELS[opt] ?? opt}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="catalog-name">Tên sản phẩm / dịch vụ *</Label>
                <Input id="catalog-name" required maxLength={200} value={name} onChange={e => setName(e.target.value)} placeholder={isEducation ? 'VD: Khóa IELTS Intensive 6.5+' : 'VD: Gói triển khai thương mại'} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="catalog-price-minor">Giá niêm yết (đơn vị nhỏ nhất) *</Label>
                  <Input id="catalog-price-minor" type="number" min={0} step={1} required value={priceMinorInput} onChange={e => setPriceMinorInput(e.target.value)} placeholder="VD: 12000000" />
                  {priceMinorInput.trim() !== '' && Number.isSafeInteger(Number(priceMinorInput)) && Number(priceMinorInput) >= 0 && (
                    <p className="text-[11px] font-medium text-teal-800" data-testid="catalog-price-preview">
                      Hiển thị: {formatPriceMinorAmount(Number(priceMinorInput), currency)}
                    </p>
                  )}
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="catalog-currency">Tiền tệ *</Label>
                  <select id="catalog-currency" value={currency} onChange={e => setCurrency(e.target.value)} className="h-9 rounded-md border border-border bg-background px-3 text-sm">
                    {CURRENCIES.map(cur => <option key={cur} value={cur}>{cur}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="catalog-duration">Thời lượng / Đơn vị (tùy chọn)</Label>
                <Input id="catalog-duration" maxLength={120} value={durationLabel} onChange={e => setDurationLabel(e.target.value)} placeholder={isEducation ? 'VD: 12 tuần · 36 buổi' : 'VD: Theo tháng / 1 gói'} />
              </div>
              <label htmlFor="catalog-active" className="flex items-center gap-2 text-sm text-foreground">
                <input id="catalog-active" type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
                <span>Đang áp dụng trong danh mục tư vấn</span>
              </label>
              <div className="flex justify-end gap-2 border-t pt-4">
                <Button type="button" variant="outline" disabled={busy === 'save'} onClick={() => setDialogOpen(false)}>Hủy</Button>
                <Button type="submit" disabled={busy === 'save'} data-testid="submit-catalog-item-btn">
                  {busy === 'save' ? 'Đang lưu…' : editingCode ? 'Lưu cập nhật' : 'Lưu sản phẩm / dịch vụ'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {history && (
        <Dialog open onOpenChange={open => { if (!open) setHistory(null); }}>
          <DialogContent data-testid="catalog-price-history-dialog">
            <DialogHeader><DialogTitle>Lịch sử giá: {historyName}</DialogTitle></DialogHeader>
            <div className="space-y-2 text-sm">{history.length === 0 ? <p>Chưa có phiên bản giá.</p> : history.map(row => (
              <div key={row.id} className="flex justify-between border-b py-2"><span>{new Date(row.effectiveFrom).toLocaleString('vi-VN')}</span><strong>{formatPriceMinorAmount(row.priceMinor, row.currency)}</strong></div>
            ))}</div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
