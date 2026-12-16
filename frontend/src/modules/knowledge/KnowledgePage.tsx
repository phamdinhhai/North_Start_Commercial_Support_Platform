import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader, StatusChip } from '@/design-system/components';
import type { SemanticTone } from '@/design-system/terminology';
import { northStart, NorthStartPermissionProvider, useSession, workspaceClassification } from '@/providers/north-start';
import { KnowledgeStewardCard } from './KnowledgeStewardCard';

type KnowledgeCategory = 'course_catalog' | 'tuition_policy' | 'faq' | 'sales_playbook' | 'sop' | 'general';
type KnowledgeApprovalStatus = 'approved' | 'draft';
type CommercialFilterKey = 'all' | 'products' | 'pricing' | 'faq' | 'playbook' | 'policy' | 'objections' | 'care';

type Source = { sourceKind: string; sourceSystem: string; sourceRef: string; capturedAt: string };
type Retention = { mode: string; ttlSeconds?: number; expiresAt?: string };
type Document = {
  documentId: string; externalKey: string; title: string; currentRevisionNumber: number;
  status: 'active' | 'tombstoned'; isSynthetic: boolean; provenance: Source;
  retention: Retention; tombstonedAt: string | null;
  category?: KnowledgeCategory | string; approvalStatus?: KnowledgeApprovalStatus | string;
  approvedBy?: string | null; approvedAt?: string | null;
  effectiveFrom?: string | null; effectiveUntil?: string | null;
};
type Revision = {
  revisionId: string; revisionNumber: number; title: string; createdAt: string;
  provenance: Source; retention: Retention; effectiveFrom?: string | null; effectiveUntil?: string | null;
};
type Hit = { chunkId: string; documentId: string; revisionId: string; revisionNumber: number; title: string; snippet: string; provenance: Source; isSynthetic: boolean };

const CATEGORY_LABELS: Readonly<Record<KnowledgeCategory, string>> = {
  course_catalog: 'Sản phẩm & Dịch vụ',
  tuition_policy: 'Bảng giá & Chính sách thương mại',
  faq: 'Câu hỏi thường gặp (FAQ)',
  sales_playbook: 'Kịch bản tư vấn & Xử lý từ chối',
  sop: 'Quy trình chăm sóc',
  general: 'Chính sách thương mại & Tài liệu chung',
};

const COMMERCIAL_CATEGORY_FILTERS: ReadonlyArray<{
  readonly key: CommercialFilterKey; readonly label: string; readonly matches: readonly KnowledgeCategory[] | null;
}> = [
  { key: 'all', label: 'Tất cả danh mục', matches: null },
  { key: 'products', label: 'Sản phẩm & Dịch vụ', matches: ['course_catalog'] },
  { key: 'pricing', label: 'Bảng giá', matches: ['tuition_policy'] },
  { key: 'faq', label: 'Câu hỏi thường gặp (FAQ)', matches: ['faq'] },
  { key: 'playbook', label: 'Kịch bản tư vấn', matches: ['sales_playbook'] },
  { key: 'policy', label: 'Chính sách thương mại', matches: ['tuition_policy', 'general'] },
  { key: 'objections', label: 'Xử lý từ chối', matches: ['sales_playbook', 'faq'] },
  { key: 'care', label: 'Quy trình chăm sóc', matches: ['sop'] },
];

const base = '/v1/knowledge';
const field = 'w-full rounded-md border bg-background px-3 py-2 text-sm';
const panel = 'min-w-0 space-y-4 rounded-xl border border-border/80 bg-card p-4';
const read = <T,>(path: string, signal: AbortSignal) => northStart.request<T>(base + path, { signal, redirectOnForbidden: false });
const documentLink = (id: string, revision?: string) => '/knowledge?' + new URLSearchParams({ document: id, ...(revision ? { revision } : {}) }).toString();

function errorMessage(error: unknown) {
  const failure = error as { status?: number; body?: { code?: string } } | null;
  switch (failure?.body?.code) {
    case 'KNOWLEDGE_DISABLED': return 'Kho tri thức chưa được bật.';
    case 'STALE_SESSION': return 'Phiên làm việc đã thay đổi.';
    case 'NOT_FOUND': return 'Không tìm thấy tài liệu trong không gian làm việc.';
    case 'INPUT_INVALID': return 'Kiểm tra các trường và độ dài nội dung.';
  }
  if (failure?.status === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  if (failure?.status === 409) return 'Không thể lưu do xung đột. Kiểm tra tài liệu hoặc tải lại phiên bản trước khi thử lại.';
  return 'Kho tri thức hiện không phản hồi. Hãy thử lại.';
}

function ErrorMessage({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="space-y-2 text-sm">
      <p>{errorMessage(error)}</p>
      {retry && <Button variant="outline" size="sm" onClick={retry}>Thử lại</Button>}
    </div>
  );
}

const dateLabel = (iso: string) => new Date(iso).toLocaleString('vi-VN');
const sourceLabel = (source: Source) => `${source.sourceSystem} · ${source.sourceRef} · ${source.sourceKind}`;
const retentionLabel = (retention: Retention) => (retention.expiresAt ? 'Hết hạn: ' + dateLabel(retention.expiresAt) : 'Lưu giữ vô thời hạn');

function resolveUsageStatusBadge(
  item: Pick<Document, 'status' | 'approvalStatus' | 'retention' | 'effectiveUntil'>,
): { readonly label: string; readonly tone: SemanticTone } {
  const now = Date.now();
  const archivedOrExpired = item.status === 'tombstoned'
    || Boolean(item.retention?.expiresAt && Date.parse(item.retention.expiresAt) <= now)
    || Boolean(item.effectiveUntil && Date.parse(item.effectiveUntil) <= now);
  if (archivedOrExpired) return { label: 'Lỗi thời / Lưu trữ', tone: 'neutral' };
  if (item.approvalStatus === 'approved') return { label: 'Đã phê duyệt (Copilot được phép sử dụng)', tone: 'success' };
  return { label: 'Bản nháp (Chưa dùng cho AI)', tone: 'warning' };
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dateInputToIso(raw: string, boundary: 'start' | 'end'): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const iso = boundary === 'start' ? `${trimmed}T00:00:00.000Z` : `${trimmed}T23:59:59.999Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

function effectiveWindowLabel(effectiveFrom?: string | null, effectiveUntil?: string | null): string {
  if (!effectiveFrom && !effectiveUntil) return 'Hiệu lực: Không giới hạn ngày';
  return `Hiệu lực: ${effectiveFrom ? `Từ ${dateLabel(effectiveFrom)}` : 'Từ ngay lập tức'} ${effectiveUntil ? `đến ${dateLabel(effectiveUntil)}` : 'không giới hạn ngày kết thúc'}`;
}

function Editor({ document, isSyntheticMode, onSaved }: {
  document?: Document; isSyntheticMode: boolean; onSaved: (id: string, revision: number) => void;
}) {
  const [validation, setValidation] = useState('');
  const [expectedRevision] = useState(document?.currentRevisionNumber ?? 0);
  const save = useMutation({
    mutationFn: (payload: object) => northStart.request<{ document: Document; revision: Revision }>(base + '/documents', {
      method: 'POST', body: JSON.stringify(payload), redirectOnForbidden: false,
    }),
    onSuccess: (result) => onSaved(result.document.documentId, result.revision.revisionNumber),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending) return;
    const fields = new FormData(event.currentTarget);
    const content = String(fields.get('content') ?? '').trim();
    if (!content || new TextEncoder().encode(content.replace(/\r\n?/g, '\n')).length > 65536) {
      setValidation('Nội dung phải có từ 1 đến 65.536 byte UTF-8.');
      return;
    }
    setValidation('');
    const common = {
      externalKey: document?.externalKey ?? fields.get('key'),
      title: String(fields.get('title') ?? '').trim(),
      content,
      expectedRevision,
    };

    if (isSyntheticMode) {
      const ttl = String(fields.get('ttl') ?? '');
      save.mutate({
        ...common,
        isSynthetic: true,
        provenance: { sourceKind: 'synthetic_fixture', sourceSystem: 'north-start-workspace', sourceRef: String(fields.get('sourceRef') ?? '').trim(), capturedAt: new Date().toISOString() },
        retention: ttl ? { mode: 'synthetic_ttl_tombstone', ttlSeconds: Number(ttl) } : { mode: 'retain_indefinitely' },
      });
      return;
    }

    const effectiveFrom = dateInputToIso(String(fields.get('effectiveFrom') ?? ''), 'start');
    const effectiveUntil = dateInputToIso(String(fields.get('effectiveUntil') ?? ''), 'end');
    if (effectiveFrom && effectiveUntil && Date.parse(effectiveUntil) <= Date.parse(effectiveFrom)) {
      setValidation('Ngày hết hiệu lực phải sau ngày bắt đầu hiệu lực.');
      return;
    }
    save.mutate({
      ...common,
      isSynthetic: false,
      category: String(fields.get('category') ?? 'general') as KnowledgeCategory,
      approvalStatus: String(fields.get('approvalStatus') ?? 'draft') as KnowledgeApprovalStatus,
      ...(effectiveFrom ? { effectiveFrom } : {}),
      ...(effectiveUntil ? { effectiveUntil } : {}),
      provenance: { sourceKind: 'workspace_authored', sourceSystem: 'north-start-workspace', sourceRef: String(fields.get('sourceRef') ?? '').trim(), capturedAt: new Date().toISOString() },
      retention: { mode: 'retain_indefinitely' },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t pt-4" data-testid="knowledge-editor-form">
      <h3 className="font-semibold">{document ? 'Thêm phiên bản mới' : isSyntheticMode ? 'Tạo tài liệu giả lập' : 'Tạo tài liệu tri thức thương mại'}</h3>
      <p className="text-xs text-muted-foreground">
        {isSyntheticMode
          ? 'Chỉ nhập nội dung giả lập. Phiên bản cũ được lưu trong lịch sử.'
          : 'Tài liệu được kiểm toán và lưu giữ vô thời hạn. Chỉ tài liệu đã phê duyệt mới được AI Copilot sử dụng để gợi ý nháp trả lời.'}
      </p>
      {document ? <p className="text-sm">Phiên bản cơ sở: {expectedRevision}</p> : (
        <label className="block text-sm">Mã tài liệu<input className={field} name="key" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._:\/\-]{0,127}" title="Chữ cái, chữ số hoặc dấu . _ : / -" /></label>
      )}
      <label className="block text-sm">Tiêu đề<input className={field} name="title" defaultValue={document?.title} maxLength={200} required /></label>
      {!isSyntheticMode && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              Danh mục tri thức
              <select className={field} name="category" defaultValue={document?.category ?? 'course_catalog'}>
                {(Object.entries(CATEGORY_LABELS) as Array<[KnowledgeCategory, string]>).map(([val, label]) => (
                  <option key={val} value={val}>{label}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Trạng thái phê duyệt AI Copilot
              <select className={field} name="approvalStatus" defaultValue={document?.approvalStatus ?? 'draft'}>
                <option value="draft">Bản nháp (Chưa dùng cho AI — cần phê duyệt)</option>
                <option value="approved">Đã phê duyệt (Copilot được phép sử dụng)</option>
              </select>
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">Ngày bắt đầu hiệu lực (tuỳ chọn)<input type="date" className={field} name="effectiveFrom" defaultValue={toDateInputValue(document?.effectiveFrom)} data-testid="knowledge-effective-from" /></label>
            <label className="block text-sm">Ngày hết hiệu lực (tuỳ chọn)<input type="date" className={field} name="effectiveUntil" defaultValue={toDateInputValue(document?.effectiveUntil)} data-testid="knowledge-effective-until" /></label>
          </div>
        </>
      )}
      <label className="block text-sm">Tham chiếu nguồn<input className={field} name="sourceRef" defaultValue={document?.provenance.sourceRef} maxLength={256} required /></label>
      <label className="block text-sm">Nội dung mới<textarea className={field} name="content" rows={6} required maxLength={65536} /></label>
      {isSyntheticMode && (
        <>
          <label className="block text-sm">Thời gian lưu (giây)<input className={field} name="ttl" type="number" min={1} max={604800} step={1} defaultValue={document?.retention.ttlSeconds} /></label>
          <p className="text-xs text-muted-foreground">Để trống để giữ vô thời hạn. Khi hết hạn, nội dung bị loại khỏi tìm kiếm; lịch sử được giữ.</p>
        </>
      )}
      {validation && <p role="alert" className="text-sm text-rose-700">{validation}</p>}
      {save.error && <ErrorMessage error={save.error} />}
      <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Đang lưu…' : 'Lưu tài liệu'}</Button>
    </form>
  );
}

export function KnowledgePage() {
  const { session, generation } = useSession();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const id = params.get('document');
  const revision = params.get('revision');
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [selectedFilter, setSelectedFilter] = useState<CommercialFilterKey>('all');
  const [notice, setNotice] = useState('');
  const [editorEpoch, setEditorEpoch] = useState(0);
  const isSyntheticMode = workspaceClassification(session) === 'synthetic';
  const prefix = ['knowledge', generation] as const;

  const list = useQuery({
    queryKey: [...prefix, 'list', showHistory],
    queryFn: ({ signal }) => read<{ items: Document[]; limit: number }>('/documents?' + (showHistory ? 'includeExpired=true' : 'status=active'), signal),
  });
  const detail = useQuery({
    queryKey: [...prefix, 'detail', id], enabled: Boolean(id) && list.isSuccess,
    queryFn: ({ signal }) => read<Document>('/documents/' + encodeURIComponent(id ?? ''), signal),
  });
  const revisions = useQuery({
    queryKey: [...prefix, 'revisions', id], enabled: Boolean(id) && detail.isSuccess,
    queryFn: ({ signal }) => read<{ revisions: Revision[] }>('/documents/' + encodeURIComponent(id ?? '') + '/revisions', signal),
  });
  const search = useQuery({
    queryKey: [...prefix, 'search', query], enabled: Boolean(query) && list.isSuccess,
    queryFn: ({ signal }) => read<{ hits: Hit[] }>('/search?' + new URLSearchParams({ q: query }), signal),
  });
  const approve = useMutation({
    mutationFn: ({ documentId, expectedRevision }: { documentId: string; expectedRevision: number }) =>
      northStart.request<Document>(`${base}/documents/${encodeURIComponent(documentId)}/approve`, {
        method: 'POST', body: JSON.stringify({ expectedRevision }), redirectOnForbidden: false,
      }),
    onSuccess: () => {
      setNotice('Đã phê duyệt tài liệu tri thức. AI Copilot hiện được phép trích dẫn tài liệu này.');
      void client.invalidateQueries({ queryKey: prefix });
    },
  });

  const canManage = NorthStartPermissionProvider.canManage(session);
  const doc = detail.isError ? undefined : detail.data;
  const expired = Boolean(doc?.retention.expiresAt && Date.parse(doc.retention.expiresAt) <= Date.now());
  const canEditDoc = Boolean(canManage && doc && doc.status === 'active' && !expired && (!isSyntheticMode || doc.isSynthetic));
  const saved = (documentId: string, version: number) => {
    setNotice('Đã lưu phiên bản ' + version + '.');
    setEditorEpoch((value) => value + 1);
    setQuery('');
    void client.invalidateQueries({ queryKey: prefix });
    setParams({ document: documentId });
  };

  const allItems = list.data?.items ?? [];
  const activeFilterDef = COMMERCIAL_CATEGORY_FILTERS.find((f) => f.key === selectedFilter) ?? COMMERCIAL_CATEGORY_FILTERS[0];
  const visibleItems = activeFilterDef.matches === null
    ? allItems
    : allItems.filter((item) => item.category && activeFilterDef.matches!.includes(item.category as KnowledgeCategory));

  return (
    <div className="mx-auto max-w-6xl space-y-5" data-testid="knowledge-page">
      <PageHeader
        eyebrow="Tri thức thương mại & Nguồn trích dẫn AI"
        title="Kho tri thức"
        description="Quản lý Sản phẩm & Dịch vụ, Bảng giá, FAQ, Kịch bản tư vấn, Chính sách thương mại, Xử lý từ chối và Quy trình chăm sóc được kiểm soát phê duyệt."
        meta={<StatusChip label={isSyntheticMode ? 'Chế độ giả lập' : 'Tri thức vận hành'} tone={isSyntheticMode ? 'warning' : 'info'} />}
      />

      {canManage && <KnowledgeStewardCard />}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-card/80 px-3.5 py-2.5" aria-label="Phân loại tri thức thương mại">
        <span className="text-xs font-medium text-muted-foreground">Danh mục:</span>
        {COMMERCIAL_CATEGORY_FILTERS.map((cat) => {
          const count = cat.matches === null
            ? allItems.length
            : allItems.filter((item) => item.category && cat.matches!.includes(item.category as KnowledgeCategory)).length;
          return (
            <Button key={cat.key} type="button" size="sm" variant={selectedFilter === cat.key ? 'default' : 'outline'} className="h-7 px-2.5 text-xs" onClick={() => setSelectedFilter(cat.key)}>
              {cat.label}{list.isSuccess && <span className="ml-1 opacity-75">({count})</span>}
            </Button>
          );
        })}
      </div>

      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {list.isPending && <p role="status">Đang tải tài liệu…</p>}
      {list.isError && <ErrorMessage error={list.error} retry={() => void list.refetch()} />}
      {list.isSuccess && (
        <>
          <section className={panel} aria-label="Tìm kiếm tài liệu">
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (query === draft.trim()) void search.refetch(); else setQuery(draft.trim()); }}>
              <label className="block flex-1 text-sm">Tìm trong nội dung đã phê duyệt<input type="search" className={field} value={draft} onChange={(e) => { setDraft(e.target.value); setQuery(''); }} required maxLength={256} /></label>
              <Button type="submit" disabled={!draft.trim()}>Tìm kiếm</Button>
            </form>
            {query && search.isPending && <p role="status">Đang tìm kiếm…</p>}
            {query && search.isError && <ErrorMessage error={search.error} retry={() => void search.refetch()} />}
            {query && search.isSuccess && (search.data.hits.length === 0 ? <p className="text-sm text-muted-foreground">Không tìm thấy đoạn nội dung phù hợp.</p> : (
              <ul className="space-y-3">
                {search.data.hits.map((hit) => (
                  <li className="border-t pt-3" key={hit.chunkId}>
                    <Link className="font-medium underline" to={documentLink(hit.documentId, hit.revisionId)}>{hit.title} · Phiên bản {hit.revisionNumber}</Link>
                    {hit.isSynthetic && <span className="ml-2 text-xs text-muted-foreground">Giả lập</span>}
                    <p className="break-words text-sm">{hit.snippet}</p>
                    <p className="break-words text-xs text-muted-foreground">{sourceLabel(hit.provenance)}</p>
                  </li>
                ))}
              </ul>
            ))}
          </section>

          <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
            <section className={panel} aria-label="Danh sách tài liệu">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Tài liệu ({visibleItems.length})</h2>
                {canManage && <Link className="text-xs font-medium text-primary hover:underline" to="/knowledge">+ Tạo mới</Link>}
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={showHistory} onChange={(e) => setShowHistory(e.target.checked)} />
                Bao gồm tài liệu lỗi thời / lưu trữ
              </label>
              {!visibleItems.length && <p className="text-sm text-muted-foreground">Không có tài liệu trong danh mục này.</p>}
              {!!visibleItems.length && (
                <ul className="space-y-2">
                  {visibleItems.map((item) => {
                    const usage = resolveUsageStatusBadge(item);
                    return (
                      <li key={item.documentId} className="rounded-lg border border-border/80 p-2.5 transition-colors hover:bg-muted/25">
                        <Link className="break-words text-sm font-medium underline" aria-current={id === item.documentId ? 'page' : undefined} to={documentLink(item.documentId)}>{item.title}</Link>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>Phiên bản {item.currentRevisionNumber}</span>
                          {item.isSynthetic && <Badge variant="outline">Giả lập</Badge>}
                          {item.category && <Badge variant="outline">{CATEGORY_LABELS[item.category as KnowledgeCategory] ?? item.category}</Badge>}
                          <StatusChip label={usage.label} tone={usage.tone} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {list.data.items.length === list.data.limit && <p className="text-xs text-muted-foreground">Hiển thị tối đa {list.data.limit} tài liệu. Dùng tìm kiếm để tìm nội dung.</p>}
              {canManage && <Link className="block text-sm font-medium text-primary underline" to="/knowledge">Tạo tài liệu mới</Link>}
            </section>

            <section className={panel} aria-label="Chi tiết tài liệu">
              {!id && (canManage ? <Editor key={'new-' + editorEpoch} isSyntheticMode={isSyntheticMode} onSaved={saved} /> : <p className="text-sm text-muted-foreground">Chọn một tài liệu để xem chi tiết.</p>)}
              {id && detail.isPending && <p role="status">Đang tải chi tiết…</p>}
              {id && detail.isError && <ErrorMessage error={detail.error} retry={() => void detail.refetch()} />}
              {doc && (() => {
                const usage = resolveUsageStatusBadge(doc);
                return (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <h2 className="break-words text-xl font-semibold">{doc.title}</h2>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline">Phiên bản {doc.currentRevisionNumber}</Badge>
                          {doc.isSynthetic && <Badge variant="outline">Giả lập</Badge>}
                          {doc.category && <Badge variant="outline">{CATEGORY_LABELS[doc.category as KnowledgeCategory] ?? doc.category}</Badge>}
                          <StatusChip label={usage.label} tone={usage.tone} />
                        </div>
                      </div>
                      {canManage && doc.status === 'active' && !expired && doc.approvalStatus !== 'approved' && (
                        <Button type="button" size="sm" disabled={approve.isPending} onClick={() => approve.mutate({ documentId: doc.documentId, expectedRevision: doc.currentRevisionNumber })} data-testid="approve-knowledge-doc">
                          <CheckCircle2 className="mr-1.5 size-4" />
                          {approve.isPending ? 'Đang phê duyệt…' : 'Phê duyệt tài liệu'}
                        </Button>
                      )}
                    </div>
                    {approve.error && <ErrorMessage error={approve.error} />}
                    <p className="break-words text-sm">{sourceLabel(doc.provenance)}</p>
                    <p className="text-sm">{retentionLabel(doc.retention)}</p>
                    {(doc.effectiveFrom || doc.effectiveUntil) && <p className="text-sm text-muted-foreground" data-testid="knowledge-effective-window">{effectiveWindowLabel(doc.effectiveFrom, doc.effectiveUntil)}</p>}
                    {(expired || doc.status === 'tombstoned') && <p className="text-sm text-muted-foreground">Tài liệu đã lỗi thời hoặc lưu trữ — đã ngừng đưa vào tìm kiếm AI; lịch sử vẫn được lưu.</p>}
                    <h3 className="font-semibold">Lịch sử phiên bản</h3>
                    {revisions.isPending && <p role="status">Đang tải lịch sử…</p>}
                    {revisions.isError && <ErrorMessage error={revisions.error} retry={() => void revisions.refetch()} />}
                    {revisions.isSuccess && (revisions.data.revisions.length ? (
                      <ol className="space-y-2">
                        {revisions.data.revisions.map((item) => (
                          <li key={item.revisionId} className="border-t pt-2 text-sm" aria-current={revision === item.revisionId ? 'true' : undefined}>
                            <strong>Phiên bản {item.revisionNumber} · {item.title}</strong>{revision === item.revisionId && ' · Nguồn kết quả'}
                            <p className="break-words text-xs text-muted-foreground">{sourceLabel(item.provenance)} · {dateLabel(item.createdAt)}</p>
                          </li>
                        ))}
                      </ol>
                    ) : <p className="text-sm text-muted-foreground">Chưa có lịch sử phiên bản.</p>)}
                    {canEditDoc && <Editor key={doc.documentId + ':' + editorEpoch} document={doc} isSyntheticMode={isSyntheticMode} onSaved={saved} />}
                    {canEditDoc && (
                      <Button variant="outline" size="sm" onClick={() => void detail.refetch().then((r) => { if (r.isSuccess) setEditorEpoch((v) => v + 1); })}>
                        Tải phiên bản mới nhất và xóa nội dung đang nhập
                      </Button>
                    )}
                  </>
                );
              })()}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
